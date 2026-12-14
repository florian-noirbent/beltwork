# ADR-0002: Package boundaries, and no `packages/db`

- **Status:** Accepted
- **Date:** 2026-12-13
- **Roadmap decision:** none (engineering choice, layering in section 3.1 of the
  [roadmap](../roadmap.md))
- **Supersedes:** none
- **Superseded by:** none

## Context

The repository is an npm workspace. The root `package.json` lists only `apps/*`, so there are two
workspaces today:

- `apps/api` (`@beltwork/api`): the Fastify API, the Drizzle schema (`src/db/schema.ts`), the
  migrations (`apps/api/drizzle/`, configured by `apps/api/drizzle.config.ts`), the deferred event
  agent and the asteroid generation script (`src/scripts/generateAsteroids.ts`).
- `apps/web` (`@beltwork/web`): the React client.

`AGENT.md` ("Initial Module Boundaries") also lists `packages/domain` for shared types and pure
simulation functions, and `packages/db` for schema and migrations. Neither exists.

Without shared packages, the same knowledge is written several times:

- Game config in `gameconfig/*.json` is parsed by six separate, partial Zod schemas, each with its
  own relative path: `services/mining-config.service.ts`, `services/catalog-config.service.ts`,
  `services/map.service.ts`, `map/config.ts`, `station/newStationConfig.ts` and
  `scripts/generateAsteroids.ts`, all under `apps/api/src`. Two of them
  (`mining-config.service.ts`, `catalog-config.service.ts`) keep their own cache; the other four
  re-read the file on every call.
- HTTP response types are written by hand in the API (`apps/api/src/types/api.ts`) and again in
  the web client (`apps/web/src/features/station/api.ts`, `apps/web/src/types/app.ts`).
- Pure rules are mixed with SQL in service functions. `distanceUnits` is defined three times:
  in `station.service.ts`, `mining.service.ts` and `domain-events/game-domain-event-utils.ts`.

ADR-0001 also requires a pure `simulateStation` that runs without a database or a real clock, so
the rules need a home that cannot reach I/O.

Only the API talks to the database. The web client reaches data through HTTP, and nothing outside
`apps/api` imports the Drizzle schema.

## Decision

Three shared packages are added under `packages/`, and the root workspace list gains `packages/*`.
None of them exists yet. The roadmap item that creates each one is named below.

| Package                | Contents                                                                                                 | May import                        | Must not contain                           | Created by |
| ---------------------- | -------------------------------------------------------------------------------------------------------- | --------------------------------- | ------------------------------------------ | ---------- |
| `packages/game-config` | One complete Zod schema per `gameconfig/` file, a typed catalog, cross-file reference checks, one loader | `zod`                             | Game rules                                 | `P0-08`    |
| `packages/contracts`   | Zod schemas and inferred types for every HTTP request, response and the error envelope                   | `zod`                             | Logic                                      | `P0-09a`   |
| `packages/domain`      | Pure game rules and simulation: formulas, `simulateStation`, `nextChangeAt`, later the matching engine   | `packages/game-config` types only | I/O, `Date.now()`, randomness without seed | `P1-02`    |

The apps consume them as follows:

- `apps/api` imports all three. Inside the API, routes depend on application code and contracts,
  application code depends on the domain, contracts and port interfaces, and adapters implement
  the ports with Drizzle and `pg`. Only adapters contain SQL.
- `apps/web` imports `packages/contracts`, and may import `packages/domain` for read-only maths
  such as progress display. It never runs the authoritative simulation.

A lint rule (`no-restricted-imports` or dependency-cruiser) enforces these import directions.

There is no `packages/db`. The schema, the migrations and the Drizzle client stay in `apps/api`.

## Consequences

- Each rule, schema and response type has one definition. A config error is found once, at boot
  and in CI, instead of by whichever loader reads the file first.
- The domain package can be tested with fast unit and property tests, with no database and an
  injected clock. This is what makes the invariants of ADR-0001 checkable.
- The web client and the API cannot drift on response shapes, because both use the same schemas.
- Adding a workspace changes the root `package.json` and the lockfile, so the three package items
  are built one after another, not in parallel.
- `AGENT.md` still lists `packages/domain` and `packages/db` as modules of the project. Roadmap
  item `P0-06c` rewrites that module list to match the code and this record.
- If a second consumer of the database appears outside `apps/api` (for example a separate admin
  tool or service), this decision is revisited. A worker started from its own entry point inside
  `apps/api` (roadmap item `P1-08`) is not a second consumer: it shares the API's code and schema.

## Alternatives considered

**Create `packages/db` as `AGENT.md` suggests.** A database package is useful when several
deployable units share one schema. Here the API is the only consumer, so the package would add a
boundary, a build step and a version to keep in sync without protecting anything. Drizzle's
migration tooling is already configured in `apps/api`. Moving it later is a mechanical change if a
second consumer appears.

**Keep everything inside `apps/api` and share nothing.** This avoids workspace setup, but keeps the
duplication listed above, and leaves the web client with hand-written copies of every response
type. Pure rules would still sit next to SQL, where nothing stops them from reading the clock or
the database.

**One `packages/shared` for everything.** A single package is simpler to set up, but it cannot
express the rule that the domain must not import contracts or I/O, and the web client would pull
in config loading code it does not need. Three small packages make the import rules checkable by
lint.
