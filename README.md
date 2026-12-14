# Beltwork

[![CI](https://github.com/florian-noirbent/beltwork/actions/workflows/ci.yml/badge.svg)](https://github.com/florian-noirbent/beltwork/actions/workflows/ci.yml)

Monorepo for the Beltwork web client and API.

## Stack

- Frontend: React, TypeScript, Vite, Tailwind
- Backend: Fastify, TypeScript
- Database: PostgreSQL
- ORM: Drizzle
- Tests: Vitest
- Containers: Docker, Docker Compose

## Project structure

- `apps/web`: React app
- `apps/api`: Fastify API
- `packages/game-config`: schemas, typed catalog and loader for the game config
- `packages/contracts`: Zod schemas and types for every API request, response and error
  (listed per route in `docs/route.md`)
- `gameconfig`: game data/configuration files (described in `gameconfig/README.md`)

## Prerequisites

- Node.js 22 (pinned in `.nvmrc`, same major as the Dockerfiles; run `nvm use`)
- npm 10+
- Docker Desktop (optional, for containerized Postgres/API)

## Install

```bash
npm install
```

## Run locally

App env files:

- API: copy `apps/api/.env.example` to `apps/api/.env`
- Web: copy `apps/web/.env.example` to `apps/web/.env`

Start API:

```bash
npm run dev:api
```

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

Lint and typecheck (separate commands; lint covers scripts, web and API):

```bash
npm run lint
npm run typecheck
```

`npm run lint` fails until the web lint work (roadmap items P0-02a and P0-02b) lands, because
`apps/web` still has lint errors. `npm run lint --workspace @beltwork/api` covers the API alone.

Validate the game config (also checked by the API at boot, which refuses to start on an
invalid config):

```bash
npm run config:validate
```

Run all checks:

```bash
npm run check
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

## Continuous integration

`.github/workflows/ci.yml` runs on every push to `master` and on every pull request. A newer push
to a pull request cancels its run in progress; runs on `master` always finish. Each job installs
dependencies through the shared `.github/actions/setup` action. Dependabot
(`.github/dependabot.yml`) proposes action and npm updates weekly.

Gates CI enforces so far:

| Job       | Command                                                                        |
| --------- | ------------------------------------------------------------------------------ |
| Format    | `npm run format:check`                                                         |
| Typecheck | `npm run typecheck`                                                            |
| Build     | `npm run build`                                                                |
| API tests | `npm test --workspace @beltwork/api` against PostgreSQL 17, migrations applied |

Gates not enforced yet, because they are still red on `master`. Each one gets its CI job in the
roadmap item that makes it green (see `docs/roadmap.md`, Phase 0):

| Gate      | Command                                  | Turned on by |
| --------- | ---------------------------------------- | ------------ |
| Web tests | `npm test --workspace @beltwork/web`     | P0-01        |
| Web lint  | `npm run lint --workspace @beltwork/web` | P0-02b       |
| API lint  | `npm run lint`, once it covers the API   | P0-04        |

`npm run check` runs lint and the web tests too, so it fails until those items land.

### Run the CI checks locally

Use Node 22 (`nvm use`), then:

```bash
npm ci
npm run format:check
npm run typecheck
npm run build
```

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
DATABASE_URL=postgresql://postgres:postgres@localhost:5433/beltwork_test npm run db:migrate
```

`db:migrate` (drizzle-kit) always targets `DATABASE_URL`, which is why the command above
overrides it. Run it again after pulling new migrations. In CI the PostgreSQL service listens on
`5432` and the workflow sets both URLs explicitly.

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

## Observability routes

- `GET /live`: process liveness probe, returns `200` with `{ "status": "ok" }`
- `GET /ready`: readiness probe, checks PostgreSQL connectivity (`select 1`)
  - returns `200` with `{ "status": "ready" }` when DB is reachable
  - returns `503` with `{ "status": "not_ready" }` when DB is not reachable

## Docker

Build and run API + Postgres:

```bash
docker compose up --build api postgres
```

The API image contains `gameconfig/` (at `/app/gameconfig`, set by `GAME_CONFIG_DIR`) and
validates it at start.

Stop containers:

```bash
docker compose down
```

## Asset scripts env

Root `/.env.example` now contains only root tooling variables used by asset generation scripts in `scripts/`.
