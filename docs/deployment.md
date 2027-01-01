# Deployment

This document describes how Beltwork runs in production: the stack, its configuration, what runs
on every release, how to release, how to roll back, and how to back the database up. It was
written by roadmap item `P8-07` and describes the files as they are: the stack in `deploy/`, the
release workflow in `.github/workflows/release.yml`, and the deployment workflow in
`.github/workflows/deploy.yml`.

The setup does not depend on a hosting provider. It needs one Linux host with Docker, reachable
from the internet on ports 80 and 443, and a domain name that points at it. The public game,
`beltwork.nofl.uk`, runs on a server shared with other projects, whose nginx holds these ports: the
section "Behind the nginx of a shared server" says what changes there. The questions left open are
listed at the end.

## The stack

`deploy/compose.yml` runs the images of one release:

```text
                 +------------------------------------------------------------------+
  players  --->  | proxy (Caddy) :80 :443  --/v1/*-->  api  ---+                    |
  (HTTPS)        |                         --other-->  web     |--> postgres         |
                 |                                    worker --+    (volume)         |
                 |  migrate -> bootstrap -> api, worker   (one-shots, every release) |
                 +------------------------------------------------------------------+
```

| Service     | Image                | Role                                                                                                                                                                              |
| ----------- | -------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `postgres`  | `postgres:19-alpine` | The database, in the named volume `postgres_data`. Publishes no port, but on the shared server.                                                                                   |
| `migrate`   | `beltwork-api`       | One-shot: applies the migrations the image ships that the database lacks, then exits.                                                                                             |
| `bootstrap` | `beltwork-api`       | One-shot, after `migrate`: the idempotent world bootstrap, then exits.                                                                                                            |
| `api`       | `beltwork-api`       | The HTTP API, after `bootstrap`. Healthy once `GET /ready` answers `200` (database reachable, every migration of the image applied).                                              |
| `worker`    | `beltwork-api`       | The domain event agent (`node apps/api/dist/worker.js`), after `bootstrap`. `docker compose up --scale worker=2` runs two; each event still runs once.                            |
| `bots`      | `beltwork-api`       | Optional (section "Bot players"): plays the bot players (`node apps/api/dist/bots.js`), after `bootstrap`. Publishes no port.                                                     |
| `web`       | `beltwork-web`       | nginx serving the static build, with its security headers.                                                                                                                        |
| `proxy`     | `caddy:2.11-alpine`  | The only service that publishes ports. Obtains and renews the TLS certificate (Let's Encrypt), redirects HTTP to HTTPS, and routes `/v1/*` to `api` and everything else to `web`. |

The web app and the API share one origin, `https://<BELTWORK_DOMAIN>`. The web image is built
with an empty `VITE_API_URL`, so the app calls `/v1/...` on the origin it was loaded from, and the
same image runs on any domain. One origin also keeps the session cookie first-party, needs no
cross-origin request, and lets the Content-Security-Policy of the build allow connections to its
own origin only (`connect-src 'self'`).

The proxy does not route the API's `/health`, `/ready` and `/metrics`, nor the worker's metrics
(port 9464). They are reachable inside the Compose network only, by the health checks and by a
metrics scraper started in that network (section 4.14 of `docs/architecture.md` lists the
metrics; a scrape sends `Authorization: Bearer <METRICS_TOKEN>`). An outside uptime monitor can
request the home page and a public route such as `GET /v1/catalog`.

The API keeps its rate limits in the memory of its process (`docs/security.md`), so the stack runs
one `api` container. Do not scale it until the limits move to a shared store.

### The live update stream

Each visible tab of the game holds one Server-Sent Events stream open, `GET /v1/stream`
(`docs/architecture.md`, section 4.21). It goes through the same `/v1/*` route of the proxy as the
rest of the API, and needs nothing more from the stack:

- The Content-Security-Policy of the web image allows connections to its own origin, which is the
  API's, so `connect-src 'self'` covers the stream.
- Caddy flushes a `text/event-stream` response as it comes and sets no timeout on a proxied
  response, and the API sends a heartbeat comment every `STREAM_HEARTBEAT_MS` (25 seconds), so an
  idle stream stays open.
- The `api` container listens for the notifications of the `worker` with `LISTEN` on the same
  database, over one connection of its own (outside the pool) that it opens with the first stream.

The limits of the streams are kept in the memory of the API process, like the rate limits: a
player holds at most `STREAM_MAX_PER_PLAYER` streams (4) and the process `STREAM_MAX_TOTAL` (1000),
and openings draw on the `stream` budget (`STREAM_RATE_LIMIT_MAX`, 30 a minute per address). With
one `api` container these are the limits of the whole deployment; a second container would double
them. 1000 open streams are 1000 open connections of the proxy and the API, one per visible tab.

The streams drop whenever the `api` container stops: on a release, a rollback, a restore or a
restart. The API ends them when it shuts down, and each browser opens its stream again after 5
seconds, then 15, then a minute, then every 5 minutes while the API is away; the world
chat polls meanwhile, and loads again once the stream is back, so no message is missed.

### Bot players

The `bots` service keeps a young world alive with bot players
([ADR-0015](adr/0015-bot-players.md)). It belongs to the Compose profile `bots`, so it runs only when
`.env` sets:

```bash
COMPOSE_PROFILES=bots
```

Then every command of this document handles it with the others. How many bots play, when, and how
many calls to the model they may make a day is in `gameconfig/bots.json`, which the image contains.

- **The model.** GPT-6 Luna through [Runware](https://runware.ai), which `.env.example` sets with the
  key of the chat check. A `.env` older than that needs its five `BOTS_LLM_*` lines. For another model,
  change them: `anthropic`, or `openai_compatible` with the `BOTS_LLM_BASE_URL` of any other server.
  With an empty `BOTS_LLM_MODEL` the bots play the default strategy of their profile and do not chat.
  With a model, chat messages of real players are sent to that provider
  ([`docs/security.md`](security.md)).
- **The console.** With `BOTS_CONSOLE_PORT=9465` and a `BOTS_CONSOLE_TOKEN`, an operator console shows
  every bot with its sessions, actions, prompts and answers, and serves the metrics of the process.
  It names the accounts that are bots, so the stack publishes it nowhere and the proxy does not route
  it. Open it from your machine through SSH, with the address that the container has on the host:

  ```bash
  docker inspect --format '{{range .NetworkSettings.Networks}}{{.IPAddress}}{{end}}' beltwork-bots-1
  ssh -L 9465:<that address>:9465 <host>   # then open http://localhost:9465
  ```

- **Stopping the bots.** `docker compose stop bots` ends their sessions within 90 seconds and keeps
  their accounts and plans. To let them leave the world as players do, release a config with
  `min_daily_active_players` set to 0 and leave the service running: they retire at its next daily
  run, or when it restarts.
- **Several instances.** A second one waits until the first ends. It is a spare and adds no speed.

## Requirements

- A Linux host with Docker Engine 25 or newer (the health checks use `start_interval`) and the
  Compose plugin (`docker compose`), with ports 80 and 443 (TCP, and UDP 443 for HTTP/3) open to
  the internet. Nothing else of the repository is needed on it.
- A DNS `A` record (and `AAAA` for IPv6) of the domain pointing at the host, before the first
  start: Caddy asks Let's Encrypt for the certificate then.
- Access to the images. The release workflow publishes them to the GitHub Container Registry
  (`ghcr.io/<owner>/beltwork-api` and `beltwork-web`). Packages of a private repository are private:
  log the host in once with a token that has the `read:packages` scope,
  `docker login ghcr.io -u <github user>`, or make the two packages public in their GitHub
  settings.

If a platform in front of the host terminates TLS itself (a load balancer that forwards plain
HTTP), change the site address of the proxy to `:80` (the `BELTWORK_SITE_ADDRESS` of the `proxy`
service), as the end-to-end stack does, and publish only port 80. Caddy then sees the load
balancer as the client and gives its address to the API, so all players would share one
rate-limit budget. Name the load balancer's addresses in the global options of the `Caddyfile`
(`servers { trusted_proxies static <ranges> }`), so that Caddy keeps the `X-Forwarded-For` it
sends, and add them to `TRUST_PROXY` in `compose.yml` when they are not private addresses. The next
section is such a setup, with its two files. The end-to-end tests run the stack without one.

## Behind the nginx of a shared server

`beltwork.nofl.uk` runs on a server that other projects share. The nginx of that server holds ports
80 and 443 and the certificate of the domain, and forwards plain HTTP to Beltwork. Two files change
the stack for it, without a change of `compose.yml` or `Caddyfile`:

- `deploy/compose.vps.yml` publishes the proxy on `172.20.0.1:8300` only, the address at which nginx
  reaches the host, sets its site address to `:80`, and limits the memory of every service that
  keeps running. It also publishes the database on `172.20.0.1:8301` for the dashboards (section
  "Statistics"). The limits add up to 880 MB, because everything, Docker included, shares 1 GB.
- `deploy/Caddyfile.vps` imports `Caddyfile` and trusts private addresses as proxies, so Caddy keeps
  the address of the player that nginx sends in `X-Forwarded-For`, and the rate limits count players
  and not nginx.

Copy both next to `compose.yml`, and add this line to `.env`, so that every command of this document
reads the two Compose files:

```bash
COMPOSE_FILE=compose.yml:compose.vps.yml
```

The rest of this document applies unchanged, with these differences:

- The `A` record of the domain points at the server, without an `AAAA` record. nginx serves the
  domain once its own configuration names it, which this repository does not contain.
- Before nginx serves the domain, check the stack from the server itself:
  `curl -s -o /dev/null -w '%{http_code}\n' http://172.20.0.1:8300/v1/catalog` answers `200`.
- Never build an image there: a build can use up the memory.
- The disk holds 12 GB. Once a release works, remove the images of the old ones with
  `docker image prune -a`.
- `cron` is turned off for the user that runs the stack. The workflow of the section "Watching the
  server" makes the daily backup.

## Automated deployment

The workflow `.github/workflows/deploy.yml` deploys a published release on the shared server of the
section above. It is the way `beltwork.nofl.uk` is deployed, the first time included; the manual
steps of the next sections do the same by hand, on any host.

It starts in two ways:

- **By hand:** Actions, Deploy, "Run workflow", with the version, such as `1.2.3`. An older version
  is a rollback.
- **After a release:** when the repository variable `DEPLOY_ON_RELEASE` is `true`, a pushed version
  tag is deployed once its images are published. Without the variable, a release deploys nothing.

The workflow checks that Runware accepts the key of the secret `RUNWARE`, then sends the version,
that key, the client id of Google sign-in, the settings of Sign in with Apple, those of the store (section "The store"), those of Google Play (section "The stores
of the phone apps") and those of the section "Email and legal details" to the server over SSH. On the server, `deploy/server/deploy.sh`, from the tag of the
release:

1. downloads the Compose files, the Caddyfiles, `.env.example` and the scripts of the maintenance of
   the tag;
2. on the first deployment, creates `.env` with new secrets, which never leave the server, and with
   the bot players on; later, backs the database up in `~/beltwork/backups`, which keeps the last 7
   files;
3. sets `BELTWORK_VERSION`, `CHAT_MODERATION_API_KEY`, `GOOGLE_CLIENT_ID`, `APPLE_SIGN_IN_*`, `SHOP_ENABLED`, the two Stripe secrets, the
   settings of Google Play and the email and legal details in `.env`, and changes no other value of
   it;
4. downloads the images, runs the migrations and the bootstrap while the old release still serves,
   then replaces the containers. When a release changes the settings of the database container, it is
   replaced before the migrations, and the old release has no database for some seconds;
5. checks that the home page and `/v1/catalog` answer, gives the dashboards their access (section
   "Statistics"), then removes the images of older releases.

When a step fails, the workflow fails, and the script puts the files of the previous release back and
starts it again if containers may already have been replaced. The migrations stay, as in a rollback. A
variable that a later release adds to `.env.example` is not added to an existing `.env`: add it on
the server when the release needs one. These backups stay on the disk of the server, so they do not
replace a copy elsewhere (section "Backups").

### Setting it up

Once, before the first deployment:

1. Make a key pair for the workflow only, without a passphrase, never the key a person signs in with:

   ```bash
   ssh-keygen -t ed25519 -N '' -C beltwork-actions -f beltwork-actions
   ```

2. On the server, install `deploy/server/entrypoint.sh` as `/home/beltwork/bin/beltwork-deploy`,
   executable, and add the public key to `~/.ssh/authorized_keys` on a line of its own:

   ```text
   restrict,command="/home/beltwork/bin/beltwork-deploy" ssh-ed25519 AAAA... beltwork-actions
   ```

   With this line the key opens no shell and no tunnel. It runs that one command, which accepts the
   version of a release or `maintain`, and nothing else, so a stolen key can deploy a published
   release, run the maintenance, and replace the Runware key, the settings of Google and Apple
   sign-in, those of the store, those of Google Play, the mail server and the legal details, and no more.

3. In the repository settings, store the private key as the Actions secret `DEPLOY_SSH_KEY`, next to
   `RUNWARE`, the live key of Runware, then delete the file of the private key.
4. After the first release, check that the two packages on ghcr.io are public, or log the server in
   (section "Requirements").

The workflow names the address of the server and its public host key, and refuses any other host
key. When the server changes, change both in `deploy.yml` and in `watch.yml`. When `entrypoint.sh` changes, install it
again; every other file comes from the tag of the release.

## Watching the server

The workflow `.github/workflows/watch.yml` looks after `beltwork.nofl.uk` every hour. It requests the
home page and `/v1/catalog`, then runs `deploy/server/maintain.sh` of the deployed release on the
server, which:

1. backs the database up once a day in `~/beltwork/backups` (`back-up.sh`, which also reads the dump
   back) and copies the backups to the folder "Beltwork backups" of the owner's Google Drive, where
   they stay 30 days;
2. checks that every service runs and is healthy, and that the disk is less than 85% full;
3. looks for new lines of the level `error` in the logs of all services, such as
   `payment_provider_failed`, `email_failed` or `chat_check_failed`.

When something is wrong, it emails the list to `CONTACT_EMAIL` through Resend and the run fails. The
email comes again every hour until the problem is gone. The log of the run says no more than that,
because everyone can read it.

To set it up, after the first deployment and with the secret `RESEND` set:

1. In a Google Cloud project that only Beltwork uses, turn the Google Drive API on. On the consent
   screen choose "External" and publish the app: in the status "Testing", Google ends the access after 7
   days. Create an OAuth client of the type "Desktop app" and download its JSON file. Use no client of
   another project: an access with the scope `drive.file` reaches all the files its client created.
2. Sign in once, in a clone of this repository, on a computer with a browser, `rclone`, `jq` and `gh`. The three Actions secrets
   then hold the access, which covers the files that Beltwork created and nothing else of the Drive:

   ```bash
   set -e
   client=~/Downloads/client_secret_....json
   config=$(mktemp)
   export RCLONE_DRIVE_CLIENT_ID=$(jq -r .installed.client_id "$client")
   export RCLONE_DRIVE_CLIENT_SECRET=$(jq -r .installed.client_secret "$client")
   rclone --config "$config" config create store drive scope=drive.file >/dev/null
   printf %s "$RCLONE_DRIVE_CLIENT_ID" | gh secret set BACKUP_DRIVE_CLIENT_ID
   printf %s "$RCLONE_DRIVE_CLIENT_SECRET" | gh secret set BACKUP_DRIVE_CLIENT_SECRET
   grep -q '^token = ' "$config"
   sed -n 's/^token = //p' "$config" | tr -d '\n' | gh secret set BACKUP_DRIVE_TOKEN
   rm "$config" "$client"
   ```

   Without these secrets the backups stay on the server and each run warns about it. The server does
   not keep them. The dumps are not encrypted and hold the email addresses of the players: never share
   the folder or the one above it. The first copy creates the folder: don't create it by hand, because
   the access would not see it. For the same reason, delete the old folder by hand after a change of the
   client, or when the game closes.

3. Set the variable `WATCH_SERVER` to `true`, and start the workflow once by hand (Actions, Watch, "Run
   workflow"). It must be green, and the folder must hold a file.
4. Restore that file into a scratch database (section "Backups").

GitHub may start a run late or skip one, and turns the schedule off after 60 days without a change
of the repository: it sends an email before. Stripe itself emails when the game does not take its
events.

## First setup

On the host, in a directory of its own:

1. Copy `deploy/compose.yml`, `deploy/Caddyfile` and `deploy/.env.example` from the release's tag
   of the repository, and on the shared server the two files of the section above.
2. Copy `.env.example` to `.env` and fill it in (next section). Keep `.env` readable by its owner
   only (`chmod 600 .env`): it holds the secrets.
3. Start the stack:

   ```bash
   docker compose pull
   docker compose up --detach --wait
   ```

   `--wait` returns once `postgres`, `api`, `web` and `proxy` are healthy and `migrate` and
   `bootstrap` have exited with success; it fails otherwise. On an empty volume, `migrate` creates
   the schema and `bootstrap` creates the asteroid belt, the treasury, the hubs, the contract week
   and the scheduled world events, so the game is playable at once.

4. Open `https://<BELTWORK_DOMAIN>` and start as a guest.

## Configuration

`.env`, next to `compose.yml`, holds every value. Compose refuses to start when a required one is
missing, and the API refuses a secret or token shorter than 32 characters.

| Variable                                           | Required                     | Purpose                                                                                                                                                                                                                                                                                                                                                                                                                 |
| -------------------------------------------------- | ---------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `BELTWORK_VERSION`                                 | yes                          | The release to run: the version of a tag without its `v` (tag `v1.2.3` gives `1.2.3`). Both images use it.                                                                                                                                                                                                                                                                                                              |
| `BELTWORK_DOMAIN`                                  | yes                          | The domain players open, such as `beltwork.example.com`. It is the proxy's site address, and `https://<domain>` is `WEB_APP_URL`, the only origin CORS and the origin check of the API allow besides the phone apps.                                                                                                                                                                                                    |
| `POSTGRES_PASSWORD`                                | yes                          | Password of the `beltwork` database user. It goes into `DATABASE_URL`, so use URL-safe characters: `openssl rand -hex 32`. Changing it later needs `ALTER USER` in the database as well.                                                                                                                                                                                                                                |
| `SESSION_COOKIE_SECRET`                            | yes                          | Signs the session cookies, at least 32 characters (`openssl rand -hex 32`). Changing it signs every player out.                                                                                                                                                                                                                                                                                                         |
| `METRICS_TOKEN`                                    | yes                          | Bearer token of `GET /metrics` on the API and the workers, at least 32 characters.                                                                                                                                                                                                                                                                                                                                      |
| `GOOGLE_CLIENT_ID`                                 | no                           | Google sign-in on the API. It must be the client id the web image was built with (the repository variable `VITE_GOOGLE_CLIENT_ID` of the release workflow). The deploy workflow writes that one id. Several, separated by commas, when an app has another one. Empty turns Google sign-in off.                                                                                                                          |
| `APPLE_SIGN_IN_*`                                  | no                           | Sign in with Apple in the iPhone app, and on the website with `APPLE_SIGN_IN_WEB_CLIENT_ID`. Section "Sign in with Apple".                                                                                                                                                                                                                                                                                              |
| `CHAT_MODERATION_API_KEY`                          | yes, unless the check is off | API key of [Runware](https://runware.ai), which serves Jev, the model that checks each message a player posts to the world chat. Without it the API logs `chat_moderation_key_missing` and refuses every chat message; the rest of the game runs. Keep credit on the account: Runware reserves some for each check in progress and refuses further ones when the balance is too low, and those messages are not posted. |
| `CHAT_MODERATION_BASE_URL`                         | no                           | Root of the API that serves Jev, without `/v1/systemone`. Default `https://api.runware.ai`. Another provider works too, such as TypeSafe itself (`https://api.typesafe.ai`), with a key of its own.                                                                                                                                                                                                                     |
| `CHAT_MODERATION_MODEL`                            | no                           | The Jev model, as that API names it. Default `typesafe:jev@1.16`.                                                                                                                                                                                                                                                                                                                                                       |
| `CHAT_MODERATION_THRESHOLD`                        | no                           | Probability, above 0 and up to 1, from which a problem Jev sees refuses the message. Default `0.7`. Lower refuses more messages, harmless ones included.                                                                                                                                                                                                                                                                |
| `CHAT_MODERATION_ENABLED`                          | no                           | `false` posts every message unchecked. Default `true`.                                                                                                                                                                                                                                                                                                                                                                  |
| `MIN_APP_BUILD`                                    | no                           | The oldest build number of the phone apps that may still play. An older app shows only a request to update it. Raise it after a change that older apps cannot follow, once both stores offer the new build.                                                                                                                                                                                                             |
| `APPLE_*`, `GOOGLE_PLAY_*`, `STORE_TEST_PURCHASES` | for the phone apps' stores   | Section "The stores of the phone apps".                                                                                                                                                                                                                                                                                                                                                                                 |
| `SMTP_HOST`                                        | for emails and the store     | The mail server. Section "Email and legal details" explains this row and the next ones.                                                                                                                                                                                                                                                                                                                                 |
| `SMTP_PORT`                                        | no                           | Default `587`. Port 465 is TLS from the start; on any other port the server must offer STARTTLS.                                                                                                                                                                                                                                                                                                                        |
| `SMTP_USER`                                        | no                           | User of the mail server. Needs `SMTP_PASSWORD`.                                                                                                                                                                                                                                                                                                                                                                         |
| `SMTP_PASSWORD`                                    | no                           | Password of that user.                                                                                                                                                                                                                                                                                                                                                                                                  |
| `MAIL_FROM`                                        | for emails and the store     | The address the emails come from. The mail server must be allowed to send for its domain.                                                                                                                                                                                                                                                                                                                               |
| `CONTACT_EMAIL`                                    | for emails and the store     | Receives the messages of the contact form. No route shows it.                                                                                                                                                                                                                                                                                                                                                           |
| `LEGAL_NAME`                                       | for the store                | Name of the publisher. This value and the next ones are public.                                                                                                                                                                                                                                                                                                                                                         |
| `LEGAL_ADDRESS`                                    | for the store                | Address of the publisher, as it is to be shown.                                                                                                                                                                                                                                                                                                                                                                         |
| `LEGAL_PHONE`                                      | no                           | Phone number of the publisher, if it is to be shown.                                                                                                                                                                                                                                                                                                                                                                    |
| `LEGAL_EMAIL`                                      | for the store                | Email address shown on the legal pages.                                                                                                                                                                                                                                                                                                                                                                                 |
| `LEGAL_REGISTRATION`                               | for the store                | Company number (SIREN in France).                                                                                                                                                                                                                                                                                                                                                                                       |
| `LEGAL_VAT_NUMBER`                                 | no                           | VAT number, if the publisher has one.                                                                                                                                                                                                                                                                                                                                                                                   |
| `LEGAL_HOST`                                       | for the store                | Name, address and phone number of the company that hosts the server.                                                                                                                                                                                                                                                                                                                                                    |
| `LEGAL_MEDIATOR`                                   | no                           | Name, address and website of the consumer mediator, if there is one. Without it no page mentions one.                                                                                                                                                                                                                                                                                                                   |
| `COMPOSE_PROFILES`                                 | no                           | `bots` runs the bot players. Empty leaves them out.                                                                                                                                                                                                                                                                                                                                                                     |
| `BOTS_LLM_PROVIDER`                                | no                           | `anthropic` (default) or `openai_compatible`.                                                                                                                                                                                                                                                                                                                                                                           |
| `BOTS_LLM_MODEL`                                   | no                           | Model of the bots. Empty: no model is called.                                                                                                                                                                                                                                                                                                                                                                           |
| `BOTS_LLM_BASE_URL`                                | no                           | Endpoint of the model. Empty: the provider's own; required for `openai_compatible`.                                                                                                                                                                                                                                                                                                                                     |
| `BOTS_LLM_API_KEY`                                 | no                           | Key of the endpoint.                                                                                                                                                                                                                                                                                                                                                                                                    |
| `BOTS_LLM_REASONING_EFFORT`                        | no                           | How much an `openai_compatible` model reasons: `none`, `minimal`, `low`, `medium` or `high`. Empty: not sent.                                                                                                                                                                                                                                                                                                           |
| `BOTS_CONSOLE_PORT`                                | no                           | Port of the operator console inside the Compose network. Empty: no console.                                                                                                                                                                                                                                                                                                                                             |
| `BOTS_CONSOLE_TOKEN`                               | no                           | Password of the console, at least 16 characters. Required with a port.                                                                                                                                                                                                                                                                                                                                                  |
| `ANALYTICS_DB_PASSWORD`                            | no                           | Password of the database user of the dashboards (section "Statistics"). The automated deployment creates it.                                                                                                                                                                                                                                                                                                            |
| `BELTWORK_API_IMAGE`                               | no                           | The API image without its tag. Default `ghcr.io/florian-noirbent/beltwork-api`.                                                                                                                                                                                                                                                                                                                                         |
| `BELTWORK_WEB_IMAGE`                               | no                           | The web image without its tag. Default `ghcr.io/florian-noirbent/beltwork-web`.                                                                                                                                                                                                                                                                                                                                         |

`compose.yml` sets the rest: `NODE_ENV=production`, the database URL, `RUN_WORKER_IN_PROCESS=false`
on the API (the worker runs the events), `WORKER_METRICS_PORT=9464` on the worker, and
`TRUST_PROXY=uniquelocal`. The API trusts the `X-Forwarded-For` of private addresses because the
proxy is its only way in and Caddy replaces the header a client sends with the client's address;
the rate limits then count each player's address. Every other variable of the API keeps its
default (`apps/api/src/env-schema.ts`; README, "Docker", lists the local ones). Among them, the
limits and timings of the live update stream (section above, and `docs/architecture.md`, section
4.7): `STREAM_RATE_LIMIT_MAX` (30) per `STREAM_RATE_LIMIT_WINDOW_MS` (60000),
`STREAM_MAX_PER_PLAYER` (4), `STREAM_MAX_TOTAL` (1000) and `STREAM_HEARTBEAT_MS`
(25000). The world chat has `CHAT_POST_MAX` (5) messages per player
and `CHAT_POST_WINDOW_SECONDS` (30), bans the author of a refused message for
`CHAT_BAN_BASE_SECONDS` (60), doubled each time up to `CHAT_BAN_MAX_SECONDS` (86400) and forgotten
after `CHAT_BAN_FORGET_DAYS` (7), and keeps messages for `CHAT_MESSAGE_RETENTION_DAYS` (30) and the reports about them for
`CHAT_REPORT_RETENTION_DAYS` (365), which the worker reads. The worker also reads `JOURNAL_RETENTION_DAYS` (90), how long journal entries are
kept. The database timeouts of the API, the worker and the bots are
`DB_STATEMENT_TIMEOUT_MS` (30000), `DB_LOCK_TIMEOUT_MS` (10000), `DB_IDLE_IN_TRANSACTION_TIMEOUT_MS`
(30000) and `DB_CONNECTION_TIMEOUT_MS` (10000); `migrate` and `bootstrap` have none, so while a
migration locks a table for longer, the old release answers `500` instead of waiting. `.env` does
not reach these variables: to change one, add it to the `environment` of the `api` service (of the
`worker` service for the two retentions, of each process for the timeouts) in `compose.yml`.

The web image reads no variable at run time. Its `VITE_*` values are compiled in by the release
workflow: an empty `VITE_API_URL`, the repository variables
`VITE_GOOGLE_CLIENT_ID` and `VITE_APPLE_CLIENT_ID` (Settings, Secrets and variables, Actions, Variables), and the Actions secret `STRIPE_PUBLISHEABLE` as
`VITE_STRIPE_PUBLISHABLE_KEY`. The publishable key is public, and must be of the same Stripe account and mode as the API's secret key. Its Content-Security-Policy is written into
`index.html` from the same values (`apps/web/build/contentSecurityPolicy.ts`): scripts, styles,
images, fonts and connections from its own origin only, plus Google Identity Services when the
build has a client id and Stripe when it has a publishable key.

## The store

The store sells for real money through Stripe ([ADR-0016](adr/0016-store-and-vip.md)). It is off
until all of this is done:

1. **Products.** `npm run stripe:products --workspace @beltwork/api`, with the key in
   `STRIPE_PRODUCTS_KEY`, creates the products and prices of `gameconfig/shop.json`. Run it again
   after a change of a price or a product.
2. **Managed Payments** is activated in the Stripe dashboard (Settings, Managed Payments), or
   `STRIPE_MANAGED_PAYMENTS=false` makes the owner of the account the seller, who then declares the
   taxes.
3. **The webhook endpoint** `https://<BELTWORK_DOMAIN>/v1/shop/webhook/stripe` exists in the live
   account, with the events listed in `docs/architecture.md`, section 4.24.
4. **The keys** are Actions secrets of the repository:

   | Actions secret          | Value                                       | Goes to                                |
   | ----------------------- | ------------------------------------------- | -------------------------------------- |
   | `STRIPE_SECRET`         | live secret or restricted key               | `STRIPE_SECRET_KEY` in `.env`          |
   | `STRIPE_WEBHOOK_SECRET` | signing secret of the webhook endpoint      | `STRIPE_WEBHOOK_SECRET` in `.env`      |
   | `STRIPE_PUBLISHEABLE`   | live publishable key (spelled as it is set) | the web image, when a release is built |

5. **The mail server and the publisher** are set (section "Email and legal details").
6. **The switch** is the repository variable `SHOP_ENABLED`, set to `true`. The deploy workflow stops
   before it changes anything when the store is on and a key is missing or is a test key, or an email or legal detail is missing.

A release built before `STRIPE_PUBLISHEABLE` was set has no payment form: make a new one. To close
the store, set `SHOP_ENABLED` to `false` and deploy the same version again. Keep the keys: renewals
and refunds are still applied, and players can still cancel.

A restricted key needs write access to Checkout Sessions and Subscriptions, and read access to
Prices, Invoices, Invoice Payments, Payment Intents and Charges.

**Refunds.** The rules are in the terms of sale and ADR-0016, section 8. Buyers write to
`CONTACT_EMAIL`, and you refund by hand. A withdrawal from VIP within 14 days is one step in Stripe's Dashboard: **Cancel subscription**, immediately, with a prorated refund.
VIP then ends in the game too. A partial refund alone changes nothing: Stripe goes on charging and the
player keeps VIP. A full refund of the last month ends the subscription by itself.

### The builds for the stores

The workflow "Mobile apps for the stores" (`mobile-release.yml`) builds both apps signed, and keeps the
files for 30 days with its run. It sends nothing to a store: download them, then upload the `.aab` in the
Play Console and the `.ipa` with Apple's Transporter app. Start it with "Run workflow" on `master`, with
the version that players see. The number of the run is the build number, so an upload needs a new run,
not a re-run. Anyone with a GitHub account can download the files too. They hold no key.

It needs an environment `app-stores` in the settings of the repository, which only the branch `master`
may use and which asks you to approve each run ("Required reviewers"), with these secrets:

| Secret                                                    | What it is                                                                                                            |
| --------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------- |
| `ANDROID_KEYSTORE_BASE64`                                 | The file of the upload key: `base64 < upload.keystore`                                                                |
| `ANDROID_KEYSTORE_PASSWORD`                               | The password of the file                                                                                              |
| `ANDROID_KEY_ALIAS`, `ANDROID_KEY_PASSWORD`               | The key in it                                                                                                         |
| `APPLE_TEAM_ID`                                           | The ten characters of the team                                                                                        |
| `APP_STORE_CONNECT_KEY`                                   | The `.p8` file of a team key of App Store Connect with the role Admin, which can use the certificate that Apple keeps |
| `APP_STORE_CONNECT_KEY_ID`, `APP_STORE_CONNECT_ISSUER_ID` | Its id, and the one of the issuer above the list of keys                                                              |

The upload key is made once, on your own computer. Keep a copy of the file and its passwords outside
GitHub. Google can replace a lost one, since Play App Signing holds the key that players get.

```sh
keytool -genkeypair -keystore upload.keystore -alias upload -keyalg RSA -keysize 4096 -validity 10000
```

The iOS build runs on GitHub's `xcode-27` machines. Don't add your own Mac as a runner of this public
repository: a pull request can edit a workflow to run its code there.

The apps offer only an email and a password until `SignIn.xcconfig` turns on Google and Apple
([apps/mobile/README.md](../apps/mobile/README.md), "Sign-in").

What the iOS app collects is in `PrivacyInfo.xcprivacy`. The privacy answers in both stores must say the
same as that file and the privacy page of the game.

### Sign in with Apple

It needs a paid Apple developer account. Until the steps below are done, no client shows its button. In
[Certificates, Identifiers & Profiles](https://developer.apple.com/account/resources):

1. [Identifiers](https://developer.apple.com/account/resources/identifiers/list): an App ID of type App
   with the explicit bundle id `uk.nofl.beltwork`, and "Sign in with Apple" turned on as a primary App
   ID. The website needs it too, also before the iPhone app is released.
2. Identifiers: a Services ID with the identifier `uk.nofl.beltwork.web`. Players see its description, so
   it is `Beltwork`. Turn on "Sign in with Apple" and configure it with the primary App ID of step 1, the
   domain `beltwork.nofl.uk` and the return URL `https://beltwork.nofl.uk/login`, which must be exact.
3. [Keys](https://developer.apple.com/account/resources/authkeys/list): a new key with "Sign in with
   Apple" for that App ID. It is not the In-App Purchase key of the store. Apple gives its `.p8` file once.
4. Services, "Sign in with Apple for Email Communication": the domain and the address of `MAIL_FROM`.
   Otherwise the emails to players who hide their address do not arrive.

Then in the settings of the repository, Secrets and variables, Actions:

| Name                        | Kind     | Value                                                                          |
| --------------------------- | -------- | ------------------------------------------------------------------------------ |
| `APPLE_SIGN_IN_PRIVATE_KEY` | secret   | The whole text of the `.p8` file                                               |
| `APPLE_SIGN_IN_KEY_ID`      | variable | The ten characters of the key                                                  |
| `APPLE_SIGN_IN_TEAM_ID`     | variable | The ten characters of the team, in the top right corner of Apple's page        |
| `VITE_APPLE_CLIENT_ID`      | variable | The Services ID, `uk.nofl.beltwork.web`. It turns on the button of the website |

The next release builds the Services ID into the site, and the deploy workflow writes the five
`APPLE_SIGN_IN_*` values in `.env`. It stops when `VITE_APPLE_CLIENT_ID` is set without the key. Without
the key it passes none of them, and `.env` keeps what it holds. The iPhone app has its own switch
([apps/mobile/README.md](../apps/mobile/README.md), "Sign-in"). On another host, write the values there by
hand, the key on one line between single quotes, with `\n` for its line ends.

Apple refuses `localhost`, so the button can only be tried on the real domain.

To turn the button of the website off, delete `VITE_APPLE_CLIENT_ID` and release again. The API goes on accepting
the tokens of the website until `APPLE_SIGN_IN_WEB_CLIENT_ID` is emptied in the server's `.env`. Players who have
only an Apple account then need the iPhone app or a password.

### The stores of the phone apps

The apps sell through Apple and Google ([ADR-0019](adr/0019-app-store-purchases.md)), each with its own
switch, off by default.

The deploy workflow writes the settings of Google Play. It holds the package, the two service accounts
and the audience. The Actions secret `GOOGLE_PLAY_PRIVATE_KEY` is the `private_key` of the JSON key of
the service account, pasted with its line ends or with its `\n`. The repository variable
`GOOGLE_PLAY_ENABLED` set to `true` opens the store. With the secret and without the variable, the
workflow writes the store as closed, also over a `GOOGLE_PLAY_ENABLED=true` written by hand. Without
the secret, the workflow passes none of them and `.env` keeps what it holds; with the variable on and
without the secret, it stops. The rules
of the section "Email and legal details" about a removed value and a rollback apply to them too.

The workflow does not know the settings of Apple's store: write them by hand in the server's `.env`, where a
deployment keeps them, and restart the API. A private key goes there on one line, between single
quotes, with `\n` for its line ends.

The product ids are the `store_product_id` of `gameconfig/shop.json`, the same in both stores. The
starter pack is a consumable, VIP renews every month.

**Apple** (App Store Connect):

1. The agreement for paid apps is signed, with the bank and tax details.
2. The app has a consumable and an auto-renewable subscription of one month, with Family Sharing off.
3. Users and Access, Integrations, In-App Purchase: a key. Its file is `APPLE_PRIVATE_KEY`, with
   `APPLE_KEY_ID` and `APPLE_ISSUER_ID`. `APPLE_APP_ID` is the numeric Apple ID of the app, and
   `APPLE_BUNDLE_ID` its bundle id.
4. App Information, App Store Server Notifications: version 2, with the URL
   `https://<BELTWORK_DOMAIN>/v1/shop/webhook/apple` for production and for the sandbox.
5. `APPLE_STORE_ENABLED=true`. During a review also `STORE_TEST_PURCHASES=true`: Apple's reviewers buy
   with test money from the production server. Anyone with a test account can then buy for nothing, so
   turn it off afterwards.

**Google** (Play Console and Google Cloud):

1. A payments profile exists.
2. The app has a one-time product and a subscription with one auto-renewing monthly base plan, without
   pausing.
3. A service account of a Google Cloud project with the Google Play Android Developer API turned on is
   invited in the Play Console, with the rights to view financial data and to manage orders and
   subscriptions. It is `GOOGLE_PLAY_SERVICE_ACCOUNT`, and the `private_key` of its JSON key
   `GOOGLE_PLAY_PRIVATE_KEY`.
4. A Pub/Sub topic lets `google-play-developer-notifications@system.gserviceaccount.com` publish. A push
   subscription sends it to `https://<BELTWORK_DOMAIN>/v1/shop/webhook/google` with authentication on:
   its service account is `GOOGLE_PLAY_PUSH_ACCOUNT`, and its audience `GOOGLE_PLAY_PUSH_AUDIENCE`.
5. Monetization setup of the app: the topic, with notifications for subscriptions, voided purchases and
   all one-time products.
6. `GOOGLE_PLAY_PACKAGE_NAME` is the package of the app, and `GOOGLE_PLAY_ENABLED=true` opens the store.
   For another project or app, change the four `GOOGLE_PLAY_*` values in `.github/workflows/deploy.yml`.

**Refunds** are asked from the store, which decides. When you refund by hand in the Play Console, also
choose to remove the entitlement: a refund alone leaves VIP running.

To close a store, set its switch to `false` and keep its settings, so that renewals and refunds are
still applied.

## Email and legal details

The mail server sends the contact form, the password reset and the confirmation
of a purchase. Without it the game runs, and the first two answer
`503 email_unavailable`. The publisher's details are on the legal pages, which everyone can read.

[Resend](https://resend.com) sends the emails. The deploy workflow holds its host, port and user and
the address the emails come from, `noreply@beltwork.nofl.uk`. To set it up:

1. Add `beltwork.nofl.uk` at <https://resend.com/domains>. "Sign in to Cloudflare" adds its DNS
   records, on `send.beltwork` and `resend._domainkey.beltwork`. Wait until the domain is verified.
2. Create an API key that may only send, and store it as the Actions secret `RESEND`.

Without the secret, the workflow warns and passes no email setting. With it, it first sends an email
to Resend's test address `delivered@resend.dev`, and stops before it changes anything when Resend
refuses the key or the domain. Another mail server is a change of the `SMTP_*` and `MAIL_FROM` values
and of that check in `.github/workflows/deploy.yml`, and of `MAIL_FROM` and the last step of `watch.yml`.

The same workflow holds the address that receives what visitors write (`CONTACT_EMAIL`), which
`watch.yml` repeats for its own emails, and the publisher's details (`LEGAL_*`). The owner chose to publish them. The address is only the city and the
country: keep the street out of the repository. A phone number, a VAT number and a mediator are
optional: no page mentions one that is not set. To show one, add it there, also in the list that the
last step passes on.

**Before the store opens**, set the secret `RESEND`. With `SHOP_ENABLED=true` and without it, the
deploy workflow stops. The API refuses to start with the store on and another setting missing.

The workflow writes all of them into `.env` under the same names, but `RESEND` as `SMTP_PASSWORD`. By
hand, copy them there from the workflow, a value with spaces between single quotes.

- **Characters.** A value is one line without `'`, `"`, `\`, `$` or a backtick: the workflow refuses
  them. Write an apostrophe as `’`, and choose a password without these characters.
- **Removing a value.** A value that the workflow does not pass changes nothing on the server: `.env`
  keeps the old value. Empty it there.
- **Rollback.** The workflow leaves out the settings that an older release does not know, and names them
  in a warning.

After the first deployment with a mail server, send a message through the contact form and ask for a
password reset: the API checks the settings only when it sends an email.

## Statistics

The game records its statistics itself ([ADR-0021](adr/0021-analytics-in-the-database.md)). A dashboard
tool reads them from the views of the schema `analytics` (`docs/database.md`, "Analytics"). On the
shared server that is the Metabase that runs there for another project, so Beltwork runs no tool of its
own.

`deploy/compose.vps.yml` publishes PostgreSQL on `172.20.0.1:8301`, which the containers of the server
reach and the internet does not. Each deployment gives the user `beltwork_analytics` its access. To add
the database in Metabase, choose PostgreSQL with these values. Port 8301 must be free on the server
before the first deployment that uses it: `ss -ltn | grep 8301` prints nothing.

| Field            | Value                                                             |
| ---------------- | ----------------------------------------------------------------- |
| Host and port    | `172.20.0.1`, `8301`                                              |
| Database, schema | `beltwork`, `analytics`                                           |
| User             | `beltwork_analytics`                                              |
| Password         | `ANALYTICS_DB_PASSWORD` in `~/beltwork/.env`, set at a deployment |

The user can read those views only, and a query ends after 30 seconds unless the tool sets another limit. Every view of players has the
column `is_bot`: filter on `false` in each question about players. `market_prices` and `contracts` count
everyone, since bots and players share one market.

`deploy/metabase/create-dashboards.mjs` adds the database and five dashboards in a collection
"Beltwork": Activity, Retention and drop-off, Progress, Market, and Purchases. Each compares and filters
by platform, and all but Purchases by status too. It needs Node, the address of the Metabase, and an
API key of its administrators (Admin settings, Authentication, API keys):

```bash
METABASE_URL=https://metabase.example METABASE_API_KEY=mb_... ANALYTICS_DB_PASSWORD=... \
  node deploy/metabase/create-dashboards.mjs
```

The SQL is in `deploy/metabase/dashboards.mjs`. Change it there and run the script again: it overwrites
the cards and dashboards of the same names, and touches nothing outside its collection. So rename a
dashboard that you change by hand in Metabase.

## What runs on every release

Every `docker compose up` runs the chain `postgres`, `migrate`, `bootstrap`, then `api` and
`worker`, each step only once the one before succeeded:

- `migrate` applies the migrations of the new image that the database lacks, in order, and records
  them in `drizzle.__drizzle_migrations`. With nothing to apply it changes nothing.
- `bootstrap` brings the world to what the new code and config expect, and only adds what is
  missing: it tops the asteroid belt up, creates the accounts, hubs, contract week and scheduled
  events that do not exist yet, and stores changed hub parameters with a `retune` row without
  touching any stock (`docs/database.md`, "Lifecycle"). Last, it counts the stored net worth of
  every station again at the new config's values (`station_net_worth`, ADR-0012, section 6), so a
  change of `base_value_credits` or of a building cost reaches the leaderboard here. Stations that
  the old release settles after this step keep their previous row until their next settle by the
  new release, since the old release does not write it. Running it twice is the same as running it
  once.
- A failed step stops the chain, and neither `api` nor `worker` starts.

`up` replaces the `api` and `worker` containers of a new image before the chain has run. The
release steps below therefore run the chain first with `docker compose run --rm bootstrap` (which
runs `migrate` as its dependency): when a migration fails, the old release keeps serving and
nothing else changed.

## Migrations preserve player data

From this release on, the database holds players' stations, and the default of roadmap section
3.8 is reversed: every migration preserves player data. Concretely:

- No migration deletes, truncates or resets player rows, and no change may need
  `npm run db:reset`. That command is for development only: it refuses `NODE_ENV=production` and
  the API image does not ship it.
- A migration that changes the shape of existing rows converts them, and `src/db/migrations.test.ts`
  tests the conversion on rows seeded in the schema before it.
- A new concept that existing players need (a row per player, a starting value) is backfilled for
  them, by the migration or by the idempotent bootstrap. Leaving existing players without it is no
  longer acceptable.
- A migration must keep the previous release working. While a release rolls out, the old `api`
  and `worker` run against the migrated schema until their containers are replaced, and a rollback
  runs the previous release on it (below). So a change is made in two releases: first add (a new
  table, a nullable column or one with a default) and start writing it; drop or rename what the
  old code reads only in a later release. The readiness check accepts a database with later
  migrations than the image knows for the same reason.
- A PR that adds a migration says in its description how existing data is carried over, and adds
  the line of the migration to `docs/database.md`.

## Releasing

A release is a version tag on `master`. Publishing is the owner's decision; the workflow never
publishes from anything but a pushed tag of the form `v<major>.<minor>.<patch>` (`v1.2.3`). A tag
of another shape, such as the pre-release `v1.2.3-rc.1`, does not start it, and it does not check
that the tagged commit is on `master`: that is step 1 below.

1. Check that CI is green on the commit of `master` to release.
2. Optionally, run the release workflow as a dry run first: Actions, Release, "Run workflow" on
   `master`. It builds both images, runs the golden path against them and publishes nothing.
3. Tag the commit and push the tag:

   ```bash
   git tag -a v1.2.3 -m "Beltwork 1.2.3"
   git push origin v1.2.3
   ```

   The workflow downloads the art from Git LFS, builds `beltwork-api` and `beltwork-web`, fails if
   an image of the game is missing from the web image, starts the end-to-end stack on those
   exact images (`deploy/compose.yml` with `deploy/compose.e2e.yml`), runs the golden path, and
   only if it passes pushes the tags `1.2.3`, `1.2` and `sha-<commit>` of both images. Its summary
   lists the pushed tags.

4. Deploy it with the deploy workflow (section "Automated deployment"), or by hand: on the host, back the database up (section "Backups"), then set `BELTWORK_VERSION=1.2.3` in
   `.env`, take the `compose.yml` and `Caddyfile` of the new tag (and their `.vps` files) if they changed, and run:

   ```bash
   docker compose pull
   docker compose run --rm bootstrap      # migrations and bootstrap; the old release still serves
   docker compose up --detach --wait      # replace api, worker and web with the new images
   ```

   If `run` fails, nothing was replaced: read `docker compose logs migrate bootstrap`, set
   `BELTWORK_VERSION` back, and fix forward. Players see an interruption of a few seconds while
   the `api` container is replaced, and every open live update stream (`/v1/stream`) drops; the
   browsers open them again by themselves (section "The live update stream").

5. Check the release: `docker compose ps` shows `postgres`, `api`, `web` and `proxy` healthy and
   `worker` running, the game loads at
   `https://<BELTWORK_DOMAIN>`, and `docker compose logs --since 10m api worker` shows no error.

## Rollback

With the deploy workflow, run it with the previous version. By hand, to run the previous release again, set `BELTWORK_VERSION` back to it in `.env` and run
`docker compose up --detach --wait`. Its `migrate` finds no migration to apply (the database is
ahead of it, which its readiness check accepts), its `bootstrap` stores the hub parameters of its
own config again, and its `api` and `worker` replace the new ones. This works because every
migration keeps the previous release working (section above). One exception: before you go back behind
`0051_help_requests`, delete the rows of `trade_trips` with a `help_request_id`
([ADR-0023](adr/0023-help-crates.md)).

When a release has damaged data, or a migration was not compatible with the previous release,
rolling the code back is not enough: restore the backup taken before the release (next section)
with the previous `BELTWORK_VERSION`. Everything players did since that backup is lost, which is
why the rules above matter.

## Backups

The database is the only state that matters: the images are rebuilt from tags, and Caddy obtains
new certificates by itself (its volume `caddy_data` only spares Let's Encrypt the requests).

Back up with `pg_dump` in its custom format, from the running database:

```bash
docker compose exec -T postgres pg_dump --username beltwork --format custom --no-privileges beltwork \
  > "beltwork-$(date -u +%Y%m%dT%H%M%SZ).dump"
```

The public game does all of this by itself (section "Watching the server"). On another host, take one
before every release, and at least daily from `cron`. Copy each file off the
host (another machine or an object store), keep several days of them, and restore one into a
scratch database from time to time to know that they work: a backup that was never restored is
not known to be one.

To restore, stop everything that writes, restore, and start again:

```bash
docker compose stop proxy api worker bots
docker compose exec -T postgres pg_restore --no-privileges --file - \
  < beltwork-20270101T000000Z.dump > restore.sql &&
docker compose exec -T postgres psql --quiet --username beltwork --dbname beltwork \
  --set ON_ERROR_STOP=1 --single-transaction \
  --command 'DROP SCHEMA IF EXISTS analytics, drizzle, public CASCADE' \
  --command 'CREATE SCHEMA public AUTHORIZATION pg_database_owner' --file - < restore.sql &&
rm restore.sql &&
docker compose up --detach --wait
```

It empties the database first, the migration journal (`drizzle.__drizzle_migrations`) included,
because a table or view that a later migration added would stop the restore or the next migration.
`pg_restore --clean` only drops what the dump holds. `--single-transaction` leaves the database as it
was if the restore fails. `--no-privileges` leaves out the grants of the user of the dashboards, whom
another server does not have; the next deployment gives them again (section "Statistics"). Run it with the `BELTWORK_VERSION` the backup was taken with, or a later
one: `up` then applies the migrations that are missing.

## The end-to-end stack

The CI job `End-to-end` and the release workflow run the golden path against this stack, built
from the checkout, with the changes of `deploy/compose.e2e.yml` and the public test values of
`deploy/e2e.env` (`npm run e2e:stack`; README, "End-to-end stack"). The changes are only those
the test clock needs, plus what a machine without a domain needs: the API runs with
`NODE_ENV=development`, because the test clock is refused in production, and runs the domain
event agent in its process with no `worker`, because the clock offset lives in that process; the
proxy serves plain HTTP on `http://localhost:5174`; the database lives in memory. Images, build
arguments, proxy routes, the migrate and bootstrap chain, the trusted proxy and the
Content-Security-Policy are production's.

## Open questions for the owner

- **The database.** The stack runs PostgreSQL in a container with a local volume. A managed
  PostgreSQL 19 of the chosen provider would bring its own backups and point-in-time recovery; it
  would replace the `postgres` service and the database URL of `compose.yml`.
- **Image visibility.** Public packages on ghcr.io need no login on the host; private ones need a
  token there.
- **Google sign-in.** It needs the client id of a Google "Web application" client that allows the
  origin of the domain, set as the repository variable `VITE_GOOGLE_CLIENT_ID`. The next release builds
  it into the site, and the deploy workflow writes it as `GOOGLE_CLIENT_ID` in `.env`. After a change of
  the variable, make a new release: an older site sends the old id. On another host, write it there by
  hand.
