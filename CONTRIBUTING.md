# Contributing to Beltwork

This file says how to set up the project, which checks a change must pass, and how commits, pull
requests and migrations are made. [`AGENT.md`](AGENT.md) gives the rules of the code itself, and
section 3 of the [roadmap](docs/roadmap.md) the engineering standards every pull request follows.
The root [`README.md`](README.md) is the reference for every command.

## Setup

1. Install Node.js 26 (pinned in `.nvmrc`: run `nvm use`), Docker, and Git LFS, which stores the
   game's images. Their objects are missing from the LFS server today
   ([roadmap](docs/roadmap.md), section 16.4), and a clone with Git LFS installed fails at
   checkout until they are uploaded, so clone with `GIT_LFS_SKIP_SMUDGE=1 git clone <url>`
   (`README.md`, "Quick start"). The game runs without the images. Once they are on the server,
   `git lfs install` and `git lfs pull` check them out instead of their LFS pointers.
2. Install the dependencies from the lockfile:

   ```bash
   npm ci
   ```

   `npm ci` also installs the Husky pre-commit hook, which formats the staged files with Prettier.

3. Start PostgreSQL and copy the environment files:

   ```bash
   docker compose up -d postgres
   cp apps/api/.env.example apps/api/.env
   cp apps/web/.env.example apps/web/.env
   ```

   The Compose database listens on port `5433`, which the example files already use.

4. Create the schema and the world (the asteroid belt, the treasury, the hubs and the contract
   week):

   ```bash
   npm run db:migrate
   npm run world:bootstrap
   ```

5. Run the API and the web app, each in its own terminal, and open
   [http://localhost:5173](http://localhost:5173):

   ```bash
   npm run dev:api
   npm run dev:web
   ```

   In development the API also runs the domain event agent, so these two commands are the whole
   game. `README.md` ("Run locally") shows how to run the agent in its own worker process instead.

## Checks

Every pull request passes the same gates as CI. Run them all before you push:

```bash
npm run check
```

It runs, in order, `format:check` (Prettier), `lint` (ESLint with `--max-warnings=0`), `typecheck`,
`config:validate` (the game config against its schemas and reference rules), `i18n:check` (every
text has its translations), the tests of every
workspace, and `build`. Each also runs alone, for example `npm run lint`. `npm run format` fixes
the formatting. The lint rules are in [`docs/style-guide.md`](docs/style-guide.md).

Two more gates run in CI and not in `npm run check`:

- `npm run audit:deps`, the dependency audit, which needs the npm registry.
- The end-to-end golden path, which needs Docker and a Chromium. `README.md` ("End-to-end tests")
  shows how to run it.

A change to the game config should also be measured with the economy harness,
`npm run economy:simulate` (`packages/domain/test/harness/README.md`), and the balance targets in
`gameconfig/README.md`.

## Database tests

`npm test` skips the API tests that need PostgreSQL unless `RUN_DB_TESTS=1` is set, and CI runs
them on every pull request, so run them before you push any change to the API. They truncate every
table before each test, so they need a database of their own, never the one you play on:

```bash
docker compose exec postgres createdb -U postgres beltwork_test   # once
NODE_ENV=test RUN_DB_TESTS=1 npm test --workspace @beltwork/api
```

With `NODE_ENV=test` the API connects to `DATABASE_URL_TEST` and refuses to start when it equals
`DATABASE_URL`. Every test file truncates its database, so each of the four workers of
`apps/api/vitest.config.ts` has its own. The run creates and migrates them next to the test database
(`beltwork_test_w1` to `beltwork_test_w4`), and replaces those of the run before. To run one file, call Vitest from
`apps/api`, for example
`NODE_ENV=test RUN_DB_TESTS=1 npx vitest run src/routes/trade.routes.test.ts`. When several people or agents work on one machine, give each a pair of databases of
their own (`DATABASE_URL` and `DATABASE_URL_TEST`) so that their tests never share one.

## What a change contains

The roadmap's sections 3.2 to 3.5 set what a pull request must contain. In short:

- **Tests for every behaviour** it adds or changes, the economy maths and the time-based rules
  first. No skipped test, and no test weakened to get green.
- **No game number in code.** A content value belongs in `gameconfig/`, with a schema entry and a
  line in `gameconfig/README.md`.
- **Documents updated in the same pull request.** A changed route updates `docs/route.md`, a
  changed schema `docs/database.md`, a changed rule the GDD or `gameconfig/README.md`, a changed
  structure `docs/architecture.md` or `docs/web_architecture.md`, and `AGENT.md` stays the short,
  true entry point. Documents are written in plain, full sentences.
- **An ADR for a significant decision**, as [`docs/adr/README.md`](docs/adr/README.md) describes,
  with a row in its index.
- **No `any` and no `console.*`** in application code. API code reads the time only from
  `services.clock.now()`.
- **Texts.** A text that a player reads goes through the translations, in every language:
  [`docs/translations.md`](docs/translations.md).

## Commits

- Make small, logical commits. A refactor and a behaviour change go in separate commits, and in
  separate pull requests when they are large.
- Write the subject in the imperative, saying what the commit does ("Check the origin and
  rate-limit the opening of a stream"), in about 72 characters at most. A Conventional Commits
  prefix (`feat(web):`, `ci:`, `docs:`) is accepted but not required.
- Use the body to say why, when the subject cannot.
- Commit through the pre-commit hook: it formats the staged files. Do not bypass it.
- Never commit `.env` files or other secrets.

## Pull requests

The rules of the roadmap's section 3.7:

- One item, one pull request, one concern. Branches are named after the change, for example
  `feat/deployment` or `feat/sse-updates`.
- The description says what changed and why, which acceptance criteria it meets, and how it was
  tested. A pull request with a migration also says how existing data is carried over.
- New commands that a player can retry take an idempotency key, through the mechanism of `P1-10`
  (`docs/route.md`, section 1.10).
- Every CI job passes before a merge. Pull requests are merged with a merge commit, not squashed,
  so that the commits stay as they were reviewed.
- Before merging a branch that is behind `master`, merge `master` into it, run `npm ci`,
  `npm run check` and the database tests again, and push.

## Migrations

The API owns the schema (`apps/api/src/db/schema.ts`) and the migrations (`apps/api/drizzle/`).
Since the first public deployment (`P8-07`), every migration preserves player data
([roadmap](docs/roadmap.md), section 3.8, and [`docs/deployment.md`](docs/deployment.md),
"Migrations preserve player data"):

- **Generate, do not hand-write the journal.** Change `schema.ts`, then run
  `npm run db:generate --workspace @beltwork/api -- --name <what_it_does>`. Commit the generated SQL and the snapshot under
  `apps/api/drizzle/` together. A migration may add hand-written SQL (a backfill, for example)
  to the generated file; a second `db:generate` must then report no changes.
- **No wipe.** No migration deletes, truncates or resets player rows, and no change may need
  `npm run db:reset`, which is for development databases only.
- **Convert and test.** A migration that changes the shape of existing rows converts them, and
  `apps/api/src/db/migrations.test.ts` tests the conversion on rows seeded in the schema before it.
- **Backfill.** A new concept that existing players need (a row per player, a starting value) is
  backfilled for them, by the migration or by the idempotent world bootstrap
  (`npm run world:bootstrap`). World setup never goes in a migration or a route.
- **Keep the previous release working.** During a rollout and after a rollback the previous
  release runs on the migrated schema. So add first (a new table, a nullable column or one with a
  default) and start writing it, and drop or rename what the old code reads only in a later
  release.
- **One migration at a time.** Two pull requests that both add a migration are never open
  together. If it happens anyway, the one that merges second renumbers its migration: take
  `apps/api/drizzle` from `master`, generate again, put back any hand-written SQL, and update
  every reference to the old number.
- **Document it.** Add the migration's line and every changed table, column and index to
  [`docs/database.md`](docs/database.md).
