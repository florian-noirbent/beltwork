# Beltwork

[![CI](https://github.com/florian-noirbent/beltwork/actions/workflows/ci.yml/badge.svg)](https://github.com/florian-noirbent/beltwork/actions/workflows/ci.yml)

Monorepo for the Beltwork web client and API. Beltwork is a cozy, browser-based automation and
trading game set in the asteroid belt: players run a station, mine shared asteroids and build up a
supply chain at their own pace.

## Documentation

- [`AGENT.md`](AGENT.md): the entry point for contributors, with what is built today and the rules
  of the code.
- [`docs/beltwork_game_design_document.md`](docs/beltwork_game_design_document.md): the game design.
- [`docs/roadmap.md`](docs/roadmap.md): the plan from the current proof of concept to the MVP, and
  the open design decisions.
- [`docs/architecture.md`](docs/architecture.md), [`docs/web_architecture.md`](docs/web_architecture.md),
  [`docs/route.md`](docs/route.md), [`docs/database.md`](docs/database.md): how the API and the web
  client are built, every route, every table.
- [`docs/adr/README.md`](docs/adr/README.md): architecture decision records.
- [`docs/deployment.md`](docs/deployment.md): the production stack, releases, rollback and backups.
- [`docs/security.md`](docs/security.md): threats, controls and the risks left open.
- [`docs/style-guide.md`](docs/style-guide.md): lint and formatting rules.
- [`gameconfig/README.md`](gameconfig/README.md): the game config files.

## Stack

- Frontend: React, TypeScript, Vite, Tailwind
- Backend: Fastify, TypeScript
- Database: PostgreSQL
- ORM: Drizzle
- Tests: Vitest
- Containers: Docker, Docker Compose

## Project structure

- `apps/web`: React app
- `apps/api`: Fastify API, and the worker process that runs deferred game events
- `packages/game-config`: schemas, typed catalog and loader for the game config
- `packages/contracts`: Zod schemas and types for every API request, response and error
  (listed per route in `docs/route.md`)
- `packages/domain`: pure game rules with no I/O, clock or random source of their own (described
  in `docs/architecture.md`)
- `gameconfig`: game data/configuration files (described in `gameconfig/README.md`)
- `deploy`: the production Compose stack and its reverse proxy (described in
  `docs/deployment.md`)
- `e2e`: the Playwright end-to-end suite

## Prerequisites

- Node.js 26 (pinned in `.nvmrc`, same major as the Dockerfiles and CI; run `nvm use`)
- npm, the version bundled with Node.js 26
- Docker Desktop (optional, for containerized Postgres/API)

## Install

```bash
npm install
```

## Run locally

App env files:

- API: copy `apps/api/.env.example` to `apps/api/.env`
- Web: copy `apps/web/.env.example` to `apps/web/.env`

Outside production the API accepts its defaults: the development session secret, open metrics,
and CORS for any origin. With `NODE_ENV=production` it refuses to start with the default (or a
shorter than 32 characters) `SESSION_COOKIE_SECRET`, without a `METRICS_TOKEN` of at least 32
characters, or without `WEB_APP_URL`, the only origin it then allows.
Behind a reverse proxy, set `TRUST_PROXY` to the proxy's address so the auth rate limit counts
each client, not the proxy. The variables are listed in `apps/api/.env.example`.

Prepare the database (Postgres from `docker compose up -d postgres`, or your own):

```bash
npm run db:migrate
npm run world:bootstrap
```

Start API:

```bash
npm run dev:api
```

In development the API also runs the domain event agent, which wakes stations when an upgrade
finishes and advances mining operations when they fall due, so this one command is enough to
play. Upgrades complete without it too: every read of the station settles it to the current time. To run the
agent in its own process, as Compose and production do, set `RUN_WORKER_IN_PROCESS=false` in
`apps/api/.env` and start the worker beside the API:

```bash
npm run dev:worker
```

The two modes:

| Mode           | `RUN_WORKER_IN_PROCESS`                      | Processes      | Who runs the agent       |
| -------------- | -------------------------------------------- | -------------- | ------------------------ |
| In process     | `true` (the default in development)          | API            | The API                  |
| Separate agent | `false` (the default in test and production) | API and worker | The worker (one or more) |

Several agents may run at once (two workers, or a worker beside an API with its own agent): each
event still runs once. The API and the worker stop gracefully on SIGTERM or Ctrl+C: they finish
the request or event in progress and close the database connections before they exit.
`DOMAIN_EVENTS_POLL_INTERVAL_MS` sets how often the agent looks for due events (10 seconds by
default).

Start web app:

```bash
npm run dev:web
```

## Quality guardrails

Check formatting:

```bash
npm run format:check
```

Format files:

```bash
npm run format
```

Lint and typecheck (separate commands):

```bash
npm run lint
npm run typecheck
```

`npm run lint` covers the scripts, the packages, the API and the web client.
`npm run lint --workspace @beltwork/api` covers the API alone.

Validate the game config (also checked by the API at boot, which refuses to start on an
invalid config):

```bash
npm run config:validate
```

Run all checks:

```bash
npm run check
```

Simulate the economy: scripted bot players play the domain rules on the game config for 26 weeks
by default, and the command prints a report of prices, contracts, faucets and sinks and the bots'
incomes. Its options and the report format are in
[`packages/domain/test/harness/README.md`](packages/domain/test/harness/README.md).

```bash
npm run economy:simulate
```

Pre-commit hook:

- Husky + lint-staged are configured.
- On commit, staged files are auto-formatted with Prettier.

## Test

```bash
npm test
```

API tests that need PostgreSQL are skipped unless `RUN_DB_TESTS=1` is set. See
[Test database](#test-database) to run them.

### End-to-end tests

The `e2e` workspace holds one Playwright spec, the golden path of the MVP
(`e2e/tests/golden-path.spec.ts`, roadmap item P8-04): a new player starts as a guest, scans an
asteroid and sends a rig from the map, builds life support, the radiators, the refinery and the
Trade Dock, refines a batch of metal plates, sells them at a hub from the market page and sees the
credits in the header. It plays through the web app. It reads the API only to decide what to do
next (the nearest asteroid, whether the station can pay for a building, a hub that buys the
plates) and to move the API clock forward instead of waiting (`POST /v1/test/clock/advance`,
[`docs/route.md`](docs/route.md), section 1.14).

It runs against the production stack of `deploy/compose.yml`, built from the checkout and changed
only where the test clock needs it (see [End-to-end stack](#end-to-end-stack)). It needs Docker,
and a Chromium for Playwright:

```bash
npm exec --workspace @beltwork/e2e -- playwright install chromium   # once
npm run e2e:stack        # build and start the end-to-end stack, wait until it answers
npm run e2e              # run the suite; arguments after -- go to playwright test
npm run e2e:stack:down   # stop the stack and throw its database away
```

`E2E_WEB_URL` and `E2E_API_URL` point the suite at another stack (defaults
`http://localhost:5174` for both, since the proxy serves the API on the web app's origin), and
`PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH` at a Chromium already on the machine. The suite is not part
of `npm test` or `npm run check`. Besides the game, it checks that the page carries the
Content-Security-Policy of the build and that the browser reported no violation of it.

## Continuous integration

`.github/workflows/ci.yml` runs on every push to `master` and on every pull request. A newer push
to a pull request cancels its run in progress; runs on `master` always finish. Each job installs
dependencies through the shared `.github/actions/setup` action. Dependabot
(`.github/dependabot.yml`) proposes action and npm updates weekly.

Gates CI enforces, one job each. Together they are `npm run check`:

| Job                   | Command                                                                                           |
| --------------------- | ------------------------------------------------------------------------------------------------- |
| Format                | `npm run format:check`                                                                            |
| Lint                  | `npm run lint` (scripts, packages, API and web client)                                            |
| Typecheck             | `npm run typecheck`                                                                               |
| Game config           | `npm run config:validate`                                                                         |
| Build                 | `npm run build`                                                                                   |
| Web and package tests | `npm test` in `@beltwork/web`, `@beltwork/contracts`, `@beltwork/game-config`, `@beltwork/domain` |
| API tests             | `npm test --workspace @beltwork/api` against PostgreSQL 17, migrations applied                    |

Two more jobs are not part of `npm run check`. **End-to-end** needs Docker and a browser: it
installs the Chromium of the pinned `@playwright/test`, builds the images and starts the
end-to-end stack on an empty database (`npm run e2e:stack`), runs the golden path
(`npm run e2e`), and on a failure prints the logs of the stack and uploads the Playwright report.
**Dependency audit** asks the npm registry: it runs `npm run audit:deps`, which fails on any known
vulnerability of a production dependency (`npm audit --omit=dev`) and on a high or critical one of
any dependency (`npm audit --audit-level=high`). Development tools that never ship may carry a
lower one until their maintainers publish a fix.

`.github/workflows/release.yml` builds the release images. On a version tag (`v1.2.3`) it builds
the API and web images, runs the golden path against the end-to-end stack on those images, and
then publishes them to the GitHub Container Registry. "Run workflow" on any branch, and a pull
request that changes the images or `deploy/`, run it as a dry run that builds and tests and
publishes nothing. [`docs/deployment.md`](docs/deployment.md) describes releases.

### Run the CI checks locally

Use Node 26 (`nvm use`), then:

```bash
npm ci
npm run check
```

`npm run check` skips the API tests that need PostgreSQL unless `RUN_DB_TESTS=1` is set.

For the API tests, set up the test database once (next section), then:

```bash
NODE_ENV=test RUN_DB_TESTS=1 npm test --workspace @beltwork/api
```

The `VAR=value command` prefixes here and below are POSIX shell syntax. In PowerShell, set each
variable first (`$env:NODE_ENV = 'test'; $env:RUN_DB_TESTS = '1'`), then run the command.

### Test database

The API tests truncate every table before each test, so they run against their own database,
`beltwork_test`. With `NODE_ENV=test` the API connects to `DATABASE_URL_TEST` and refuses to start
if it equals `DATABASE_URL`.

The Compose Postgres service publishes port `5433` on the host. `apps/api/.env.example` and the
defaults in `apps/api/src/config.ts` use the same port, so no extra configuration is needed:

```bash
docker compose up -d postgres
docker compose exec postgres createdb -U postgres beltwork_test
NODE_ENV=test npm run db:migrate
```

`db:migrate` targets `DATABASE_URL`, or `DATABASE_URL_TEST` when `NODE_ENV=test`. Run it again
after pulling new migrations. In CI the PostgreSQL service listens on `5432` and the workflow sets
both URLs explicitly.

## Database & Drizzle

Use `apps/api/.env.example` as template for local API env values.

Schema reference:

- `docs/database.md`

Generate migrations:

```bash
npm run db:generate
```

Apply migrations:

```bash
npm run db:migrate
```

Bring a migrated database to a playable state (today: generate the asteroid belt up to its
target, schedule the event that keeps it at its target during play, create the ledger's treasury,
which pays each new player's starting credits, create the trading hubs of `gameconfig/hubs.json`
with their stocks, create the contract week of the current time with its Aldrin Cycler path and
its delivery contracts and schedule the event that opens each next week, schedule the hourly
event that deletes old idempotency keys, and schedule the hourly event that deletes abandoned
guests). Players cannot be created before it has run. Idempotent: it only
creates what is missing, so it is safe to run again. It never changes a hub stock: after a change
of `hubs.json` it stores the new values of a hub commodity and records the step in the hub's price
history (`gameconfig/README.md`).

```bash
npm run world:bootstrap
```

Wipe the database and start over: drops the schema, applies every migration, then runs the world
bootstrap. Every player, station and event is lost. It prints the database and host it drops,
always refuses `NODE_ENV=production`, and refuses a host other than `localhost`, `127.0.0.1` or
`::1` unless `--force` is given. The API Docker image does not contain it.

```bash
npm run db:reset
npm run db:reset -- --force   # a database on another host
```

These commands use `DATABASE_URL` from `apps/api/.env` (`DATABASE_URL_TEST` when `NODE_ENV` is
`test`). `npm run asteroids:generate` runs the asteroid belt top-up of the bootstrap alone.

## Observability

The API serves two probes and its metrics. `docs/architecture.md`, section 4.14, describes each
metric and log line.

- `GET /live`: liveness probe. It answers `200` with `{ "status": "ok" }` while the process runs.
- `GET /ready`: readiness probe. It answers `200` with `{ "status": "ready" }` when PostgreSQL
  answers and has the latest migration of the code (from `apps/api/drizzle/meta/_journal.json`).
  Otherwise it answers `503` with `{ "status": "not_ready", "reason": "..." }`, where the reason
  is `database_unreachable`, `migrations_pending` (run `npm run db:migrate`) or `check_failed`.
- `GET /metrics`: the API's metrics in the Prometheus text format: HTTP requests and their
  duration, domain event runs, their duration and start lag, the event backlog (due events, the
  age of the oldest one, parked events), database pool connections and process memory. When
  `METRICS_TOKEN` is set, a scrape must send `Authorization: Bearer <token>`; production requires
  the token.

The worker has no HTTP server. Set `WORKER_METRICS_PORT` to have it serve its own metrics
(`GET /metrics`, behind the same token) on that port. The event backlog is read from the database,
so only the API reports it, once however many workers run.

Every request gets an id: the `X-Request-Id` header the client or a proxy sent, when it is 1 to
128 letters, digits, `-`, `_`, `.` or `:`, or a new UUID otherwise. It is logged as `reqId` on every
line of the request and sent back as `X-Request-Id`. Logs are JSON lines (pino), and the error
serializer removes the parameters of failed queries.

A lost database connection (PostgreSQL restarts, for example) does not stop the API or the
worker: it is logged as `database_pool_client_error`, and the pool opens new connections once
PostgreSQL is back.

## Docker

Run the whole stack from a clean volume, with no other step:

```bash
docker compose up --build
```

Compose starts, in order: `postgres`; `migrate`, which applies the migrations and exits;
`bootstrap`, which runs the world bootstrap and exits; then `api` (port 3000) and `worker`, which
wait for both to complete successfully. `worker` runs the domain event agent from the API image
(`node apps/api/dist/worker.js`) and publishes no port; it serves its metrics on port 9464 inside
the Compose network only. `api` runs with `RUN_WORKER_IN_PROCESS=false`,
so it only answers HTTP. `docker compose up --scale worker=2` runs two workers, and each event
still runs once. `web` serves the built app with nginx on
[http://localhost:5173](http://localhost:5173). The world has its asteroid belt and its treasury on first start.
Later starts run the same steps and change nothing that exists. During play the worker keeps the
belt at its target: a launch that empties an asteroid triggers a top-up at once, and a scheduled
top-up runs every hour (`gameconfig/map.json`, `top_up_interval_sec`).

The stack is for local use on this machine; the production stack is `deploy/compose.yml`
([`docs/deployment.md`](docs/deployment.md)). Every port (Postgres 5433, API 3000, web 5173) is
published on `127.0.0.1` only, and the API runs with `NODE_ENV=production`, so its session cookie
is `Secure`: browsers accept it over plain HTTP only from a loopback address such as
`localhost`. Open the app at `http://localhost:5173`, not at a LAN address.

The API image contains `gameconfig/` (at `/app/gameconfig`, set by `GAME_CONFIG_DIR`) and
validates it at start. It holds the run-time dependencies only, and not `db:reset`.

Configuration, read from the shell or a root `.env` file (see `.env.example`), all optional for
local use:

| Variable                | Used by                         | Default                 | Purpose                                                                                                                                     |
| ----------------------- | ------------------------------- | ----------------------- | ------------------------------------------------------------------------------------------------------------------------------------------- |
| `SESSION_COOKIE_SECRET` | API, worker, migrate, bootstrap | public local-only value | Signs session cookies. The stack runs with `NODE_ENV=production`, so this must be at least 32 characters. Set it before exposing the stack. |
| `WEB_APP_URL`           | API, worker, migrate, bootstrap | `http://localhost:5173` | The only origin CORS allows. Set it to where the web app is opened.                                                                         |
| `METRICS_TOKEN`         | API, worker, migrate, bootstrap | public local-only value | Bearer token of `GET /metrics` on the API and the workers. At least 32 characters. Set it before exposing the stack.                        |
| `VITE_API_URL`          | web image build                 | `http://localhost:3000` | Where the browser reaches the API. Compiled into the bundle.                                                                                |
| `VITE_GOOGLE_CLIENT_ID` | web image build                 | empty                   | Google sign-in client id. Compiled into the bundle.                                                                                         |

`worker`, `migrate` and `bootstrap` sign no cookie and answer no browser: they receive
`SESSION_COOKIE_SECRET` and `WEB_APP_URL` only because they validate the same environment as the
API. `migrate` and `bootstrap` receive `METRICS_TOKEN` for the same reason.

`VITE_*` values are build arguments, not run-time variables: after changing one, rebuild with
`docker compose build web`. The build writes its Content-Security-Policy into `index.html` from
the same values, so the page may connect to its own origin and to the origin of `VITE_API_URL`
only, and load Google Identity Services only when `VITE_GOOGLE_CLIENT_ID` is set. An empty
`VITE_API_URL` makes the app call the API on its own origin, as the production stack does. The web server answers `index.html` for any path that is not a file
(client-side routes), caches the hashed bundles for a year, and makes the browser revalidate
`index.html` and the unhashed images.

Stop containers (add `-v` to delete the database volume):

```bash
docker compose down
```

### End-to-end stack

The end-to-end tests run the production stack, `deploy/compose.yml`, with the changes of
`deploy/compose.e2e.yml` and the public test values of `deploy/e2e.env`. `npm run e2e:stack`
builds the images from the checkout, with the build arguments of the release workflow, and starts
the stack as its own Compose project, `beltwork-e2e`, beside the local stack:

- `postgres` keeps its files in memory (tmpfs) and publishes no port, so every new stack starts
  from an empty database;
- `migrate` and `bootstrap` run the migrations and the world bootstrap on it, as on every release;
- `api` runs with `NODE_ENV=development` and `TEST_CLOCK_ENABLED=true`, which serves
  `POST /v1/test/clock/advance`. The clock offset lives in the memory of the API process, so the
  API runs the domain event agent itself (`RUN_WORKER_IN_PROCESS=true`, polling every second)
  and the worker does not run: API and agent share one clock;
- `web` serves the web app built with an empty `VITE_API_URL`, as released;
- `proxy` (Caddy, with the production `Caddyfile`) serves the web app and routes `/v1/` to the API
  on [http://localhost:5174](http://localhost:5174), in plain HTTP since a test machine has no
  domain for a certificate.

`npm run e2e:stack:down` removes the containers of the project, and with them the database.
`npm run e2e:compose -- <command>` runs any other Compose command on it, such as `logs`. The API
refuses `TEST_CLOCK_ENABLED` with `NODE_ENV=production`, and the worker refuses to start with it.

## Asset scripts env

The root `.env.example` holds two groups of variables: the ones of the asset generation scripts in
`scripts/` (`ASSET_IMAGE_PROVIDER`, `COMFYUI_URL`, `COMFYUI_CHECKPOINT`, `OPENAI_API_KEY`), and
the optional Docker Compose values of the table above. Docker Compose reads a root `.env` file
itself. The asset scripts do not load it: they read their variables from the shell environment.
The asset commands are described in `gameconfig/README.md` ("Icon generation").
