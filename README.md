# Beltwork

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

- Node.js 20+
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
