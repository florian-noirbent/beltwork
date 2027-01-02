# Beltwork

[![CI](https://github.com/florian-noirbent/beltwork/actions/workflows/ci.yml/badge.svg)](https://github.com/florian-noirbent/beltwork/actions/workflows/ci.yml)

Beltwork is an online, real-time trading and crafting management game set in the asteroid belt.
Like OGame, it is a persistent browser game: every action takes real time (a rig's round trip
takes a quarter of an hour, a freighter's trip to a hub most of an hour), the world keeps running while the player is away, and a session is
a short visit of 5 to 15 minutes. Like Offworld Trading Company, it is an economic game without
combat: players compete through shared markets, where every trade moves the price for everyone,
and through a shared weekly contract.

Each player runs one station. They send mining rigs to a shared asteroid belt, refine the ore into
components, assemble components into advanced goods, and then reinvest them in the station, sell
them at the trading hubs of Mars and the Moon, or deliver them to the weekly contract of the
Aldrin Cycler. The tone is cozy: nothing is ever destroyed, and no player can cause another a loss.

The code is a TypeScript monorepo (React, Fastify, PostgreSQL)
built through a [roadmap](docs/roadmap.md) of 98 items, each one a reviewed pull request, with a pure,
deterministic game engine, contracts shared by the client and the server, a double-entry ledger,
architecture decision records for every major choice, and documents kept true to the code.

## Screenshots

| A factory panel, with the reason it runs slow                              | The market of a hub, with stock-driven prices |
| -------------------------------------------------------------------------- | --------------------------------------------- |
| ![Station with the refinery panel](docs/images/station-refinery-panel.png) | ![Market page](docs/images/market.png)        |
| **The shared map, with a trading hub's panel**                             | **The weekly contract and the Aldrin Cycler** |
| ![Map with a hub panel](docs/images/map-hub-panel.png)                     | ![Contracts page](docs/images/contracts.png)  |

![The "While you were away" summary after three hours](docs/images/while-you-were-away.png)

These were taken from the local stack after a guest had played the first session. The game's art
(the station buildings, the asteroids, the icons and the backgrounds) is stored in Git LFS, and it
was missing from the LFS server when they were taken, so the canvas scenes and the icons show
without their images ([roadmap](docs/roadmap.md), section 16.4).

## A five-minute tour

The sidebar of the game lists the objectives of the first session, each with a hint that names the
buttons to press. A first session goes like this:

1. **Start.** On the landing page, **Start now** creates a guest account and a station in one click.
   The station starts with a fusion reactor, storage, a scanner and mining docks, a starting kit of
   resources and no credits. A guest can later add an email and password or a Google account
   and keep everything.
2. **Mine.** On the **Map**, select an asteroid inside the scanner's range, press **Scan** to see
   its composition and the units left, then **Deploy mining rig**. The asteroid panel previews the
   haul and the round trip, about 10 to 16 minutes. The haul is reserved on the asteroid at launch,
   so the belt is shared fairly, and it is split into water, metals, conductors and carbon by the
   asteroid's composition.
3. **Build while the rig flies.** On the **Station**, select an empty slot and build **Life
   Support** and then **Radiators**. Each building costs resources and takes a few minutes, one at
   a time. The panels of the reactor, the radiators, life support and storage show the station's
   power, heat, water and storage.
4. **Refine.** Once the rig is home, build the **Refinery**, pick a blueprint such as Metal Plating,
   and start it for a batch of cycles or continuously. A factory without enough power or cooling
   runs slower and says why; nothing ever breaks.
5. **Upgrade.** Raise a building to level 2. Higher levels mine more, refine faster, store more,
   and later cost the advanced goods of the assembler.
6. **Trade.** Build a **Trade Dock**, open the **Market**, choose a hub, press the **Sell**
   price of a surplus, fill in the quantity and press **Send freighter**. The price is fixed when the freighter leaves,
   and the credits reach the wallet in the header when it reaches the hub, about twenty minutes
   later.
7. **Come back later.** Production, mining and freighters go on while the player is away. The next
   visit opens with a "While you were away" summary, and the **Journal** keeps the whole history.

Beyond the first session, the assembler turns components into rig kits and station parts, which the
higher building levels need. A Trade Dock at level 5 opens the weekly contract, of Mars and the
Moon in turn: every player delivers to the same contract by meeting the Aldrin Cycler on its path across
the map. Deliveries give reputation with Mars or the Moon, which counts with the net worth on the
leaderboard of all players, and a world chat lets them talk.

## Architecture

```mermaid
flowchart LR
    subgraph Browser
        Web["Web client<br/>React, canvas scenes"]
    end
    subgraph Server["Production stack (deploy/compose.yml)"]
        Proxy["Caddy<br/>TLS, routing"]
        Static["nginx<br/>static web app"]
        API["API<br/>Fastify"]
        Worker["Worker<br/>domain event agent"]
        Bots["Bots (optional)<br/>bot players"]
        DB[("PostgreSQL")]
    end
    subgraph Packages["Shared packages"]
        Contracts["@beltwork/contracts<br/>Zod schemas of every route"]
        Domain["@beltwork/domain<br/>pure game rules"]
        GameConfig["@beltwork/game-config<br/>schemas and loader"]
    end
    Config[["gameconfig/*.json"]]

    Web -- "HTTPS" --> Proxy
    Proxy -- "/" --> Static
    Proxy -- "/v1/*" --> API
    API -- "Server-Sent Events" --> Web
    API -- "settle on request" --> DB
    Worker -- "due events" --> DB
    Bots -- "API requests in process" --> DB
    DB -. "LISTEN/NOTIFY" .-> API
    Web --> Contracts
    Web --> Domain
    API --> Contracts
    API --> Domain
    API --> GameConfig
    Worker --> Domain
    Domain --> GameConfig
    GameConfig --> Config
```

- **No game tick.** The server does work only on a request or when a scheduled event falls due.
  Every read or command first settles the station: a pure function of `@beltwork/domain` replays
  what happened since its last update (mining, construction, factory cycles, water, trips), in one
  locked transaction, and the station keeps one wake event for its next change
  ([ADR-0001](docs/adr/0001-tick-less-event-simulation.md),
  [ADR-0003](docs/adr/0003-station-settlement.md)).
- **Pure rules.** `@beltwork/domain` has no I/O, clock or random source of its own, so the same
  rules run in the API, in the browser's previews, in scripted scenarios and in an economy harness
  that plays bot players for simulated weeks.
- **One contract per route.** `@beltwork/contracts` holds the Zod schema of every request,
  response and error. The API validates with it and a test checks every real response against it;
  the web client types its calls with it.
- **Content is data.** Every game number lives in `gameconfig/*.json`, validated at boot.
- **Money is a ledger.** Credits move only through a double-entry ledger
  ([ADR-0008](docs/adr/0008-currency-and-ledger.md)), so the money supply and every faucet and sink
  can be measured.

[`docs/architecture.md`](docs/architecture.md) describes the API and
[`docs/web_architecture.md`](docs/web_architecture.md) the web client.

## Why it is built this way

Each major decision has an architecture decision record with its context and the alternatives it
rejected. The full index, with the design decision each one closes, is
[`docs/adr/README.md`](docs/adr/README.md).

| Question                                               | Decision                                                                                                   |
| ------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------- |
| How does the world advance without a server loop?      | [ADR-0001](docs/adr/0001-tick-less-event-simulation.md): tick-less simulation with catch-up                |
| How do concurrent commands and events stay consistent? | [ADR-0003](docs/adr/0003-station-settlement.md): settle on request under one station lock and a lock order |
| Why whole numbers everywhere?                          | [ADR-0004](docs/adr/0004-quantities-and-data-policy.md): integer quantities                                |
| How do power, heat, water and storage interact?        | [ADR-0007](docs/adr/0007-station-constraints.md)                                                           |
| Where do credits come from and go?                     | [ADR-0008](docs/adr/0008-currency-and-ledger.md): double-entry ledger                                      |
| Why NPC hubs and not an order book?                    | [ADR-0009](docs/adr/0009-hub-markets.md): stock-driven prices, priced at commit                            |
| Why is a mining haul fixed at launch?                  | [ADR-0010](docs/adr/0010-mining-reservation.md)                                                            |
| What takes goods out of the game?                      | [ADR-0011](docs/adr/0011-delivery-contracts.md): weekly contracts and the Aldrin Cycler                    |
| Why Server-Sent Events and not WebSockets?             | [ADR-0014](docs/adr/0014-live-updates-over-server-sent-events.md)                                          |

## Quick start

You need Node.js 26 and Docker. The game's art is stored in Git LFS, and its objects are missing
from the LFS server today ([roadmap](docs/roadmap.md), section 16.4). The game runs without them:
the canvas scenes and the icons show without their images, as in the screenshots above. Until the
objects are uploaded, a clone on a machine where Git LFS is installed fails at checkout ("smudge
filter lfs failed"), so clone without downloading them:

```bash
GIT_LFS_SKIP_SMUDGE=1 git clone https://github.com/florian-noirbent/beltwork.git
cd beltwork
```

In PowerShell, run `$env:GIT_LFS_SKIP_SMUDGE = '1'` first. A machine without Git LFS clones with a
plain `git clone`. Once the objects are on the server, `git lfs install` and `git lfs pull` fetch
the art.

The whole stack in containers, from an empty database:

```bash
docker compose up --build
```

Then open [http://localhost:5173](http://localhost:5173) and press **Start now**.

A database volume made by PostgreSQL 17 does not start with PostgreSQL 19. Delete it with
`docker compose down -v`, which erases the local game, and start again.

For development, with the API and the web app reloading on change:

```bash
npm ci
docker compose up -d postgres
cp apps/api/.env.example apps/api/.env
cp apps/web/.env.example apps/web/.env
npm run db:migrate
npm run world:bootstrap
npm run dev:api   # in one terminal
npm run dev:web   # in another; then open http://localhost:5173
```

[`CONTRIBUTING.md`](CONTRIBUTING.md) explains the checks, the tests and the conventions of a pull
request. The rest of this file is the reference for every command.

## Documentation

- [`AGENT.md`](AGENT.md): the entry point for contributors, with what is built today and the rules
  of the code.
- [`CONTRIBUTING.md`](CONTRIBUTING.md): setup, checks, tests, commits, pull requests and
  migrations.
- [`docs/beltwork_game_design_document.md`](docs/beltwork_game_design_document.md): the game design,
  marked with what the MVP implements.
- [`docs/roadmap.md`](docs/roadmap.md): how the MVP was planned and built, the design decisions,
  and the questions that remain open for the owner.
- [`docs/architecture.md`](docs/architecture.md), [`docs/web_architecture.md`](docs/web_architecture.md),
  [`docs/route.md`](docs/route.md), [`docs/database.md`](docs/database.md): how the API and the web
  client are built, every route, every table.
- [`docs/adr/README.md`](docs/adr/README.md): architecture decision records.
- [`docs/deployment.md`](docs/deployment.md): the production stack, releases and rollback.
- [`docs/backups.md`](docs/backups.md): the daily backup, its scripts, and how to test and restore one.
- [`docs/security.md`](docs/security.md): threats, controls and the risks left open.
- [`docs/style-guide.md`](docs/style-guide.md): lint and formatting rules.
- [`gameconfig/README.md`](gameconfig/README.md): the game config files, and the balancing passes.

## Stack

- Frontend: React, TypeScript, Vite, Tailwind
- Backend: Fastify, TypeScript
- Database: PostgreSQL
- ORM: Drizzle
- Tests: Vitest
- Containers: Docker, Docker Compose

## Project structure

- `apps/web`: React app
- `apps/mobile`: the Android and iOS apps, the web client in Capacitor ([README](apps/mobile/README.md))
- `apps/api`: Fastify API, the worker process that runs deferred game events, and the bots process
- `packages/bots`: how a bot player behaves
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
characters, or without `WEB_APP_URL`, the only origin it then allows besides the phone apps.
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

Bot players keep a world with few players alive ([ADR-0015](docs/adr/0015-bot-players.md)). They are
a third process, which nothing else needs:

```bash
npm run dev:bots
```

It creates bots over the next hours until 50 players are active a day (`gameconfig/bots.json`), in the
database of `apps/api/.env`. Set `BOTS_LLM_MODEL=openai:gpt@6-luna` and a Runware key there to let the language model choose
their strategies and chat, and `BOTS_CONSOLE_PORT` with `BOTS_CONSOLE_TOKEN` for the console that
shows what each bot does and why.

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

Simulate the economy: the bot players of the live game play the domain rules on the game config for 26 weeks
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

The test that asks the real Jev about chat messages is skipped unless `RUN_LIVE_TESTS=1` and
`CHAT_MODERATION_API_KEY` are set. CI does not run it.

API tests that need PostgreSQL are skipped unless `RUN_DB_TESTS=1` is set. See
[Test database](#test-database) to run them.

### Test coverage

```bash
NODE_ENV=test RUN_DB_TESTS=1 npm run coverage
```

It runs the tests of every workspace once, prints the totals and writes a report per file to
`coverage/index.html`. It needs the [test database](#test-database): without `RUN_DB_TESTS=1` the
API tests that use PostgreSQL are skipped and the numbers are far too low. A package's code counts
as covered when any workspace's tests run it. The entry points of the API (`index.ts`, `worker.ts`,
`bots.ts`) show 0%, because their tests start them in a process of their own, which is not measured.

For one workspace, add `-- --project @beltwork/web`. No minimum is enforced.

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
| Texts                 | `npm run i18n:check`                                                                              |
| Game config           | `npm run config:validate`                                                                         |
| Build                 | `npm run build`                                                                                   |
| Web and package tests | `npm test` in `@beltwork/web`, `@beltwork/contracts`, `@beltwork/game-config`, `@beltwork/domain` |
| API tests             | `npm test --workspace @beltwork/api` against PostgreSQL 19, migrations applied                    |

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
publishes nothing. `.github/workflows/deploy.yml` deploys a published release on the server of the
public game, by hand, or after each release once the repository variable `DEPLOY_ON_RELEASE` is
`true`. [`docs/deployment.md`](docs/deployment.md) describes both.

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
```

`beltwork_test` itself stays empty. The tests run on four workers, and every run creates and migrates
one database for each: `beltwork_test_w1` to `beltwork_test_w4`. They replace those of the run before,
so two runs at the same time need a different `DATABASE_URL_TEST`. In CI the PostgreSQL service listens on `5432` and the workflow sets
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
its delivery contract and schedule the event that opens each next week, schedule the hourly
event that deletes old idempotency keys, schedule the hourly event that deletes abandoned
guests, schedule the hourly event that deletes old chat messages, and count the stored net worth of every station again at the config's values, for the
net worth leaderboard). Players cannot be created before it has run. Idempotent: it only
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

The bots process serves its metrics on its console, when `BOTS_CONSOLE_PORT` is set.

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

| Variable                                                                                                                              | Used by                         | Default                 | Purpose                                                                                                                                                                            |
| ------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------- | ----------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `SESSION_COOKIE_SECRET`                                                                                                               | API, worker, migrate, bootstrap | public local-only value | Signs session cookies. The stack runs with `NODE_ENV=production`, so this must be at least 32 characters. Set it before exposing the stack.                                        |
| `WEB_APP_URL`                                                                                                                         | API, worker, migrate, bootstrap | `http://localhost:5173` | The only origin CORS allows besides the phone apps. Set it to where the web app is opened.                                                                                         |
| `METRICS_TOKEN`                                                                                                                       | API, worker, migrate, bootstrap | public local-only value | Bearer token of `GET /metrics` on the API and the workers. At least 32 characters. Set it before exposing the stack.                                                               |
| `CHAT_MODERATION_ENABLED`                                                                                                             | API, worker, migrate, bootstrap | `true`                  | Whether Jev checks the messages players post to the world chat.                                                                                                                    |
| `CHAT_MODERATION_API_KEY`                                                                                                             | API, worker, migrate, bootstrap | empty                   | API key of Runware, which serves Jev. While the check is on, no chat message can be posted without it.                                                                             |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASSWORD`, `MAIL_FROM`, `CONTACT_EMAIL`                                                  | API                             | empty, port 587         | The mail server of the contact form and the password reset, which must accept TLS. Set the host and the two addresses, or none. Without them those answer `503 email_unavailable`. |
| `LEGAL_NAME`, `LEGAL_ADDRESS`, `LEGAL_PHONE`, `LEGAL_EMAIL`, `LEGAL_REGISTRATION`, `LEGAL_VAT_NUMBER`, `LEGAL_HOST`, `LEGAL_MEDIATOR` | API                             | empty                   | Who publishes the game, for the legal pages (`docs/deployment.md`, "Email and legal details").                                                                                     |
| `VITE_API_URL`                                                                                                                        | web image build                 | `http://localhost:3000` | Where the browser reaches the API. Compiled into the bundle.                                                                                                                       |
| `VITE_GOOGLE_CLIENT_ID`                                                                                                               | web image build                 | empty                   | Google sign-in client id. Compiled into the bundle.                                                                                                                                |
| `VITE_APPLE_CLIENT_ID`                                                                                                                | web image build                 | empty                   | Services ID of Sign in with Apple. Compiled into the bundle.                                                                                                                       |
| `VITE_STRIPE_PUBLISHABLE_KEY`                                                                                                         | web image build                 | empty                   | Publishable key of Stripe, of the same mode as the API's secret key. Compiled into the bundle. Without it the store opens no payment form.                                         |

`worker`, `migrate` and `bootstrap` sign no cookie and answer no browser: they receive
`SESSION_COOKIE_SECRET` and `WEB_APP_URL` only because they validate the same environment as the
API. `migrate` and `bootstrap` receive `METRICS_TOKEN` for the same reason.

`VITE_*` values are build arguments, not run-time variables: after changing one, rebuild with
`docker compose build web`. The build writes its Content-Security-Policy into the pages from
the same values, so the page may connect to its own origin and to the origin of `VITE_API_URL`
only, and load Google Identity Services only when `VITE_GOOGLE_CLIENT_ID` is set, Apple's script only
when `VITE_APPLE_CLIENT_ID` is, and Stripe only
when `VITE_STRIPE_PUBLISHABLE_KEY` is. An empty
`VITE_API_URL` makes the app call the API on its own origin, as the production stack does. The web server answers `app.html` for any path that is not a file
(client-side routes), caches the hashed bundles for a year, and makes the browser revalidate
the pages and the unhashed images.

Bot players are left out unless you ask for them. Their console is then on
[http://localhost:9465](http://localhost:9465), with any user name and the password
`compose-local-only-bots-console` unless `BOTS_CONSOLE_TOKEN` is set. The `BOTS_LLM_*` variables of the
root `.env` configure their model.

```bash
docker compose --profile bots up --build
```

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
`scripts/` (`ASSET_IMAGE_PROVIDER`, `COMFYUI_URL`, `COMFYUI_CHECKPOINT`, `OPENAI_API_KEY`, and the
optional `COMFYUI_*` overrides), and
the optional Docker Compose values of the table above. Docker Compose reads a root `.env` file
itself. The asset scripts do not load it: they read their variables from the shell environment.
The asset commands are described in `gameconfig/README.md` ("Icon generation").
