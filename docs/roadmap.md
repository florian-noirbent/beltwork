# Beltwork Roadmap: Proof of Concept to MVP

This document plans the work that takes Beltwork from its current proof of concept to a playable
MVP. It is grounded in the code as it exists today, not only in the other documents.

How to read it:

- Sections 1 and 2 say where the project is and what "MVP" means.
- Section 3 lists engineering standards that apply to every pull request.
- Section 4 lists open design decisions. Each has a recommended default, and the phases below
  assume those defaults. Changing one changes the items that reference it.
- Sections 5 to 14 are the phases. Each item is sized to be one pull request.
- Section 15 lists what is deliberately left out of the MVP.

Item ids have the form `P<phase>-<number>` (for example `P3-02`). Ids are stable. An item that
was split keeps its number and gains a letter (`P0-06a`, `P0-06b`), and a new item takes the next
free number in its phase. The number therefore does not give the build order. The lane table of
each phase and the "Depends on" line of each item do.

Each item names a **lane**. Within one phase, items in different lanes can be built in parallel on
separate branches, as long as the dependencies listed on the item are already merged.

## 1. Current State Assessment

### 1.1 What Exists and Works

| Area             | State                                                                                                                                                                                                                                                                      | Where                                                                                                               |
| ---------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------- |
| Auth and session | Guest start, email/password, Google sign-in and linking, signed cookie sessions stored in Postgres.                                                                                                                                                                        | `apps/api/src/routes/auth.routes.ts`, `services/auth.service.ts`, `services/session.service.ts`                     |
| Station          | One station per player, 10 slots, one building per type. Build is free and instant. Upgrade is free and takes a fixed 60 seconds, finalised by a domain event.                                                                                                             | `apps/api/src/services/station.service.ts`                                                                          |
| Mining           | Persistent three-phase operation (outbound, mining, returning) with recall, shared asteroid depletion, one miner per asteroid, cargo split by composition and credited to inventory.                                                                                       | `services/mining.service.ts`, `services/domain-events/handlers/*`                                                   |
| Deferred events  | `domain_events` table, handler registry, in-process agent that polls every 10 seconds. A per-station lease lock is taken only by the handlers that ask for it (rig returned, upgrade finalize). The rig-arrived and mining-completed handlers lock only the operation row. | `services/domain-events.service.ts`, `services/domain-events-agent.service.ts`, `services/domain-events/handlers/*` |
| Journal          | Player-facing history with filters and cursor pagination, plus shell banners.                                                                                                                                                                                              | `services/journal.service.ts`, `apps/web/src/pages/JournalPage.tsx`                                                 |
| Map              | Shared world, asteroid generation script, per-player scan snapshots.                                                                                                                                                                                                       | `services/map.service.ts`, `scripts/generateAsteroids.ts`, `map/placement.ts`                                       |
| Web client       | Canvas station and map scenes, panel registry per building type, context providers, due-time refresh timers.                                                                                                                                                               | `apps/web/src/pages/**`, `apps/web/src/hooks/useStationState.ts`                                                    |
| Balancing data   | Resources, buildings, blueprints, asteroid templates, map rules as JSON.                                                                                                                                                                                                   | `gameconfig/*.json`                                                                                                 |

Measured baseline: `npm ci` works. API tests pass against a local Postgres (15 test files). `npm run format:check` passes.

### 1.2 Gaps Against the Vision

| Gap                                                                                                                                                                                                                                                               | Evidence                                                                                                         |
| ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------- |
| No market, no currency, no NPC traders. `base_value_credits` is reference data only.                                                                                                                                                                              | `gameconfig/README.md`, no market tables in `apps/api/src/db/schema.ts`                                          |
| No production. Factory jobs live in an in-memory `Map`, are not tied to stations or inventory, and `gameconfig/blueprints.json` is never read by the API.                                                                                                         | `apps/api/src/factory-jobs/service.ts`, `routes/factory.routes.ts`, `server.ts` (`factoryJobs: new Map()`)       |
| Construction has no cost, no config-driven duration, no prerequisites and no level cap.                                                                                                                                                                           | `station.service.ts` (`temporaryBuildableBuildings`, `BUILDING_UPGRADE_DURATION_MS = 60_000`)                    |
| Energy, heat and storage capacity are defined in config but not simulated. Six of the eight building panels are placeholders.                                                                                                                                     | `gameconfig/buildings.json` (`power_rules`, `heat_rules`), `apps/web/src/pages/station/panels/RefineryPanel.tsx` |
| There is no catch-up on request. Construction and mining progress are applied only by the in-process agent. `processDueDomainEventsOnce` is called only from tests.                                                                                               | `services/domain-events.service.ts`, `index.ts`                                                                  |
| Handlers use the processing time, not the event due time. If the agent is late (deploy, crash, lock contention), the next phase starts late and the whole timeline drifts.                                                                                        | `handlers/station-mining-rig-arrived.handler.ts` (`miningPhaseStartedAt = input.now`)                            |
| The belt never refills. Asteroids spawn once and deplete.                                                                                                                                                                                                         | `gameconfig/map.json` (`spawn_once: true`), `scripts/generateAsteroids.ts`                                       |
| Advanced components (`rig_kits`, `station_parts`) have no use. The Trading Hub named in the GDD is not in the building config. "Station level" is referenced by config but does not exist.                                                                        | `gameconfig/resources.json`, `gameconfig/buildings.json` (`station_level_min`), GDD section 7.3                  |
| The starting kit cannot pay for the first building once costs are enforced (25 conductors owned, 30 needed for a fusion reactor).                                                                                                                                 | `gameconfig/new-station.json`, `gameconfig/buildings.json`                                                       |
| Mining outcomes depend on processing order. Asteroid occupancy and depletion are decided when the arrival and completion events are processed, so a late agent can change who mines what.                                                                         | `handlers/station-mining-rig-arrived.handler.ts`, `handlers/station-mining-completed.handler.ts`                 |
| Water upkeep in config cannot be sustained once it is simulated. The reactor burns 0.05 water per second (180 per hour) and life support 0.03 (108 per hour). The starting kit holds 100 water, and a full rig (600 units) on the common asteroid brings back 90. | `gameconfig/buildings.json` (`consumes_per_sec`), `gameconfig/new-station.json`, `gameconfig/asteroids.json`     |
| The world has no bootstrap. The belt exists only after someone runs `npm run asteroids:generate` by hand. Compose does not run it, and nothing seeds the system accounts a market needs.                                                                          | `package.json`, `docker-compose.yml`, `scripts/generateAsteroids.ts`                                             |
| The mining docks require `scanner_survey:1`, so a pre-built core must include the scanner.                                                                                                                                                                        | `gameconfig/buildings.json`                                                                                      |

### 1.3 Technical Debt

| Debt                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     | Where                                                                                                                                                     |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `npm run lint` fails with 44 errors and 2 warnings in `apps/web`: about 27 `no-explicit-any` (mostly tests), 10 `react-refresh/only-export-components`, 2 unused variables, the rest `react-hooks` set-state-in-effect errors.                                                                                                                                                                                                                                                                                           | `MapPage.tsx`, `StationHomePage.tsx`, `mapCanvas.ts`, `JournalNotificationsProvider.tsx`, panel test files                                                |
| One web test fails in the full run (`App.test.tsx`, "opens station draft after start now") but passes when the file runs alone (13 of 13). That points to state or timers leaking between test files, not a product bug.                                                                                                                                                                                                                                                                                                 | `apps/web/src/App.test.tsx`, `apps/web/src/test/setup.ts`                                                                                                 |
| No CI. `.github` is absent.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              | repository root                                                                                                                                           |
| The API has no ESLint at all. The root config ignores `apps/**`, and the root `lint` script only typechecks the API. Non-test API code has 59 uses of `any` or `console.*`, including `tx: any` and `request: any`.                                                                                                                                                                                                                                                                                                      | `eslint.config.mjs`, `package.json`, `routes/*.ts`, `services/domain-events/types.ts`                                                                     |
| API test files are excluded from typechecking.                                                                                                                                                                                                                                                                                                                                                                                                                                                                           | `apps/api/tsconfig.json` (`exclude: src/**/*.test.ts`)                                                                                                    |
| Game config is parsed by six separate partial Zod schemas, each with its own relative path; two keep their own cache and the other four re-read the file on every call.                                                                                                                                                                                                                                                                                                                                                  | `mining-config.service.ts`, `catalog-config.service.ts`, `map.service.ts`, `map/config.ts`, `station/newStationConfig.ts`, `scripts/generateAsteroids.ts` |
| HTTP response types are written by hand twice, once per app.                                                                                                                                                                                                                                                                                                                                                                                                                                                             | `apps/api/src/types/api.ts`, `apps/web/src/features/station/api.ts`, `apps/web/src/types/app.ts`                                                          |
| Pure rules, SQL and HTTP concerns are mixed in the same service functions. `distanceUnits` exists three times. Error-to-status mapping is repeated in every route as an `if` ladder.                                                                                                                                                                                                                                                                                                                                     | `station.service.ts`, `mining.service.ts`, `game-domain-event-utils.ts`, `routes/*.ts`                                                                    |
| Two locking mechanisms coexist: a lease row in `simulation_locks` for events and `SELECT ... FOR UPDATE` on `stations` for commands. They do not exclude each other.                                                                                                                                                                                                                                                                                                                                                     | `domain-events.service.ts`, `station.service.ts`, `mining.service.ts`                                                                                     |
| Events have no retry count, backoff or dead-letter state. An event whose handler throws is retried on every poll forever. Events without a station id are deleted as invalid, so market or world events are not possible.                                                                                                                                                                                                                                                                                                | `domain-events.service.ts`, `domain-events-agent.service.ts`                                                                                              |
| The factory routes take no authentication and accept `elapsed_seconds` from the client. This breaks the server-authoritative rule in `AGENT.md`. The web app does not call them.                                                                                                                                                                                                                                                                                                                                         | `routes/factory.routes.ts`                                                                                                                                |
| Unused columns and config. Columns: `mining_operations.rig_power`, `mining_operations.distance_multiplier`. Config: the `mining_rules` formulas and the `scanner_integration` block of `asteroids.json`, and the `level_scaling` stats `mining_rate_multiplier` (mining docks), `asteroid_list_size` and `rare_asteroid_chance` (scanner), `queue_slots` (assembler). The asteroid `yield_multiplier` is half used: the map returns it for scanned asteroids and the client shows it, but it is not applied to the haul. | `db/schema.ts`, `gameconfig/asteroids.json`, `gameconfig/buildings.json`, `services/map.service.ts`                                                       |
| Power and heat have two sources in config. Buildings carry `power_rules`, `heat_rules` and `level_scaling`, and each blueprint carries `base_power_kw` and `base_heat_hps`. The reactor states its output twice (`active_kw: -120` and `power_generation_kw`). Nothing says which one wins.                                                                                                                                                                                                                              | `gameconfig/buildings.json`, `gameconfig/blueprints.json`                                                                                                 |
| Production config accepts unsafe defaults: default `SESSION_COOKIE_SECRET`, CORS `origin: true` with credentials. `docker-compose.yml` passes `WEB_APP_URL`, which the env schema ignores. No rate limiting on auth.                                                                                                                                                                                                                                                                                                     | `apps/api/src/config.ts`, `server.ts`, `docker-compose.yml`                                                                                               |
| The API runtime image copies only `dist`. The code reads `gameconfig/*.json` at start, so the container likely fails to boot. Migrations are not run by Compose. The web image serves with `vite preview`.                                                                                                                                                                                                                                                                                                               | `apps/api/Dockerfile`, `apps/web/Dockerfile` (found by reading, not by running the image)                                                                 |
| `GET /v1/map` loads every station, every player and every live asteroid on each call.                                                                                                                                                                                                                                                                                                                                                                                                                                    | `services/map.service.ts`                                                                                                                                 |

### 1.4 Documentation Drift

| Document                   | Says                                                                                                  | Code does                                                                                                             |
| -------------------------- | ----------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------- |
| `AGENT.md`                 | Pure HTML/CSS UI, no canvas.                                                                          | Station and map are canvas scenes.                                                                                    |
| `AGENT.md`                 | Modules `packages/domain` and `packages/db` exist.                                                    | Only `apps/*` are workspaces.                                                                                         |
| `AGENT.md`                 | Offline progress through catch-up on request. No real-time notifications.                             | No request-time catch-up. A background agent applies events. Journal banners poll.                                    |
| `AGENT.md`                 | Player can set a factory blueprint and receive components.                                            | Not implemented beyond in-memory scaffolding.                                                                         |
| `docs/architecture.md`     | Upgrade is "temporary free/instant".                                                                  | Upgrade is free but takes 60 seconds and completes through `station.building.upgrade.finalize.v1`.                    |
| `docs/architecture.md`     | "Full event-driven worker loop" is future work. Mining routes are not listed.                         | The agent and four handlers exist. `POST /v1/mining/operations` and `PATCH /v1/mining/operations/:id` exist.          |
| `docs/route.md`            | No mining routes, no journal API route, no `/journal` page. Snapshot example has four fields.         | Those routes exist. The snapshot also returns `upgrade_finish_at`, `mining_rig_capacity`, `active_mining_operations`. |
| `docs/database.md`         | One open mining operation per asteroid where `completed_at IS NULL`.                                  | The unique index also requires `status = 'mining'`. `mining_operations` and `factory_jobs` columns are not listed.    |
| `docs/web_architecture.md` | `useStationState` action list has no mining actions.                                                  | The hook exposes start and recall mining and a live progress tick.                                                    |
| `gameconfig/README.md`     | Lists five config files. "World map generation implementation is intentionally deferred."             | There are eight files. `npm run asteroids:generate` generates the belt.                                               |
| `apps/web/README.md`       | Unmodified Vite template text.                                                                        | Not about Beltwork.                                                                                                   |
| `README.md`                | Node 20+. No mention of the test database.                                                            | Dockerfiles use Node 22. API tests need `beltwork_test` and migrations applied.                                       |
| GDD                        | Sections 6 and 8 are missing. Lists a Trading Hub and "crew mood". Buildings capped by station level. | None of the three exists in config or code.                                                                           |
| `.prettierignore`          | (no claim)                                                                                            | Ignores `AGENT.md`, `architecture.md`, the GDD and `gameconfig`, so those files are never format-checked.             |

## 2. MVP Definition

The MVP is the smallest version in which the full loop of the GDD (scan, mine, process, assemble,
then reinvest or sell) is real, persistent, shared between players, and pleasant for sessions of 5
to 15 minutes. It keeps the cozy pillars: no combat, no loss caused by other players, no failure
state that destroys progress.

### 2.1 Acceptance Criteria

A player at MVP can do all of the following. Each line is a testable statement.

**Start and identity**

1. Start as a guest in one click and get a station that already has a working core (reactor,
   storage, scanner, mining docks) and a starting kit that affords the next building.
2. Upgrade the guest to an email or Google account without losing progress.

**Construction**

3. See, for every buildable building and every upgrade, its resource cost, duration, prerequisites
   and what the next level gives.
4. Start a construction or upgrade only when the cost is affordable and prerequisites are met. The
   cost is debited at once, and the building completes after the configured duration.
5. Cancel a running construction or upgrade and get the full cost back.

**Mining**

6. Scan asteroids within scanner range, see composition and remaining units, and send a rig.
7. Receive mined resources split by the asteroid's composition and scaled by its yield and by the
   docks level. Asteroids are shared and deplete. The belt refills over time.

**Production**

8. Select a blueprint in the refinery or assembler (continuous, or a fixed number of batches), see
   inputs, outputs, cycle time and progress, and stop it.
9. See why a factory is not producing (missing inputs, storage full, low power, too hot).
10. Build the whole chain: raw resources, components, advanced components. Advanced components are
    needed for higher building levels and for extra mining rigs.

**Station constraints**

11. See power generation against demand, heat against dissipation, and storage used against
    capacity, on the station screen at all times.
12. Observe that a power or heat deficit slows factories instead of destroying anything, and fix
    it by building or upgrading the reactor or radiators. A station that ran out of water while
    its owner was away can still send a rig and recover.

**Market**

13. Hold a credit balance, and see every change to it in a ledger view.
14. Place limit buy and sell orders for any resource, with goods or credits held in escrow while
    the order is open, and cancel open orders to get the escrow back.
15. Trade against other players and against Mars and the Moon in one shared order book per
    resource, with strict price-time priority. NPC quotes are always present, so any resource can
    be bought or sold at some price. A guest, or a player without a Trading Hub, can take any
    order in the book at once but cannot leave an order resting in it.
16. See NPC prices move: selling a lot of one resource lowers its price, and the price recovers
    over time.
17. See last price, 24-hour change, order book depth and a price history chart per resource.
18. Pay a commission on sales that falls as the Trading Hub level rises.

**Persistence and pacing**

19. Close the browser, return hours later, and find construction, mining, production and order
    fills all applied as if the player had been online, with a "while you were away" summary.
20. Get the same result whether or not the background worker was running during the absence. This
    includes mining: what a rig brings back is fixed when it launches.

**Quality bar**

21. CI is green on every merge: format, lint, typecheck, unit, integration (real Postgres), and one
    end-to-end golden path.
22. Every document in `docs/` describes the code as merged.

### 2.2 Scope Limits Inside the MVP

- One station per player, one shared universe, one currency.
- One construction or upgrade at a time per station.
- One active blueprint per factory building.
- Market deliveries are instant. There is no freight.
- Updates reach the browser by polling and due-time refresh. Push is an optional last item.

## 3. Engineering Standards for Every PR

### 3.1 Layering

Target structure (introduced in Phases 0 and 1):

| Layer       | Location                   | May import                          | Must not contain                           |
| ----------- | -------------------------- | ----------------------------------- | ------------------------------------------ |
| Domain      | `packages/domain`          | `packages/game-config` types only   | I/O, `Date.now()`, randomness without seed |
| Game config | `packages/game-config`     | `zod`                               | Game rules                                 |
| Contracts   | `packages/contracts`       | `zod`                               | Logic                                      |
| Application | `apps/api/src/application` | Domain, contracts, port interfaces  | SQL, Fastify types                         |
| Adapters    | `apps/api/src/infra`       | Application ports, Drizzle, `pg`    | Game rules                                 |
| HTTP        | `apps/api/src/routes`      | Application, contracts              | SQL, game rules                            |
| Web         | `apps/web/src`             | Contracts, domain (read-only maths) | Authoritative simulation                   |

- A lint rule (`no-restricted-imports` or dependency-cruiser) enforces the import directions.
- `packages/db` named in `AGENT.md` is not created. Only the API talks to the database, so a
  separate package would add a boundary with one consumer. This is recorded in an ADR (`P0-07`).

### 3.2 Testing Strategy

| Level       | Tool                        | What it covers                                                                                   | Rule                                                                |
| ----------- | --------------------------- | ------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------- |
| Domain unit | Vitest, fast-check          | Formulas, simulation, matching engine. Property tests for invariants.                            | Written before the adapter or UI that uses it. No database.         |
| Integration | Vitest, real Postgres       | Repositories, use cases, routes through `app.inject`, concurrency.                               | Uses the injected clock. Never sleeps on real time.                 |
| Web         | Vitest, Testing Library     | Hooks, panels, pages against mocked contract responses.                                          | Fixtures are built from `packages/contracts` schemas.               |
| End to end  | Playwright (from Phase 8)   | One golden path against the Compose stack with a controllable test clock (mechanism in `P8-04`). | Kept small. One spec per MVP loop.                                  |
| Scenario    | Vitest in `packages/domain` | Scripted play sessions and the economy harness that guard balancing.                             | Config changes that break a scenario must update it in the same PR. |

Invariants that must hold in property tests once the related phase lands:

- Settling a station from `a` to `c` equals settling from `a` to `b` and then from `b` to `c`.
- Settling twice to the same instant changes nothing.
- Resources are conserved: inputs consumed equal cycles times recipe inputs.
- The ledger sums to zero across all accounts for every transaction.
- No station inventory, order escrow, escrow account or player balance is ever negative. The NPC
  source accounts (Mars, Moon) are exempt: they are where credits come from, so their balance may
  go below zero, and it measures the net credits issued to players.
- After matching, the order book is not crossed.

### 3.3 Error Handling

- Domain and application code throw typed errors with a stable `code`.
- One Fastify error handler maps `code` to HTTP status and to the envelope
  `{ "error": "<code>", "details": [...] }`. Routes do not contain status mapping.
- Unknown errors are logged with the request id and returned as `500 internal_error` with no detail.
- Deferred event handlers never swallow errors. Failures are retried with backoff and end in a
  dead-letter state that is visible in logs and metrics.

### 3.4 Configuration

- Environment variables are validated at boot by `apps/api/src/config.ts`. Production refuses
  default secrets and requires an explicit CORS origin.
- Game config is validated at boot and in CI by `packages/game-config`, including cross-file
  references (a blueprint may only name resources and buildings that exist).
- No game number lives in code. If a rule needs a number, it is added to `gameconfig/` with a
  schema entry and a line in `gameconfig/README.md`.

### 3.5 Documentation Must Match Code

- A PR that changes a route updates `docs/route.md`. A PR that changes the schema updates
  `docs/database.md`. A PR that changes a rule updates the GDD or `gameconfig/README.md`.
- A PR that changes structure updates `docs/architecture.md` or `docs/web_architecture.md`.
- `AGENT.md` stays the short entry point and links to the rest.
- Each item below lists the documents it must touch. A PR without them is not complete.

### 3.6 Architecture Decision Records

- Significant decisions are recorded in `docs/adr/NNNN-title.md` using the template added in
  `P0-07` (context, decision, consequences, alternatives).
- Every open decision in section 4 is closed by an ADR before the first item that depends on it.

### 3.7 Pull Request Rules

- One item, one PR, one concern. Refactors and behaviour changes are separate PRs.
- Migrations are additive within a phase where possible. Each migration PR includes the generated
  SQL and the snapshot under `apps/api/drizzle/`.
- Two PRs that both generate a migration are never open in parallel. The lane tables below respect
  this.
- New commands that players can retry take an idempotency key. Keys are stored by the mechanism
  added in `P1-10`.
- No `any`, no `console.*` in application code, no skipped tests.

### 3.8 Existing Data

- Until the first public deployment (`P8-07`), databases hold only development and test data.
  Under decision D16 they may be wiped when a change needs it. `npm run db:reset` (added in
  `P0-11`) drops the schema, runs all migrations and runs the world bootstrap.
- Every migration must still apply without error on top of the previous one, on a database that
  contains rows. It does not have to backfill new concepts: existing stations do not receive
  wallets, startup buildings or starting credits, and fractional amounts are truncated by the
  integer migration.
- A PR whose migration needs a wipe to give a playable result says so in its description and in
  `docs/database.md`.
- After `P8-07`, the default reverses: every migration preserves player data.

## 4. Design Decisions

These change the direction of the game or of the architecture. D1 is already decided, because the
code implements it, and is recorded in ADR-0001 (`P0-07`). On 2026-12-13 the owner accepted the
recommended defaults of the five rows that change the GDD (D5, D6, D15, D17, D18); each is recorded
in an ADR and the GDD is updated by the item named in "Decide before". The other rows only add rules
the GDD leaves open or are engineering choices; the roadmap proceeds with the recommended default
and records each in an ADR when its item lands.

The "GDD" column says whether the default changes the game design as written in
`docs/beltwork_game_design_document.md`: "changes" means it contradicts or replaces a statement
there, "adds" means it fixes a rule the GDD leaves open, "no" means it is an engineering choice.

| Id  | Decision                               | Options                                                                                                                                                                                                   | Recommended default                                                                                                                                                                                                                                                                                                                                                                                                                                           | GDD                                                                                                         | Decide before                            |
| --- | -------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------- | ---------------------------------------- |
| D1  | Simulation model                       | (a) Keep tick-less, event-driven catch-up. (b) Scheduled global tick.                                                                                                                                     | (a). Keep it and finish it: a pure `simulateStation(state, from, to)` runs on every request and on wake events, and handlers use the event due time. A global tick would cost more, scale worse and discard working code.                                                                                                                                                                                                                                     | no                                                                                                          | Decided. Recorded in ADR-0001 (`P0-07`). |
| D2  | Station locking                        | (a) Row lock on `stations` inside the transaction. (b) Lease rows in `simulation_locks`. (c) Postgres advisory locks.                                                                                     | (a). The lock is `SELECT ... FOR NO KEY UPDATE` on the station row, so an insert that references the station does not wait for it. One mechanism for commands and events. Drop `simulation_locks`.                                                                                                                                                                                                                                                            | no                                                                                                          | P1-05                                    |
| D3  | Quantity representation                | (a) Integers everywhere. (b) Keep `numeric(20,4)`.                                                                                                                                                        | (a). Stored amounts, mining cargo and blueprint amounts are whole units. Two things are fractional and each carries a remainder so that nothing is lost and settling stays split-invariant: continuous consumption (reactor water at 0.05 per second, life support at 0.03) keeps one remainder per station and resource, and refinery efficiency keeps one remainder per job.                                                                                | no                                                                                                          | P1-09                                    |
| D4  | Construction queue                     | (a) One job per station. (b) One per building. (c) Queue with slots.                                                                                                                                      | (a), as in OGame. It makes the build order a real choice. A second slot can come later as an upgrade.                                                                                                                                                                                                                                                                                                                                                         | adds                                                                                                        | Phase 2                                  |
| D5  | Station level                          | (a) Remove the concept. (b) Derive it from building levels. (c) Add a "station core" building.                                                                                                            | (a) for MVP. Caps come from `max_level`, `buildings_required` and the life support gate. Remove `station_level_min` from config and the sentence from the GDD.                                                                                                                                                                                                                                                                                                | changes (section 7.3 caps buildings by station level)                                                       | Phase 2                                  |
| D6  | Power and heat model                   | (a) Steady-state throttle: factories slow down by `min(1, supply / demand)`. (b) Heat accumulates over time and factories stop at a threshold.                                                            | (a). It is tick-less by nature, easy to explain in the UI and never punishes an absent player. Option (b) can be added later on the same kernel.                                                                                                                                                                                                                                                                                                              | changes (section 7.3 says factories stop when the station overheats)                                        | Phase 4                                  |
| D7  | Storage overflow                       | (a) Soft cap: deliveries always arrive, but factories and new launches pause above capacity. (b) Hard cap with loss. (c) Hard cap with waiting rigs.                                                      | (a). Nothing is ever lost, which keeps the no-loss pillar, and the rule is one comparison.                                                                                                                                                                                                                                                                                                                                                                    | adds                                                                                                        | Phase 4                                  |
| D8  | Currency model                         | (a) One soft currency, integer credits, double-entry ledger. (b) Barter only. (c) Soft plus premium currency.                                                                                             | (a). Credits enter and leave only through NPC trades and fees, so inflation can be measured from the ledger. No premium currency.                                                                                                                                                                                                                                                                                                                             | adds                                                                                                        | Phase 6                                  |
| D9  | Market mechanism                       | (a) Central limit order book. (b) Automated market maker with a price curve. (c) Order book where NPCs quote from a price curve.                                                                          | (c). One book per resource with strict price-time priority for everyone. Players get real price discovery and can undercut each other. NPC ladders give the guaranteed liquidity of an AMM. NPCs are ordinary order owners, so there is one code path. Limits on who may trade are limits on who may leave a resting order (D13, `P6-07`), never on which order an incoming order may match.                                                                  | adds                                                                                                        | Phase 6                                  |
| D10 | Market geography                       | (a) One global exchange. (b) One exchange per NPC hub with distance costs.                                                                                                                                | (a) for MVP. Mars and the Moon differ by what they want and supply, not by location.                                                                                                                                                                                                                                                                                                                                                                          | adds                                                                                                        | Phase 6                                  |
| D11 | Delivery of traded goods               | (a) Instant. (b) Freight time by distance.                                                                                                                                                                | (a) for MVP. Credits are posted to the ledger when the trade happens. Goods for the owner of a resting buy order go to a per-station delivery inbox and are applied at that station's next settle, so the market never locks another player's station. The trade cannot write the receiver's wake row either, because that needs the receiver's station lock, so ADR-0009 (`P6-01`) must define how a delivery is applied on time while the receiver is away. | adds                                                                                                        | Phase 6                                  |
| D12 | Real-time transport                    | (a) Polling plus due-time refresh. (b) Server-Sent Events. (c) WebSocket.                                                                                                                                 | (a) for MVP, behind a `useMarketFeed` hook so the transport can change. If push is added, use (b) with Postgres `LISTEN/NOTIFY`. The server only sends, so WebSocket adds cost without benefit. This is the optional item `P8-10`.                                                                                                                                                                                                                            | no                                                                                                          | Phase 7                                  |
| D13 | Guest accounts and trading             | (a) Guests trade like anyone. (b) Guests are takers only: their orders match at once against the best prices in the book, whoever owns them, and any unfilled part is cancelled. (c) Guests cannot trade. | (b). It keeps the frictionless start and keeps price-time priority intact. A throwaway account cannot park an order for an accomplice to hit, and the price band of `P7-07` bounds what a taker can transfer by trading at a bad price.                                                                                                                                                                                                                       | adds                                                                                                        | P6-07                                    |
| D14 | Bootstrap of a new station             | (a) Pre-built core buildings. (b) Larger starting kit, nothing built.                                                                                                                                     | (a). Reactor, storage, scanner and mining docks at level 1. The scanner is included because the docks require it. The first session starts with a rig to send, not with a wait.                                                                                                                                                                                                                                                                               | adds                                                                                                        | P2-07                                    |
| D15 | When a mining outcome is fixed         | (a) At launch: the rig reserves its haul on the asteroid when it leaves. (b) At arrival and completion, as today: one miner per asteroid, and the haul is whatever is left.                               | (a). The outcome is then known from the station's own data, so settling late or with the worker stopped gives the same result, and a rig never arrives to find the rock taken. The asteroid's remaining units drop at launch. A recall returns the part not yet mined. The one-miner-per-asteroid rule is replaced by "an asteroid accepts rigs until its unreserved units reach zero".                                                                       | changes (several rigs may work one asteroid; a rival's launch, not arrival, is what a player competes with) | P5-08                                    |
| D16 | Existing data before release           | (a) Wipe development databases when a change needs it. (b) Backfill every new concept for existing rows.                                                                                                  | (a) until the first public deployment, then (b). See section 3.8. Choose (b) from the start only if a database with players to keep already exists.                                                                                                                                                                                                                                                                                                           | no                                                                                                          | P1-09                                    |
| D17 | Reactor and life support without water | (a) As configured: constant burn, no output when dry. (b) Burn only in proportion to load. (c) Constant burn, with a baseline output that needs no water.                                                 | (c). A dry reactor still supplies a configured baseline that covers idle draw, the mining docks and one rig, so a player who was away never returns to a station that cannot recover. Water buys the output above the baseline. Dry life support holds factories at the efficiency floor and stops nothing. The burn rates are retuned in `P4-08`.                                                                                                            | changes (section 7.3: the reactor and life support consume water with no stated fallback)                   | P4-01                                    |
| D18 | What the scanner level gives           | (a) Scan range grows with level. (b) As in config: longer discovery list and a higher chance of rare asteroids.                                                                                           | (a). The belt is a shared map, not a per-player discovery list, so list size and rare chance have nothing to act on. Delete `asteroid_list_size`, `rare_asteroid_chance` and the `scanner_integration` block.                                                                                                                                                                                                                                                 | changes (section 7.3 says "level up: rare asteroid")                                                        | P5-03                                    |

## 5. Phase Overview

| Phase | Name                             | Items | Outcome                                                                                         |
| ----- | -------------------------------- | ----- | ----------------------------------------------------------------------------------------------- |
| 0     | Foundations                      | 16    | Green lint and tests, CI, truthful docs, shared packages, safe defaults, world bootstrap.       |
| 1     | Simulation kernel                | 11    | Pure domain package, settle-on-request, correct time, robust events, idempotency keys.          |
| 2     | Construction economy             | 7     | Buildings cost resources and time, with prerequisites and a queue.                              |
| 3     | Production chain                 | 9     | Refinery and assembler run blueprints persistently, offline included.                           |
| 4     | Station constraints              | 8     | Storage, power and heat shape what a station can run.                                           |
| 5     | Mining depth and the shared belt | 9     | Fixed-at-launch hauls, mining settled on request, yield, scanner range, belt refill, rig costs. |
| 6     | Economy core                     | 9     | Wallet, ledger, order book, escrow, fees.                                                       |
| 7     | NPC liquidity and market UI      | 8     | Mars and Moon quotes, market page, economy harness.                                             |
| 8     | MVP polish and release           | 10    | Onboarding, away summary, end-to-end tests, security, deployment.                               |

The total is 87 items, of which one (`P8-10`) is optional.

```mermaid
graph LR
    P0[Phase 0 Foundations] --> P1[Phase 1 Kernel]
    P1 --> P2[Phase 2 Construction]
    P1 --> P3[Phase 3 Production]
    P1 --> P5[Phase 5 Mining]
    P1 --> P6[Phase 6 Economy core]
    P2 --> P4[Phase 4 Constraints]
    P3 --> P4
    P4 --> P5
    P4 --> P7[Phase 7 NPC and market UI]
    P6 --> P7
    P3 --> P7
    P5 --> P8[Phase 8 Polish and release]
    P7 --> P8
```

An arrow means that at least one item of the later phase depends on an item of the earlier one,
not that the whole earlier phase must be finished.

- Phases 2 and 3 can run side by side after Phase 1.
- The pure matching engine (`P6-03`) touches only `packages/domain` and can start as soon as
  `P1-02` is merged. The NPC pricing model (`P7-02`) is also pure domain and can start once
  `P7-01` and `P6-03` are merged.
- In Phase 5, `P5-01` to `P5-05`, `P5-08` and `P5-09` need nothing later than Phase 1. `P5-06` and
  `P5-07` need Phase 4.
- The Phase 4 to Phase 7 arrow is the economy harness (`P7-06`), which needs the balanced
  constraints of `P4-08`.

## 6. Phase 0: Foundations

**Goal.** Every quality gate is green and enforced by CI, the documents tell the truth, and the
shared packages that later phases build on exist.

**Rationale.** Later phases add concurrent, money-like logic. That is not safe to build on a
repository where lint fails, a test flakes, nothing runs on push and the docs describe a different
system. For a portfolio piece this phase is also the first thing a reviewer sees.

**Status.** Implementation has started, in the order of the lane table: `P0-12` first, then
`P0-03` and `P0-04`. `P0-01` and the web lint work (`P0-02a`, then `P0-02b`) run in parallel with
them. CI (`P0-05`) lands early with the gates that already pass, and each lint or test item turns
on its own CI job when it merges.

**Lanes.**

| Lane | Items                              | Notes                                                                                                                                                                                                  |
| ---- | ---------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| A    | P0-12, then P0-03, P0-04           | API. P0-12 goes first so that nobody lints, types or documents code that is about to be deleted.                                                                                                       |
| B    | P0-01 and P0-02a, then P0-02b      | Web. P0-01 and P0-02a run in parallel. P0-02b changes behaviour-sensitive code, so it waits for a stable test run.                                                                                     |
| C    | P0-05                              | CI. Lands as early as possible. Lanes A and B add jobs to it.                                                                                                                                          |
| D    | P0-06a, then P0-06b, P0-06c, P0-07 | Documents. P0-06a reformats files that everything else edits, so it merges right after P0-12 and before any other document PR. P0-06b, P0-06c and P0-07 touch different files and can run in parallel. |
| E    | P0-08, P0-09a, P0-09b              | New packages. Sequential, because all edit workspaces and the lockfile.                                                                                                                                |
| F    | P0-10, P0-11                       | After their dependencies.                                                                                                                                                                              |

### P0-12 Remove the in-memory factory scaffolding

- **Scope:** Delete the unauthenticated `/v1/factories/*` routes, `factoryJobs` on `AppServices`
  and `apps/api/src/factory-jobs` with its tests. Keep the `factory_jobs` table for Phase 3. Note
  in the PR which test cases of `catchUpFactoryJob` must reappear in `P3-02`. Remove the factory
  route lines from the documents in the same PR.
- **Files:** `routes/factory.routes.ts`, `routes/factory.routes.test.ts`, `factory-jobs/*`,
  `server.ts`, `types/api.ts`, `docs/route.md`, `docs/architecture.md`.
- **Acceptance:** The routes return 404. No document mentions factory scaffolding as available.
  The API suite passes with 13 test files.
- **Depends on:** none. First item of the phase. **Lane:** A.

### P0-01 Fix the flaky web test

- **Scope:** Find why "opens station draft after start now" fails in the full run and passes alone.
  Likely causes are timers from `useStationState` and `JournalNotificationsProvider` that outlive a
  test, or fetch mocks shared between files. Fix the cause. Do not add retries.
- **Files:** `apps/web/src/App.test.tsx`, `apps/web/src/test/setup.ts`, the leaking hook if any,
  CI workflow (web test job).
- **Acceptance:** `npm test --workspace @beltwork/web` passes 20 times in a row. The setup file
  restores mocks and timers after each test. `docs/web_architecture.md` section 15 notes the rule.
  The web test job is turned on in CI.
- **Depends on:** none. **Lane:** B.

### P0-02a Web lint: mechanical typing

- **Scope:** The errors that need no behaviour change: type the test doubles (`no-explicit-any`),
  type the panel registry (`StationPanelProps<any>` in `buildingPanels.tsx`), delete the unused
  variables, and move hooks and constants out of component files
  (`react-refresh/only-export-components`). No rule is disabled.
- **Files:** panel test files, `buildingPanels.tsx`, `mapCanvas.ts`,
  `apps/web/src/pages/**/entityRenderers.tsx`, the files that only gain or lose an export.
- **Acceptance:** The only remaining lint errors are the `react-hooks` set-state-in-effect ones,
  and the PR description lists them. No `eslint-disable` added. No test assertion changes.
- **Depends on:** none. If it and P0-01 touch the same test file, the second one to merge rebases.
  **Lane:** B.

### P0-02b Web lint: set-state-in-effect refactors

- **Scope:** Replace the set-state-in-effect patterns in `MapPage.tsx`, `StationHomePage.tsx` and
  `JournalNotificationsProvider.tsx` with derived state or event handlers. Clear the 2 warnings.
  This is a behaviour-sensitive refactor and is reviewed as one.
- **Files:** the three files above and their tests, CI workflow (web lint job).
- **Acceptance:** `npm run lint --workspace @beltwork/web` exits 0 with `--max-warnings=0`. No
  `eslint-disable` added. Existing tests pass unchanged in behaviour, and each refactored effect
  has a test that covers the case it handled. The web lint job is turned on in CI.
- **Depends on:** P0-01, P0-02a. **Lane:** B.

### P0-03 Add ESLint to the API and unify the lint setup

- **Scope:** One root flat config with per-workspace overrides, type-aware rules for both apps
  (`no-floating-promises`, `no-explicit-any`, `no-console` in `apps/api/src`). Start with the new
  API rules that already pass as errors and the failing ones listed in the PR description.
- **Files:** `eslint.config.mjs`, `apps/web/eslint.config.js`, `package.json` scripts,
  `docs/style-guide.md`.
- **Acceptance:** `npm run lint` covers scripts, web and API. The root `lint` script no longer
  doubles as the API typecheck. The style guide lists the rule set.
- **Depends on:** P0-12. **Lane:** A.

### P0-04 Remove `any` and `console` from the API, and typecheck tests

- **Scope:** Introduce a `Tx` type from Drizzle for `tx: any`, typed Fastify handlers for
  `request: any, reply: any`, and the Fastify logger for `console.*`. Add a test tsconfig so
  `*.test.ts` files are typechecked.
- **Files:** `apps/api/src/services/domain-events/types.ts`, `game-domain-event-utils.ts`,
  `routes/*.ts`, `services/*.ts`, `apps/api/tsconfig.json`, new `tsconfig.test.json`, CI workflow
  (API lint job).
- **Acceptance:** All API lint rules from P0-03 are errors and pass. `npm run typecheck` includes
  tests. No behaviour change; the API suite passes. The API lint job is turned on in CI.
- **Depends on:** P0-03. **Lane:** A.

### P0-05 Continuous integration

- **Scope:** `.github/workflows/ci.yml` on push and pull request, with every gate that is green
  on the day it lands: format, typecheck, API tests with a `postgres:17` service (create
  `beltwork_test`, run migrations) and build. Pin Node with `.nvmrc` (22, matching the
  Dockerfiles), cache npm, cancel superseded runs. The jobs that are still red are not added as
  allowed failures. They are added by the item that makes them green: web tests by `P0-01`, API
  lint by `P0-04`, web lint by `P0-02b`.
- **Files:** `.github/workflows/ci.yml`, `.nvmrc`, `package.json` (`engines`), `README.md`.
- **Acceptance:** The workflow is green on the default branch. A PR with a format error or a
  failing API test is red. `README.md` shows the badge, lists which gates CI enforces so far, and
  explains how to run the same checks locally, including the test database.
- **Depends on:** none. **Lane:** C.

### P0-06a Format the ignored documents and config

- **Scope:** Remove `AGENT.md`, `architecture.md`, `beltwork_game_design_document.md` and
  `gameconfig` from `.prettierignore` and commit what `npm run format` produces. Formatting only:
  no wording, no numbers, no structure changes. This is a separate PR because it rewrites whole
  files that many other items edit.
- **Files:** `.prettierignore`, `AGENT.md`, `docs/architecture.md`,
  `docs/beltwork_game_design_document.md`, `gameconfig/*`.
- **Acceptance:** `npm run format:check` passes with the entries removed. The diff with whitespace
  ignored shows only list-marker, table and line-wrap changes. Game config still parses (API suite
  passes).
- **Depends on:** P0-12. Merged before any other document PR. **Lane:** D.

### P0-06b API and web reference documents

- **Scope:** Fix the rows of section 1.4 for the reference documents: document the mining and
  journal routes and the full station snapshot, list all tables and columns and the real mining
  index, describe the agent and the upgrade flow as they are, and add the mining actions to the
  web hook description.
- **Files:** `docs/route.md`, `docs/database.md`, `docs/architecture.md`,
  `docs/web_architecture.md`.
- **Acceptance:** A reviewer can check each documented route and column against
  `apps/api/src/routes` and `db/schema.ts` and find no difference.
- **Depends on:** P0-06a. **Lane:** D.

### P0-06c Entry documents and GDD

- **Scope:** Fix the remaining rows of section 1.4: rewrite the `AGENT.md` scope and module list,
  update the root README (Node version, test database), replace the Vite template README, list all
  config files in `gameconfig/README.md`, and renumber the GDD sections. GDD rule changes wait for
  the decisions of section 4; this item only marks the open ones.
- **Files:** `AGENT.md`, `README.md`, `apps/web/README.md`, `gameconfig/README.md`,
  `docs/beltwork_game_design_document.md`.
- **Acceptance:** No statement in these files contradicts the code. Each GDD statement that an
  open decision would change carries a note with the decision id.
- **Depends on:** P0-06a. **Lane:** D.

### P0-07 ADR scaffold and first records

- **Scope:** Add `docs/adr/README.md` (index and template). Record decisions already made:
  ADR-0001 tick-less event-driven simulation (D1, decided), ADR-0002 package boundaries and why
  there is no `packages/db`.
- **Files:** `docs/adr/*`, link from `AGENT.md` and `docs/architecture.md`.
- **Acceptance:** Template and two accepted ADRs exist and are linked.
- **Depends on:** P0-06a. **Lane:** D.

### P0-08 `packages/game-config`: one validated catalog

- **Scope:** New workspace with one complete Zod schema per config file, a typed `GameCatalog`,
  cross-file reference checks, and a loader used once at boot. Replace the six partial loaders. Add
  `npm run config:validate`. Copy `gameconfig/` into the API runtime image.
- **Files:** `packages/game-config/**`, root `package.json` (`workspaces: packages/*`), the six
  loader files from section 1.3, `apps/api/src/server.ts`, `apps/api/Dockerfile`, CI workflow.
- **Acceptance:** The API fails at boot with a readable message when a config file is invalid.
  Unit tests cover each schema and each cross-reference rule. `gameconfig/README.md` lists every
  file and field group. The API suite passes.
- **Depends on:** P0-04, P0-06a. **Lane:** E.

### P0-09a `packages/contracts` and API adoption

- **Scope:** Zod schemas and inferred types for every request, response and the error envelope.
  The API validates input and types output with them, and drops `types/api.ts` response types.
- **Files:** `packages/contracts/**`, `apps/api/src/types/api.ts`, `apps/api/src/routes/*.ts`.
- **Acceptance:** A contract test in the API asserts each route response parses with its schema.
  `docs/route.md` names the schema for each route. The web app is untouched and still builds.
- **Depends on:** P0-08. **Lane:** E.

### P0-09b Web adoption of contracts

- **Scope:** The web client parses responses with the contract schemas and drops its hand-written
  copies. Test fixtures are built from the schemas.
- **Files:** `apps/web/src/features/*/api.ts`, `apps/web/src/types/app.ts`, web test fixtures.
- **Acceptance:** No response type is declared twice in the repository. Web tests pass.
  `docs/web_architecture.md` describes where response types come from.
- **Depends on:** P0-09a, P0-02b. **Lane:** E.

### P0-10 Central error handling and typed authentication

- **Scope:** An `ApiError` base with a contract `code`, one Fastify error handler with a
  compile-checked code-to-status table, and authentication declared per route. Remove the per-route
  `if` ladders.
- **As built:** the auth plugin first planned here (`http/auth.plugin.ts` setting `request.auth`)
  was replaced by the `authenticate` option of `registerContractRoute`. A Fastify decorator is typed
  once for the whole app as session-or-null, so every handler would check for null again; the
  option hands each handler a non-null session and only compiles for a contract that declares
  `401 unauthorized`. The pure domain error of `packages/domain` arrives with `P1-02` and is mapped
  to `ApiError` at the HTTP edge.
- **Files:** new `apps/api/src/http/error-handler.ts`, `errors/api-error.ts`,
  `http/contract-route.ts`, `routes/*.ts`, `StationBuildError` and `MiningOperationError`
  definitions.
- **Acceptance:** Every existing error response keeps its status and body (covered by the existing
  route tests plus a table test for the mapping). `docs/route.md` section 3 lists the full table.
  No 500 response carries an internal message.
- **Depends on:** P0-09a. **Lane:** F.

### P0-11 Safe runtime configuration, containers and world bootstrap

- **Scope:** In production, refuse the default cookie secret and require `WEB_APP_URL` as the CORS
  origin. Add `@fastify/rate-limit` on auth routes. Serve the web build from a static server
  image. Add `npm run world:bootstrap`, an idempotent command that brings a migrated database to a
  playable state. At this point it generates the belt when it is below its target (the logic of
  `asteroids:generate`). Later items extend it (`P6-02` system accounts, `P7-03` NPC stock). Add
  `npm run db:reset` (drop, migrate, bootstrap) for section 3.8. Add one-shot `migrate` and
  `bootstrap` services to Compose that run before the API starts.
- **Files:** `apps/api/src/config.ts`, `server.ts`, new `apps/api/src/scripts/worldBootstrap.ts`,
  `scripts/generateAsteroids.ts`, `docker-compose.yml`, both Dockerfiles, `.env.example` files,
  `package.json`, `README.md`.
- **Acceptance:** Config unit tests cover the production refusals. Test: running the bootstrap
  twice leaves the same world as running it once. `docker compose up --build` from a clean volume
  brings up a stack with a populated belt and no manual step (checked by hand and described in the
  README).
- **Depends on:** P0-08. **Lane:** F.

## 7. Phase 1: Simulation Kernel

**Goal.** Game rules live in a pure package. A station is always settled to the current time
before it is read or changed, whether or not the worker ran. Time and events are handled
correctly.

**Rationale.** Production, power, heat and the market all need to answer "what is the state of
this station at time T". Today that answer depends on when the agent happened to run. Fixing the
model first means each later feature is a rule added to one function, not a new event chain.

The pattern every later item follows:

1. Lock the station row.
2. Load the station state.
3. `simulateStation(state, lastSimulatedAt, effectiveAt)` in the domain.
4. Apply the command, if any, in the domain.
5. Save the state and journal entries, and schedule one wake event at the next change.

The wake event is `station.wake.v1`. Each station has at most one, due at
`nextChangeAt(state)`. Both are defined in `P1-07a` and wired in `P1-07b`. Later phases only add
terms to `nextChangeAt` (factories in `P3-08`, mining in `P5-09`).

**Lanes.** Most of this phase rewrites the same few files (`station.service.ts`,
`mining.service.ts`, `domain-events.service.ts`, the handlers), so it is one sequence with three
side lanes.

| Lane | Items                                             | Notes                                                                                                                                                                                    |
| ---- | ------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A    | P1-03, P1-02, P1-05, P1-04, P1-06, P1-07a, P1-07b | The main sequence, in this order. P1-05 comes before P1-04: the event claim of P1-04 is taken after the station lock, so it needs `withStationLock`. P1-05 and P1-04 contain migrations. |
| B    | P1-01                                             | ADR. Starts at once and must be accepted before P1-05.                                                                                                                                   |
| C    | P1-08                                             | Worker entry point. After P1-04, so after P1-05 as well. It touches only the process entry files.                                                                                        |
| D    | P1-09, then P1-10                                 | Migrations. P1-09 after P1-06, and only when the P1-05 and P1-04 migrations are merged. It can run beside P1-07a, which is pure domain.                                                  |

### P1-01 ADR: station settlement and locking

- **Scope:** ADR-0003 describing the five-step pattern above, effective time, the single wake
  event, decision D2 (the station lock is `SELECT ... FOR NO KEY UPDATE` on the station row) and
  the lock order used everywhere (station row, then the station's `domain_events` rows, then
  mining operation row, then asteroid row; market locks are added by `P6-01`). It also states the
  rule that makes settling station-local: a station's outcome may depend only on its own rows and
  on values fixed by an earlier command. D15 follows from that rule and is recorded here as a
  consequence, to be closed in `P5-08`.
- **Files:** `docs/adr/0003-station-settlement.md`, `docs/architecture.md` (new section).
- **Acceptance:** Accepted ADR. Architecture document shows the sequence as a diagram.
- **Depends on:** P0-07. **Lane:** B.

### P1-02 `packages/domain` scaffold and first extractions

- **Scope:** New pure workspace with Vitest and fast-check, and a lint rule that forbids Node, I/O
  and `Date.now()` imports. Move in: travel and mining duration maths, rig capacity, cargo
  allocation, distance (one copy instead of three), placement, and a generic `evaluateStat` for
  the `level_scaling` entries of `buildings.json`.
- **Files:** `packages/domain/**`, `apps/api/src/services/mining-config.service.ts`,
  `game-domain-event-utils.ts`, `station.service.ts`, `mining.service.ts`, `map/placement.ts`.
- **Acceptance:** Moved functions keep their tests and gain property tests (allocation always sums
  to the quantity; durations are monotonic in distance). The API imports them from the package.
  `docs/architecture.md` describes the package.
- **Depends on:** P0-08, P1-03 (same service files). **Lane:** A.

### P1-03 Clock port and effective event time

- **Scope:** Inject a `Clock` through `AppServices`. Event handlers receive `effectiveAt`, which is
  the event `due_at`, and use it for phase starts and journal times. They pass it to
  `touchStationSimulationTime`, which from now on writes `greatest(last_simulated_at, due_at)`
  instead of the value it is given, so a station never moves back in time. Tests use a fixed
  clock.
- **Files:** `types/api.ts`, `server.ts`, `domain-events.service.ts`,
  `game-domain-event-utils.ts`, all four handlers, `mining.service.ts`, `station.service.ts`, test
  helpers.
- **Acceptance:** Integration test: an arrival event processed 10 minutes late starts mining at its
  due time, and the whole operation ends at the same instant as when processed on time. A late
  event does not move `last_simulated_at` back. No `new Date()` remains in services or handlers
  (lint rule).
- **Depends on:** P0-04. First item of the main sequence. **Lane:** A.

### P1-04 Event scheduler hardening

Built after `P1-05`, although its number is lower. The claim needs `withStationLock`, and a claim
taken before the station lock would be the reverse of the order in which the existing recall locks
(station row, then the queued arrival event it deletes), so the two could deadlock.

- **Scope:** Add `attempts`, `last_error`, `next_attempt_at`, `failed_at` and a generic scope
  (`scope_type`, `scope_id`) to `domain_events`. Claim rows with `FOR UPDATE SKIP LOCKED`, in the
  lock order of ADR-0003. A station-scoped event is claimed after the station lock: the processor
  reads the event's `id` and `station_id` without a lock, opens the transaction, takes the station
  lock with `withStationLock` and only then claims the row. If the row is missing, no longer
  pending or moved to a later `due_at`, the event is superseded and the processor commits without
  running the handler. Otherwise the handler runs with the `due_at` of the claimed row. Only
  world-scoped events, which have no station, are claimed directly, and their handlers must not
  lock a station row afterwards. Retry with capped backoff, then mark as failed instead of
  looping. The retry bookkeeping runs in a new transaction after the handler's transaction has
  rolled back, and takes the station lock before it writes the event row. Log through the
  Fastify logger.
- **Files:** `db/schema.ts`, new migration, `domain-events.service.ts`,
  `domain-events-agent.service.ts`, `domain-events/types.ts`.
- **Acceptance:** Tests: a throwing handler is retried N times with growing delay and then parked;
  other events still run; two agents never process the same event; an event that was deleted or
  moved while the processor waited for the station lock is skipped as superseded; a worker
  claiming an arrival event and a recall that deletes it do not deadlock. `docs/database.md` and
  `docs/architecture.md` updated.
- **Depends on:** P1-05. **Lane:** A.

### P1-05 One station lock

- **Scope:** Add `withStationLock(tx, stationId)`, a `SELECT ... FOR NO KEY UPDATE` on the station
  row (D2) and the only way to take the station lock. Use it in every command and in every
  station-scoped handler. The existing commands move off `FOR UPDATE`. For a station-scoped event
  the processor takes the lock as the first statement of the handler's transaction, in place of
  the lease. Today only the rig-returned and upgrade-finalize handlers take a station lock; the
  rig-arrived and mining-completed handlers lock only the operation row. After this item all four
  take the station row first and then the station's event rows, the operation row and the asteroid
  row, in the order fixed by `P1-01`. Explicit locks on operation and asteroid rows also become
  `FOR NO KEY UPDATE`. Remove `requiresStationLock` from the handler type. Drop `simulation_locks`
  and the lease functions.
- **Files:** `domain-events.service.ts`, `domain-events/types.ts`, `station.service.ts`,
  `mining.service.ts`, all four handlers, `db/schema.ts`, migration, `test/testDatabase.ts`.
- **Acceptance:** Concurrency tests: a command and an event for the same station run strictly one
  after the other, including a recall against a rig-arrived event; for different stations they run
  in parallel; two stations whose rigs reach the same asteroid do not deadlock; an insert whose
  foreign key references a locked station does not block; a worker and a request that both write
  one station's event row do not deadlock (here the queued arrival event that a recall deletes;
  the same test runs against the wake row in `P1-07b`). `docs/database.md` updated.
- **Depends on:** P1-01, P1-02. Before P1-04. **Lane:** A.

### P1-06 Station aggregate and repository

- **Scope:** Domain type `StationState` (buildings, inventory, timers). Port `StationRepository`
  with `load(tx, stationId)` and `save(tx, state)`, and a Drizzle adapter. Snapshot mapping moves
  out of `getStationSnapshotForPlayer` into a mapper from `StationState` to the contract type.
- **Files:** `packages/domain/src/station/**`, `apps/api/src/application/ports/*`,
  `apps/api/src/infra/station.repository.ts`, `station.service.ts`.
- **Acceptance:** Repository integration tests (round trip, save writes only changed rows).
  `GET /v1/station` returns byte-identical output for existing fixtures.
- **Depends on:** P1-05, P1-04 (main sequence), P0-09a. **Lane:** A.

### P1-07a Station simulation in the domain

- **Scope:** Pure `simulateStation(state, from, to)` returning the new state and the journal
  entries to write. At this point it handles one thing: completing an upgrade at its finish time.
  Pure `nextChangeAt(state)` returning the earliest instant at which the state changes by itself
  (here, the upgrade finish) or nothing. No database, no route.
- **Files:** `packages/domain/src/station/simulate.ts`, `next-change.ts`, tests.
- **Acceptance:** Unit tests for completion before, at and after the finish time. Property tests:
  split invariance, idempotence, and `simulateStation` up to `nextChangeAt` changes nothing before
  that instant.
- **Depends on:** P1-06. **Lane:** A.

### P1-07b Settle on request: use case, routes and wake event

- **Scope:** A `settleStation` use case implements the five-step pattern. Call it from
  `GET /v1/station`, every station and mining command, and every station-scoped handler. If the
  command is rejected, the settle rolls back with it and nothing is saved. Add `station.wake.v1`:
  after each settle the use case keeps exactly one wake row per station at `nextChangeAt`, or
  none. The row has the fixed idempotency key `station.wake.v1:<stationId>`. Step 5 writes it with
  an upsert on the existing unique index on `domain_events.idempotency_key`, which sets `due_at`
  and resets the processing columns (`processed_at` and the attempt and failure columns of
  `P1-04`), and deletes it when there is no next change. No new index or migration is needed. The
  wake handler settles with no command, with `effectiveAt` set to the `due_at` of the row the
  processor claimed (`P1-04`). `station.wake.v1` replaces `station.building.upgrade.finalize.v1`.
  Mining phases are not part of `simulateStation` yet. They keep their own events until `P5-09`,
  which is safe while the worker runs and is the known gap against criterion 20 until then.
- **Files:** `apps/api/src/application/settle-station.ts`, `routes/station.routes.ts`,
  `routes/mining.routes.ts`, handlers, registry.
- **Acceptance:** Integration test with the worker stopped: an upgrade is complete on the first
  `GET /v1/station` after its finish time, and the journal entry carries the finish time. One wake
  row per station after any command; it moves when the next change moves and is deleted when
  there is none. A wake row parked after repeated failures is pending again after the next settle.
  A rejected command leaves the station, the journal and the wake row unchanged. A worker
  processing a station's wake row and a request that settles the same station do not deadlock. Old
  queued finalize events are still handled. `docs/architecture.md` updated.
- **Depends on:** P1-07a. **Lane:** A.

### P1-08 Separate worker entry point

- **Scope:** `apps/api/src/worker.ts` runs the agent alone. The API process runs it only when
  `RUN_WORKER_IN_PROCESS=true` (default in development). Graceful shutdown for both. Add a `worker`
  service to Compose.
- **Files:** `apps/api/src/index.ts`, `worker.ts`, `config.ts`, `docker-compose.yml`, `README.md`.
- **Acceptance:** Two workers and one API run together in an integration test without double
  processing. README and architecture document describe both modes.
- **Depends on:** P1-04. **Lane:** C.

### P1-09 Integer quantities and data policy

- **Scope:** ADR-0004 for D3 and D16. Migrate `station_inventory.amount` to `bigint` (fractions
  truncated, as section 3.8 allows). Add `consumption_remainder` to the inventory row, in
  thousandths of a unit and zero until `P4-03` uses it, so that continuous consumption needs no
  later migration. Add a branded `Quantity` type in the domain and remove `Number(row.amount)`
  conversions.
- **Files:** `db/schema.ts`, migration, `packages/domain/src/quantity.ts`, repository, contracts,
  `docs/adr/0004-quantities-and-data-policy.md`.
- **Acceptance:** The migration applies on a database with fractional values. Property test: a
  rate of 0.05 per second applied over any split of an interval removes the same whole units and
  leaves the same remainder. `docs/database.md` updated.
- **Depends on:** P1-06. **Lane:** D.

### P1-10 Idempotency keys

- **Scope:** Storage and plumbing for the rule of section 3.7. Table `idempotency_keys` (player,
  key, route, request hash, response status and body, created at; unique on player and key). A
  Fastify plugin reads the `Idempotency-Key` header: the row is written in the same transaction as
  the command; a replay with the same request returns the stored response; the same key with a
  different request returns `422 idempotency_key_reused`. Rows older than a configured age are
  deleted by a world-scoped event (enabled by `P1-04`). Apply it first to
  `POST /v1/mining/operations`. Later command routes (build, production, market orders) use it
  from their first PR.
- **Files:** `db/schema.ts`, migration, new `apps/api/src/http/idempotency.plugin.ts`,
  `routes/mining.routes.ts`, contracts (error code), `docs/route.md`, `docs/database.md`.
- **Acceptance:** Route tests: a replayed launch creates one operation and returns the same body;
  two concurrent requests with one key create one operation; a reused key with another body is
  refused; cleanup removes old rows only.
- **Depends on:** P1-09 (migration order), P1-04, P0-10. **Lane:** D.

## 8. Phase 2: Construction Economy

**Goal.** Building and upgrading cost resources and time, follow prerequisites, and are limited by
a construction queue.

**Rationale.** Cost and time are what give mined resources a purpose. This is the smallest real
sink, it needs only the kernel, and `buildings.json` already carries the numbers.

**Lanes.**

| Lane | Items               | Notes                                  |
| ---- | ------------------- | -------------------------------------- |
| A    | P2-01               | Pure domain. Start at once.            |
| B    | P2-02, P2-03, P2-04 | Sequential. P2-02 has the migration.   |
| C    | P2-05, P2-06        | After P2-04. API and web in parallel.  |
| D    | P2-07               | Config and scenario test. After P2-03. |

### P2-01 Construction rules in the domain

- **Scope:** Pure functions for cost and duration at a level (`base * multiplier^(level-1)`,
  rounded up), prerequisite parsing (`"life_support:1"`), `max_level`, and the one-job queue (D4).
  Close D5 in ADR-0005 and remove `station_level_min` from config.
- **Files:** `packages/domain/src/construction/**`, `gameconfig/buildings.json`,
  `packages/game-config`, GDD section 7.3.
- **Acceptance:** Table tests against hand-computed values for each building. Property tests: cost
  and time grow with level; a met prerequisite stays met after an upgrade.
- **Depends on:** P1-02. **Lane:** A.

### P2-02 Building lifecycle schema

- **Scope:** Give `station_buildings` an explicit `status` (`constructing`, `idle`, `upgrading`)
  and `finish_at`. A building under construction has level 0. Backfill from `upgrade_started_at`.
- **Files:** `db/schema.ts`, migration, repository, `StationState`, contracts.
- **Acceptance:** Migration test with rows in each legacy state. `docs/database.md` updated.
- **Depends on:** P1-07b. **Lane:** B.

### P2-03 Build with cost, time and prerequisites

- **Scope:** `POST /v1/station/buildings` debits the cost, starts the timer and returns typed
  errors (`insufficient_resources`, `prerequisite_not_met`, `construction_queue_full`). The
  buildable list comes from the catalog (`enabled` flag) and replaces `temporaryBuildableBuildings`.
  Each buildable entry in the snapshot carries cost, duration and unmet prerequisites.
- **Files:** `packages/domain/src/station/commands/build.ts`, `routes/station.routes.ts`,
  `station.service.ts`, contracts.
- **Acceptance:** Route tests for each error and the success path, including completion after the
  duration with the worker stopped. A concurrency test shows two parallel builds cannot both spend
  the same resources. `docs/route.md` updated.
- **Depends on:** P2-01, P2-02. **Lane:** B.

### P2-04 Upgrade with cost, time and level cap

- **Scope:** Same treatment for `PATCH /v1/station/buildings/:buildingId`. Remove
  `BUILDING_UPGRADE_DURATION_MS`. Add `max_level_reached`.
- **Files:** `packages/domain/src/station/commands/upgrade.ts`, `station.service.ts`, routes.
- **Acceptance:** Route tests for cost, duration by level, cap and queue. `docs/route.md` and
  `docs/architecture.md` section 4.3 rewritten without the word "temporary".
- **Depends on:** P2-03. **Lane:** B.

### P2-05 Cancel with refund

- **Scope:** `PATCH ... { "action": "cancel" }` for a running construction or upgrade. Full refund.
  A cancelled new building frees its slot.
- **Files:** domain command, `routes/station.routes.ts`, contracts.
- **Acceptance:** Tests: refund equals debit; cancelling after completion returns `409`; the
  station's wake event (`P1-07b`) moves or is removed. `docs/route.md` updated.
- **Depends on:** P2-04. **Lane:** C.

### P2-06 Construction UI

- **Scope:** `EmptySlotPanel` and `BuildingPanelShell` show cost per resource with owned amounts,
  duration, unmet prerequisites, next-level effect, countdown and cancel. The canvas shows a
  distinct state for buildings under construction.
- **Files:** `apps/web/src/pages/station/panels/*`, `render/stationScene.ts`,
  `hooks/useStationState.ts`, a shared `CostList` component.
- **Acceptance:** Component tests for affordable, unaffordable, blocked and in-progress states.
  `docs/web_architecture.md` section 11.2 updated.
- **Depends on:** P2-04. **Lane:** C.

### P2-07 Starter station and first balance scenario

- **Scope:** `new-station.json` gains `startup_buildings` (D14: reactor, storage, scanner and
  mining docks at level 1; the scanner is required by the docks) and a kit that affords the next
  building. Only stations created after this item get the core (section 3.8). Add a scripted
  domain scenario: a new player who plays sensibly can build a refinery within a set time budget.
  The scenario models mining income as round trips computed with the duration, capacity and cargo
  allocation functions that `P1-02` moved into the domain. It does not need the mining state
  machine of `P5-01`, and it is updated when `P5-02` changes the haul formula.
- **Files:** `gameconfig/new-station.json`, `packages/game-config`, `station.service.ts`
  (`createStationForPlayer`), `packages/domain/test/scenarios/first-hour.test.ts`.
- **Acceptance:** The scenario test passes and fails if costs are raised beyond the budget. A
  route test shows a new station can launch a rig at once. `gameconfig/README.md` documents the
  file.
- **Depends on:** P2-03, P1-02. **Lane:** D.

## 9. Phase 3: Production Chain

**Goal.** The refinery and assembler turn inputs into outputs over time, persistently, with
correct results after any absence.

**Rationale.** Crafting is half of the game's identity and the source of everything worth trading.
It is also the hardest test of the kernel: factories feed each other, so catch-up must replay
their cycles in order.

Model (recorded in `P3-01`): a job runs in cycles. Inputs are taken at cycle start, outputs are
added at cycle end, and the cycle duration is fixed at cycle start. `simulateStation` replays
cycles in memory in time order, so no database event exists per cycle.

**Lanes.**

| Lane | Items               | Notes                                          |
| ---- | ------------------- | ---------------------------------------------- |
| A    | P3-01, P3-02        | ADR, then pure domain.                         |
| B    | P3-03, P3-04, P3-08 | Persistence and API. P3-03 has the migration.  |
| C    | P3-05               | Catalog endpoint. Independent of lane A.       |
| D    | P3-06, P3-07        | After P3-04 and P3-05. Parallel to each other. |
| E    | P3-09               | Config. After P2-04.                           |

### P3-01 ADR: factory job model

- **Scope:** ADR-0006 with the cycle model, continuous and batch modes, blocked states, the
  deterministic order when two factories finish at the same instant, and remainder carry for the
  refinery efficiency stat. Settle the unused assembler stat `queue_slots`: the default is to
  delete it, because the MVP runs one blueprint per factory building (section 2.2); the
  alternative is to define it as a number of queued batch orders and add that to `P3-02`.
- **Files:** `docs/adr/0006-factory-jobs.md`, GDD (new production section),
  `gameconfig/buildings.json`, `gameconfig/README.md`.
- **Acceptance:** Accepted ADR with two worked examples. `queue_slots` is either gone from config
  or specified in the ADR.
- **Depends on:** P1-01. **Lane:** A.

### P3-02 Factory simulation in the domain

- **Scope:** Extend `simulateStation` with factory cycles: start, complete, block on
  `missing_inputs` or `storage_full` (capacity stubbed until Phase 4), unblock when inputs arrive,
  finish a batch target. Include speed and efficiency multipliers by building level.
- **Files:** `packages/domain/src/station/factory.ts`, `simulate.ts`, tests.
- **Acceptance:** Unit tests for each transition, including the cases kept from P0-12. Property
  tests: conservation of inputs and outputs, split invariance with two chained factories, and no
  negative inventory. A benchmark shows 30 simulated days settle in well under 50 ms.
- **Depends on:** P3-01, P1-07a. **Lane:** A.

### P3-03 Factory job persistence

- **Scope:** Reshape `factory_jobs` for the model (`status`, `blocked_reason`, `cycle_started_at`,
  `cycle_duration_ms`, `cycles_completed`, `target_cycles`, `output_remainder`), one active job per
  building. Extend the station repository.
- **Files:** `db/schema.ts`, migration, `infra/station.repository.ts`.
- **Acceptance:** Repository round-trip tests. `docs/database.md` lists every column.
- **Depends on:** P3-02. **Lane:** B.

### P3-04 Production commands and routes

- **Scope:** `PUT /v1/station/buildings/:buildingId/production` (blueprint, mode, optional batch
  count) and `DELETE` (stop and return the inputs of the running cycle). Check ownership, building
  type and `building_level_min`.
- **Files:** domain commands, new `routes/production.routes.ts`, contracts.
- **Acceptance:** Route tests for each error and for offline results: start a job, advance the
  clock 8 hours with the worker stopped, read the station, inventory matches the domain result.
  `docs/route.md` updated.
- **Depends on:** P3-03, P1-07b, P1-10. **Lane:** B.

### P3-05 Catalog endpoint and web catalog provider

- **Scope:** `GET /v1/catalog` returns resources, buildings and blueprints from the validated
  catalog with an `ETag`. A web `CatalogProvider` replaces hard-coded names and the map in
  `features/station/iconPaths.ts`.
- **Files:** new `routes/catalog.routes.ts`, contracts, `apps/web/src/features/catalog/*`,
  `iconPaths.ts`, panels that print names.
- **Acceptance:** Route test including `304`. Web tests use a catalog fixture. Both architecture
  documents updated.
- **Depends on:** P0-09b. **Lane:** C.

### P3-06 Factory panels

- **Scope:** Replace the placeholders in `RefineryPanel` and `AssemblerPanel` with a blueprint
  picker, recipe view, mode choice, progress bar driven by `cycle_started_at`, blocked reason and
  stop button. Extract a shared `FactoryPanel`. The panel has one "why is this not at full speed"
  area for criterion 9. It shows the blocked reasons that exist now (`missing_inputs`,
  `storage_full`) and reads a `slowdown_reason` field from the contract (`low_power`, `too_hot`)
  that stays empty until `P4-06` fills it.
- **Files:** `apps/web/src/pages/station/panels/*`, `features/station/api.ts`,
  `hooks/useStationState.ts`, contracts.
- **Acceptance:** Component tests for idle, running, blocked, slowed (with a fixture) and
  locked-blueprint states.
- **Depends on:** P3-04, P3-05. **Lane:** D.

### P3-07 Production in the journal

- **Scope:** Replace the hard-coded `JOURNAL_EVENT_TYPE_VALUES` with a registry. Add entries for
  batch finished and factory blocked. Entries are written on state change only, so a long absence
  produces one line per change, not one per cycle.
- **Files:** `services/journal.service.ts`, `routes/journal.routes.ts`, contracts,
  `apps/web/src/pages/JournalPage.tsx`.
- **Acceptance:** Test: 8 hours of continuous production yields no more than a handful of entries.
  Filters list the new types. `docs/route.md` updated.
- **Depends on:** P3-04. **Lane:** D.

### P3-08 Next change for factories and in the web client

- **Scope:** Add the factory terms to `nextChangeAt` (from `P1-07a`): a batch target reached, a
  factory that will block, a factory that will unblock. A continuous job with enough inputs has no
  term per cycle. The wake event itself needs no change. Expose `next_change_at` in the snapshot,
  and make the web due-time refresh use it instead of scanning buildings and mining operations.
- **Files:** `packages/domain/src/station/next-change.ts`, snapshot mapper, contracts,
  `apps/web/src/hooks/useStationState.ts`.
- **Acceptance:** Domain tests for each term. Integration test: a job that will run out of inputs
  in one hour has its wake row at that time. The web hook schedules one timer.
  `docs/web_architecture.md` section 8.2 updated.
- **Depends on:** P3-04. **Lane:** B.

### P3-09 Uses for advanced components

- **Scope:** Add optional per-level extra costs to `buildings.json` so that higher levels need
  `station_parts`. Extend the cost function and schema. (Rig kits get their use in `P5-07`.)
- **Files:** `gameconfig/buildings.json`, `packages/game-config`,
  `packages/domain/src/construction`.
- **Acceptance:** Table tests. The first-hour scenario still passes. `gameconfig/README.md` updated.
- **Depends on:** P2-04. **Lane:** E.

## 10. Phase 4: Station Constraints

**Goal.** Storage, power and heat limit what a station can run, are always visible, and never
destroy anything.

**Rationale.** These constraints are the "hard SF" pillar and the reason to specialise: a station
cannot run everything at full speed, so players choose what to make and buy the rest. That choice
is what creates trade.

**Lanes.**

| Lane | Items               | Notes                                                                                                                         |
| ---- | ------------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| A    | P4-01               | ADR first.                                                                                                                    |
| B    | P4-02, P4-03, P4-04 | Pure domain, all in `simulate.ts`: sequential.                                                                                |
| C    | P4-05               | Construction rules and water use. After P4-03. Parallel to P4-04 except for `simulate.ts`, where the second to merge rebases. |
| D    | P4-06, P4-07        | After lane B. API and web, parallel to each other.                                                                            |
| E    | P4-08               | Last.                                                                                                                         |

### P4-01 ADR: power, heat, water and storage model

- **Scope:** ADR-0007 closing D6, D7 and D17: steady-state balances, one efficiency factor
  `min(power factor, heat factor)` read at cycle start, a configured floor, the reactor baseline
  without water, soft storage cap. It also names the single source for each number, because
  config has two today (section 1.3). The default:
  - Generation comes from the reactor's `level_scaling` stat `power_generation_kw`. The duplicate
    `power_rules.active_kw: -120` on the reactor is deleted.
  - Idle draw and idle heat of every building come from its `power_rules.idle_kw` and
    `heat_rules.idle_hps`.
  - Active draw and heat of a factory come from the running blueprint (`base_power_kw`,
    `base_heat_hps`), scaled by the building's `active_kw_scale_per_level` and
    `active_hps_scale_per_level`. A factory's own `active_kw` and `active_hps` are deleted.
  - Active draw and heat of non-factory buildings (docks, scanner, life support) come from their
    `power_rules.active_kw` and `heat_rules.active_hps` with the same scaling.
  - Dissipation comes from the radiators' `level_scaling`.

  Update GDD section 7 to match.

- **Files:** `docs/adr/0007-station-constraints.md`, GDD, `gameconfig/README.md` (the authority
  table).
- **Acceptance:** Accepted ADR with formulas, the authority table and one worked example. Every
  power and heat key in config is listed as used by a named rule or marked for deletion in
  `P4-03` or `P4-04`.
- **Depends on:** P3-01. **Lane:** A.

### P4-02 Storage capacity

- **Scope:** Capacity from the storage level (`inventory_capacity_m3`), used volume from
  `base_volume_m3`. Above capacity, factories block with `storage_full` and new mining launches and
  market buys are refused. Deliveries already under way always arrive.
- **Files:** `packages/domain/src/station/storage.ts`, `factory.ts`, mining command.
- **Acceptance:** Unit and property tests (a delivery is never reduced). Route test for the refused
  launch.
- **Depends on:** P4-01, P3-02. **Lane:** B.

### P4-03 Power balance and water

- **Scope:** Generation and demand as fixed by `P4-01`. The reactor burns water continuously,
  using the `consumption_remainder` of `P1-09` so that fractional rates lose nothing.
  `simulateStation` treats "water runs out" as an internal breakpoint. From then on the reactor
  gives its configured baseline (D17). Power factor is `min(1, generation / demand)`. Delete the
  power keys that `P4-01` marked as redundant.
- **Files:** `packages/domain/src/station/power.ts`, `simulate.ts`, `next-change.ts`,
  `gameconfig/buildings.json`, `packages/game-config`.
- **Acceptance:** Tests: factor changes exactly at breakpoints; water burned over an interval
  equals rate times time to the unit; a dry reactor supplies the baseline and the docks can still
  launch; split invariance still holds. No power key in config is unread.
- **Depends on:** P4-02, P1-09. **Lane:** B.

### P4-04 Heat balance

- **Scope:** Heat produced as fixed by `P4-01` against radiator dissipation. Heat factor is
  `min(1, dissipation / production)`. Combine with the power factor and apply the floor. Delete
  the heat keys that `P4-01` marked as redundant.
- **Files:** `packages/domain/src/station/heat.ts`, `simulate.ts`, `factory.ts`,
  `gameconfig/buildings.json`, `packages/game-config`.
- **Acceptance:** Table tests per building level. Scenario: adding a second factory without
  radiators slows both; upgrading radiators restores full speed. No heat key in config is unread.
- **Depends on:** P4-03. **Lane:** B.

### P4-05 Life support gate

- **Scope:** Apply `max_factory_level_gate`: a factory cannot be upgraded above the level allowed
  by life support. Life support burns water with the same helper as the reactor. When it is dry,
  factories run at the efficiency floor and nothing stops (D17).
- **Files:** `packages/domain/src/construction`, `power.ts` (shared consumption helper),
  `simulate.ts`.
- **Acceptance:** Tests for the gate error, for water consumption and for the dry case. GDD line
  for life support made precise.
- **Depends on:** P2-04, P4-03 (consumption helper). **Lane:** C.

### P4-06 Station status in API and UI

- **Scope:** The snapshot gains `status` with power, heat, water and storage figures and the
  efficiency factor. A status bar in `StationLayout` shows the three gauges. Reactor, radiators,
  life support and storage panels show real numbers and the effect of the next level. Each factory
  job now carries its `slowdown_reason` (`low_power`, `too_hot`, `no_water`), which the factory
  panel of `P3-06` already displays.
- **Files:** contracts, snapshot mapper, `apps/web/src/components/station/StationLayout.tsx`, the
  four panels, `FactoryPanel`.
- **Acceptance:** Route test for the new fields. Component tests for normal, throttled, dry and
  over-capacity states, and for a factory panel that names the reason it is slow. `docs/route.md` and `docs/web_architecture.md` updated.
- **Depends on:** P4-04, P4-05, P3-06. **Lane:** D.

### P4-07 Constraint warnings in the journal

- **Scope:** `warning` entries when throttling starts, storage goes over capacity or water runs
  out, and `info` entries when the condition clears. Written on transitions only.
- **Files:** `packages/domain/src/station/simulate.ts` (journal output), journal registry.
- **Acceptance:** Test: an oscillating condition over a long absence is summarised, not listed
  cycle by cycle.
- **Depends on:** P4-04, P3-07. **Lane:** D.

### P4-08 Balance pass on constraints

- **Scope:** Fix the scale mismatch between unit volumes (about 0.001 m3) and storage capacity
  (60 m3 at level 1, which holds tens of thousands of units). Tune power and heat numbers so a
  starter station runs one factory comfortably and a second one needs investment. Retune water:
  today the reactor alone burns 180 water per hour against a 100-water kit and about 90 water per
  rig trip, so pick burn rates, the baseline output and the starting water such that normal play
  keeps the reactor fed with a fraction of the mining income. Encode all of this as scenario
  tests, including an offline one: a station left alone for 7 days with a continuous job comes
  back with nothing lost, the reactor on its baseline, and a rig launch that restores full power
  within one trip.
- **Files:** `gameconfig/resources.json`, `gameconfig/buildings.json`,
  `gameconfig/new-station.json`, scenario tests (`offline-week.test.ts` among them).
- **Acceptance:** Scenarios pass, and the offline scenario fails if the baseline is set to zero. `gameconfig/README.md` records the intended pacing targets.
- **Depends on:** P4-06. **Lane:** E.

## 11. Phase 5: Mining Depth and the Shared Belt

**Goal.** Mining gives the same result whenever it is settled, uses the numbers already in
config, the scanner matters, and the belt stays alive as a shared, contested resource.

**Rationale.** Mining works, but only while the agent runs on time. Its outcome is decided when
arrival and completion events are processed, against asteroid state that other players change, so
it cannot be settled on request and a late agent changes who gets what. It also ignores yield and
dock level, anyone can scan anything for free, and the world runs dry. Asteroids are the one place
where players already compete in the shared universe, so this deserves depth before the market
multiplies its importance.

**Lanes.**

| Lane | Items                      | Notes                                                                                        |
| ---- | -------------------------- | -------------------------------------------------------------------------------------------- |
| A    | P5-01, P5-08, P5-09, P5-02 | The mining path, in this order. P5-08 and P5-02 have migrations.                             |
| B    | P5-05, then P5-03          | Both change the map route and its contracts, so they are sequential. P5-03 also needs P5-08. |
| C    | P5-04                      | World events. Needs P1-04 and P5-08 (it reads the asteroid fields that P5-08 defines).       |
| D    | P5-06, P5-07               | After Phase 4. P5-07 has a config and rule change.                                           |

### P5-01 Mining state machine in the domain

- **Scope:** Move phase transitions (arrive, start mining, complete, recall, return) into pure
  functions over an operation state. Handlers become load, call, save. Behaviour does not change:
  occupancy and depletion are still decided as today.
- **Files:** `packages/domain/src/mining/**`, the four handlers, `mining.service.ts`,
  `game-domain-event-utils.ts`.
- **Acceptance:** The existing `mining.routes.test.ts` suite passes unchanged. New unit tests cover
  each transition without a database.
- **Depends on:** P1-07b. **Lane:** A.

### P5-08 Fix the haul at launch

- **Scope:** Close D15 in an ADR. At launch, inside the station transaction, lock the asteroid
  row, reserve `min(rig capacity, unreserved units)` and store it on the operation. The asteroid's
  remaining units drop at once and it is marked depleted when nothing is left to reserve. Launch
  is refused with `asteroid_exhausted` when nothing can be reserved. A recall is a command at the
  current time: it returns the part not yet mined to the asteroid. Arrival and completion no
  longer read or write the asteroid. Remove the one-miner-per-asteroid index and its conflict
  path.
- **Files:** `packages/domain/src/mining`, `mining.service.ts`, the handlers, `db/schema.ts`,
  migration, contracts, `docs/adr/0010-mining-reservation.md`, GDD section 5.
- **Acceptance:** Tests: two stations launching at the last units of one asteroid get shares that
  sum to what was left; processing arrival and completion events in any order and with any delay
  gives the same cargo; a recall returns the unmined part exactly once; total units are conserved
  (property test). `docs/database.md` and `docs/route.md` updated.
- **Depends on:** P5-01, P1-10. **Lane:** A.

### P5-09 Mining settles on request

- **Scope:** Make mining part of `simulateStation`. With the haul fixed at launch, every phase
  time and the cargo are functions of the operation row, so the kernel can advance an operation
  through arrival, mining and return and credit the cargo at the return time. Add the mining terms
  to `nextChangeAt`. The four mining event types are replaced by the station wake event; queued
  old events are still handled.
- **Files:** `packages/domain/src/station/simulate.ts`, `next-change.ts`,
  `packages/domain/src/mining`, `application/settle-station.ts`, the four handlers, registry.
- **Acceptance:** Integration test with the worker stopped for the whole trip: launch, advance the
  clock past the return time, read the station, and the cargo is in inventory with journal entries
  at the phase times. The same test with the worker running gives the same inventory and journal.
  Split invariance property test with mining and an upgrade in the same interval. This closes the
  gap noted in `P1-07b`.
- **Depends on:** P5-08. **Lane:** A.

### P5-02 Apply yield and dock multipliers, remove dead data

- **Scope:** Apply the asteroid `yield_multiplier`, which is displayed today but not used in the
  haul, and the docks `mining_rate_multiplier`. Store the rate chosen at launch on the operation
  (reuse or drop `rig_power` and `distance_multiplier`). Delete the unused `mining_rules` formulas
  from `asteroids.json` or implement them, so config, code and docs agree. Update the first-hour
  scenario of `P2-07` for the new haul.
- **Files:** `packages/domain/src/mining`, `db/schema.ts`, migration, `gameconfig/asteroids.json`,
  `gameconfig/README.md`, scenario tests.
- **Acceptance:** Table tests for hauls by template and dock level. The asteroid panel shows the
  same multiplier the server applies. No mining column or mining config key is left unused.
  `docs/database.md` updated.
- **Depends on:** P5-09. **Lane:** A.

### P5-05 Map read model

- **Scope:** Query stations with player names in one join, select only needed columns, accept an
  optional bounding box, and stop loading the whole `players` table.
- **Files:** `services/map.service.ts`, `routes/map.routes.ts`, contracts,
  `apps/web/src/features/station/api.ts`.
- **Acceptance:** Existing map route tests pass. A test with 2,000 asteroids and 500 stations
  asserts a fixed query count. `docs/route.md` updated.
- **Depends on:** P0-09b. **Lane:** B.

### P5-03 Scanner rules

- **Scope:** Close D18. Scanning needs a scanner building and is limited to a range that grows
  with its level (new `scan_range_units` stat). Mining needs a scan. The map response marks
  asteroids in range. Delete the scanner stats `asteroid_list_size` and `rare_asteroid_chance` and
  the `scanner_integration` block of `asteroids.json`. If D18 is answered with option (b), this
  item implements those two stats instead and is re-estimated.
- **Files:** `routes/map.routes.ts` (scan logic moves to a use case), domain scanner rules,
  `gameconfig/buildings.json`, `gameconfig/asteroids.json`, `packages/game-config`, contracts,
  `AsteroidPanel.tsx`.
- **Acceptance:** Route tests for `scanner_required`, `out_of_range`, `scan_required`. Panel tests
  for the disabled states. No scanner config key is left unused. `docs/route.md`,
  `gameconfig/README.md` and GDD updated.
- **Depends on:** P5-05, P5-08. **Lane:** B.

### P5-04 Belt replenishment

- **Scope:** A world-scoped event (enabled by `P1-04`) tops the belt up to
  `target_non_depleted_asteroids`, using the generator logic moved into the domain with a seeded
  random source. It runs when an asteroid depletes and on a slow schedule. The world bootstrap of
  `P0-11` calls the same function.
- **Files:** `packages/domain/src/world/asteroid-generation.ts`, `scripts/generateAsteroids.ts`,
  `scripts/worldBootstrap.ts`, new handler, `gameconfig/map.json` (`spawn_once` removed).
- **Acceptance:** Tests: same seed gives the same asteroids; the handler is idempotent; spacing
  rules from `map.json` hold. `gameconfig/README.md` updated.
- **Depends on:** P1-04, P1-02, P5-08. **Lane:** C.

### P5-06 Mining UX

- **Scope:** The mining docks panel lists rigs with phase, cargo and arrival time. The asteroid
  panel previews the expected haul per resource and the round-trip time, and explains why a launch
  is disabled.
- **Files:** `MiningDocksPanel.tsx`, `AsteroidPanel.tsx`, `MiningOperationCard.tsx`, a web import of
  the domain duration and allocation functions.
- **Acceptance:** Component tests. The preview equals the server result for the same inputs (shared
  domain function).
- **Depends on:** P5-02, P5-03, P4-06. **Lane:** D.

### P5-07 Rig power draw and rig kits

- **Scope:** Each active rig adds power demand (GDD section 7.3). Dock levels that add a rig slot
  cost `rig_kits`, which gives the assembler's first product a purpose.
- **Files:** `gameconfig/buildings.json`, `packages/domain/src/station/power.ts`, construction costs.
- **Acceptance:** Tests for demand with 0, 1 and 2 rigs and for the upgrade cost. The first-hour,
  constraint and offline scenarios still pass.
- **Depends on:** P4-03, P3-09, P5-09. **Lane:** D.

## 12. Phase 6: Economy Core

**Goal.** Credits exist and are accounted for exactly. Players can place, match and cancel orders
in a shared order book per resource, with goods and credits held safely while orders are open.

**Rationale.** This is the centre of the vision and the part where a bug creates or destroys
value. It is built as a pure matching engine plus a double-entry ledger, each with invariants that
tests can state, before any NPC or screen is added. With two test players the market is already
complete at the end of this phase.

**Lanes.**

| Lane | Items               | Notes                                                             |
| ---- | ------------------- | ----------------------------------------------------------------- |
| A    | P6-01               | ADRs first.                                                       |
| B    | P6-03               | Pure domain. Can start once P1-02 is merged.                      |
| C    | P6-02, P6-04, P6-06 | Persistence, in this order. Each has a migration.                 |
| D    | P6-05, then P6-08   | API. P6-05 writes to the delivery inbox, so it comes after P6-06. |
| E    | P6-07               | Trading Hub. After P6-05.                                         |
| F    | P6-09               | Last.                                                             |

How value moves, so that no transaction ever touches another player's station:

- A resting sell order holds its goods itself. They leave the seller's inventory when the order is
  placed and sit in escrow on the order row.
- A resting buy order holds its credits in a market escrow account in the ledger.
- When a trade happens, credits are posted to the ledger at once for both sides. Accounts are not
  stations, so this needs no station lock.
- The taker's goods go straight into the taker's station, which is already locked.
- Goods owed to the owner of a resting buy order go to that station's delivery inbox and are
  applied at its next settle.

Lock order for every market transaction: own station row, then the resource book (advisory lock),
then account rows in ascending account id. NPC quote refreshes take no station lock and follow the
same order from the book onward.

### P6-01 ADRs: currency, ledger, market, delivery

- **Scope:** ADR-0008 currency and ledger (D8), including which accounts may be negative.
  ADR-0009 market mechanism, geography and delivery (D9, D10, D11): matching rules, price tick,
  fees, the escrow model and lock order described above, and the rule that trading limits apply to
  resting orders only (D13), so price-time priority holds for every incoming order. ADR-0009 must
  also define how a delivery is applied on time while the receiver is away: the trade cannot write
  the receiver's wake row, because that needs the receiver's station lock (ADR-0003).
- **Files:** `docs/adr/0008-*.md`, `docs/adr/0009-*.md`, GDD section 9 rewritten.
- **Acceptance:** Accepted ADRs. ADR-0009 walks through one trade between two players and one
  against an NPC, naming each lock and each row written, and states when the delivery of the first
  trade is applied if the receiver does not log in. GDD describes the market a player will
  see.
- **Depends on:** P0-07, P1-01. **Lane:** A.

### P6-02 Wallet and double-entry ledger

- **Scope:** Tables `accounts` and `ledger_entries` (append-only, grouped by transaction, each
  transaction sums to zero). Account kinds: player wallet, market escrow, fees, and NPC source
  (Mars, Moon). Each account stores its balance, updated with the entries under a row lock taken
  in ascending account id. A check constraint keeps every balance at or above zero except for NPC
  source accounts. A `Ledger` port with `post(transaction)`. A new player gets a wallet and
  starting credits from config, paid from an NPC source account so the ledger still sums to zero.
  The world bootstrap (`P0-11`) creates the system accounts. Read routes `GET /v1/wallet` and
  `GET /v1/wallet/entries`.
- **Files:** `db/schema.ts`, migration, `packages/domain/src/ledger/**`, `infra/ledger.ts`,
  `scripts/worldBootstrap.ts`, new `routes/wallet.routes.ts`, contracts,
  `gameconfig/new-station.json`.
- **Acceptance:** Property test: any sequence of posts keeps the global sum at zero, every stored
  balance equal to the sum of its entries, and no player, escrow or fees balance below zero. A
  database constraint or trigger rejects an unbalanced transaction. Concurrency test: transfers
  between the same accounts in opposite directions do not deadlock. Players created before this
  item have no wallet (section 3.8). `docs/database.md` and `docs/route.md` updated.
- **Depends on:** P6-01, P1-09, P0-11. **Lane:** C.

### P6-03 Matching engine in the domain

- **Scope:** Pure `matchOrder(book, incoming)` returning trades and book changes. Limit orders,
  immediate-or-cancel, price-time priority, partial fills, execution at the resting price,
  self-trade prevention, integer prices and quantities. The engine knows nothing about who may
  rest an order. That check happens before it is called.
- **Files:** `packages/domain/src/market/**`.
- **Acceptance:** Example tests for each rule. Property tests: the book is never crossed after a
  match; traded quantity is conserved; the taker never gets a worse price than its limit; an
  incoming order always trades with the best-priced resting order, and with the oldest at equal
  price, whoever owns it.
- **Depends on:** P1-02. **Lane:** B.

### P6-04 Orders, trades and escrow

- **Scope:** Tables `market_orders` and `market_trades`. Escrow as described above: placing a sell
  order debits the goods from the station inventory and records them on the order row
  (`escrow_quantity`); placing a buy order posts the credits to the market escrow account.
  Nothing is "reserved" on an inventory row, so matching never reads or locks another player's
  inventory. Matching for one resource is serialised with a transaction-level advisory lock.
- **Files:** `db/schema.ts`, migration, `infra/market.repository.ts`, station repository.
- **Acceptance:** Repository tests. Check constraints keep `escrow_quantity` between zero and the
  order quantity. A test shows goods are neither lost nor duplicated across place, partial fill
  and cancel. `docs/database.md` updated.
- **Depends on:** P6-02, P6-03. **Lane:** C.

### P6-06 Delivery inbox

- **Scope:** Table `station_deliveries`, for goods only. A row is written when a resting buy order
  fills, and `simulateStation` applies it at the next settle of that station, with a journal entry
  per fill batch. Credits never pass through the inbox: they are in the ledger when the trade
  happens. This item delivers the table, the repository functions and the settle step. `P6-05`
  writes the rows.
- **Files:** `db/schema.ts`, migration, station repository, `simulate.ts`, journal registry.
- **Acceptance:** Tests with rows inserted by the test: goods appear on the first read after the
  delivery time; applying deliveries twice is impossible; deliveries arrive even above storage
  capacity (D7).
- **Depends on:** P6-04. **Lane:** C.

### P6-05 Market use cases and routes

- **Scope:** `POST /v1/market/orders` (with `Idempotency-Key`, `P1-10`),
  `DELETE /v1/market/orders/:id`, `GET /v1/market/orders` (own), `GET /v1/market/:resource/book`
  (aggregated depth), `GET /v1/market/:resource/trades`. Placing an order, in one transaction and
  in the lock order above: settle the own station, move goods or credits into escrow, match, post
  ledger entries for both sides, add the taker's goods to its station, and write delivery rows for
  resting buyers. Cancelling returns the escrow to the owner's station or wallet.
- **Files:** `apps/api/src/application/market/**`, new `routes/market.routes.ts`, contracts.
- **Acceptance:** Route tests for the full life of an order between two players, for each error
  (`insufficient_funds`, `insufficient_inventory`, `order_not_open`) and for a replayed
  idempotency key. Test: a seller who stays offline has the credits in the wallet as soon as the
  trade happens, and a resting buyer who stays offline finds the goods on first read.
  `docs/route.md` updated.
- **Depends on:** P6-06, P1-10. **Lane:** D.

### P6-07 Trading Hub

- **Scope:** Add `trading_hub` to `buildings.json` (commission rate and open-order limit by level).
  Close D13. The right to leave a resting order needs a registered account and a Trading Hub, and
  the hub level sets how many orders may rest at once. A guest, or a player without a hub, can
  only send immediate-or-cancel orders, which match against the best prices in the book whoever
  owns them. Nobody is restricted in whom they trade with. The commission on sales is posted to
  the fees account; without a hub the highest rate applies.
- **Files:** `gameconfig/buildings.json`, `packages/game-config`, market use cases, a
  `TradingHubPanel` stub, building icon entry.
- **Acceptance:** Tests for commission by level, the order limit, and `resting_order_not_allowed`
  for a guest and for a hub-less player. Test: a guest's order fills against a cheaper player
  order before a dearer NPC order. GDD and `gameconfig/README.md` updated.
- **Depends on:** P6-05. **Lane:** E.

### P6-08 Price history

- **Scope:** `GET /v1/market/summary` (last price, 24-hour change and volume per resource) and
  `GET /v1/market/:resource/candles` (bucketed from `market_trades`).
- **Files:** `infra/market.repository.ts`, `routes/market.routes.ts`, contracts.
- **Acceptance:** Tests with a fixed trade set and clock. An index supports the query (checked with
  `EXPLAIN` in the PR description). `docs/route.md` updated.
- **Depends on:** P6-05. **Lane:** D.

### P6-09 Concurrency and invariant suite

- **Scope:** An integration test that fires several hundred random order placements and
  cancellations from parallel clients, across several resources and with station reads in between,
  against real Postgres, then checks all invariants from section 3.2.
- **Files:** `apps/api/src/application/market/market.concurrency.test.ts`, test helpers.
- **Acceptance:** The suite passes repeatedly in CI within a fixed time budget with no deadlock
  error from Postgres. The seed is printed on failure so a run can be reproduced.
- **Depends on:** P6-07. **Lane:** F.

## 13. Phase 7: NPC Liquidity and Market UI

**Goal.** Mars and the Moon keep every resource tradable at prices that respond to what players
do, and players have a market screen that makes those movements readable.

**Rationale.** A player-driven market with few players is empty. NPC quotes solve that and are
also the only way credits enter and leave the economy, so their pricing model decides whether the
economy is stable. The economy harness in this phase is what makes balancing a measured activity.

**Lanes.**

| Lane | Items        | Notes                                                                     |
| ---- | ------------ | ------------------------------------------------------------------------- |
| A    | P7-01, P7-02 | Config and pure domain. Can start after P6-01 and P6-03.                  |
| B    | P7-03, P7-07 | After P6-05 and P7-02. P7-07 also needs P6-07.                            |
| C    | P7-04, P7-05 | Web. After P6-08. Parallel to each other.                                 |
| D    | P7-06        | Harness. Pure domain: needs P7-02 and P4-08, not the API wiring of P7-03. |
| E    | P7-08        | Read model. After P6-06.                                                  |

### P7-01 Market config

- **Scope:** `gameconfig/market.json`: per NPC and resource, a reference price (anchored on
  `base_value_credits`), target stock, elasticity, drift rate per hour, spread, ladder depth and
  price clamps. Mars and the Moon get different appetites (for example, Mars buys advanced
  components at a premium, the Moon supplies water).
- **Files:** `gameconfig/market.json`, `packages/game-config`, `gameconfig/README.md`.
- **Acceptance:** Schema and cross-reference tests. The README no longer says there is no market.
- **Depends on:** P6-01. **Lane:** A.

### P7-02 NPC pricing model and quote policy in the domain

- **Scope:** Pure functions. Pricing: virtual stock drifts toward its target over elapsed time
  (computed lazily, no tick), price is a clamped function of stock against target, and a ladder of
  bids and asks is generated around it. Quote policy: `planNpcQuotes(npcState, ownOrders, now)`
  decides whether an NPC's quotes are stale and returns the orders to cancel and to place, and
  `applyNpcFill(npcState, trade)` moves the virtual stock. The whole NPC behaviour is in the
  domain, so the API and the harness of `P7-06` run the same code.
- **Files:** `packages/domain/src/market/npc/**`.
- **Acceptance:** Property tests: price falls as stock rises; price stays in its clamps; stock
  converges to target; across both NPCs the best ask is never below the best bid, so there is no
  free round trip; planning twice at the same instant returns no change. A domain test runs the
  policy with `matchOrder` on an in-memory book: a large sale lowers the next bid, and the bid
  recovers after simulated hours.
- **Depends on:** P7-01, P6-03. **Lane:** A.

### P7-03 NPC market makers

- **Scope:** Wiring only. NPC quotes are ordinary orders owned by the Mars and Moon accounts. The
  application layer loads the NPC state, calls the policy of `P7-02` and saves the result: after
  each fill, when a book is read and found stale, and on a market-scoped wake event. It contains
  no pricing or refresh rule of its own. Add table `npc_market_state` (virtual stock and last
  update per NPC and resource). The world bootstrap seeds it and places the first quotes. NPC
  accounts are the documented source and sink of credits.
- **Files:** `apps/api/src/application/market/npc-quotes.ts`, new handler, market repository,
  `db/schema.ts`, migration, `scripts/worldBootstrap.ts`.
- **Acceptance:** Integration tests: a bootstrapped world has quotes for every resource; a large
  sale lowers the next bid; after simulated hours the bid recovers; the ledger stays balanced. A
  lint rule or review check confirms `npc-quotes.ts` imports its decisions from the domain.
  `docs/architecture.md` gains a market section and `docs/database.md` the new table.
- **Depends on:** P7-02, P6-05, P1-04. **Lane:** B.

### P7-04 Market page

- **Scope:** Route `/market` with a resource list (last price, change), depth ladder, price chart
  drawn on canvas, order form with fee and escrow preview, own open orders and recent trades.
  Data comes through a `useMarketFeed` hook that polls while the page is visible (D12).
- **Files:** `apps/web/src/pages/MarketPage.tsx`, `pages/market/**`, `features/market/*`, `App.tsx`,
  `StationLayout.tsx` navigation.
- **Acceptance:** Component and hook tests (polling stops when hidden). `docs/route.md` and
  `docs/web_architecture.md` updated. Empty, loading and error states exist.
- **Depends on:** P6-08. **Lane:** C.

### P7-05 Wallet and Trading Hub in the station UI

- **Scope:** Credit balance in the shell header, ledger list on the account or wallet view, a real
  `TradingHubPanel` (commission, order slots, link to the market) and a "sell" shortcut from the
  storage panel.
- **Files:** `StationLayout.tsx`, `StoragePanel.tsx`, `TradingHubPanel.tsx`, `features/wallet/*`.
- **Acceptance:** Component tests. Balance updates after an order without a full reload.
- **Depends on:** P6-07. **Lane:** C.

### P7-06 Economy simulation harness

- **Scope:** A headless program that runs scripted bot players (miner, refiner, trader) through
  the domain and an in-memory market for simulated days and reports prices, money supply and
  wealth distribution. It uses `simulateStation`, `matchOrder` and the NPC pricing and quote
  policy of `P7-02` directly, so it exercises the rules that production runs and needs no
  database. A short run is a CI test; a long run is a script.
- **Files:** `packages/domain/test/harness/**`, `package.json` script `economy:simulate`.
- **Acceptance:** CI test asserts prices stay in their clamps and the money supply per player stays
  within a stated band over 7 simulated days. The report format is documented.
- **Depends on:** P7-02, P4-08. **Lane:** D.

### P7-07 Market abuse guards

- **Scope:** Add a price band around the NPC reference price that every player order must fall
  in, an order size cap and a rate limit on order placement. Together with the resting-order rule
  of `P6-07` (D13), the band is what bounds wealth transfer between accounts: a throwaway account
  cannot rest an order, and when it takes one, the price cannot be far from the reference.
- **Files:** market use cases, `gameconfig/market.json`, `packages/game-config`.
- **Acceptance:** Tests for each refusal. Test: the most a taker can transfer to a chosen
  counterparty in one order is the band width times the size cap. An ADR records the threat
  (wealth transfer between accounts) and what is and is not prevented.
- **Depends on:** P7-03, P6-07. **Lane:** B.

### P7-08 Leaderboard

- **Scope:** `GET /v1/leaderboard` ranks players by net worth (credits plus inventory at reference
  prices plus building costs). A simple page shows it. This is the indirect competition of GDD
  section 10.2.
- **Files:** new `routes/leaderboard.routes.ts`, a read-model query, a web page.
- **Acceptance:** Tests with a fixed data set. Result is cached for a short, configured time.
- **Depends on:** P6-06. **Lane:** E.

## 14. Phase 8: MVP Polish and Release

**Goal.** A new player understands the loop in the first session, a returning player sees what
happened, and the project can be deployed and shown.

**Rationale.** The systems are complete after Phase 7. What is missing is the first five minutes,
the return visit, and the proof (end-to-end tests, security, deployment, documents) that makes
this a finished portfolio piece.

**Lanes.** All items are independent of each other unless listed. `P8-08` and `P8-09` come last.

| Lane | Items        | Notes                        |
| ---- | ------------ | ---------------------------- |
| A    | P8-01, P8-02 | Player experience.           |
| B    | P8-03        | Web quality.                 |
| C    | P8-04        | End-to-end tests.            |
| D    | P8-05, P8-06 | Operations and security.     |
| E    | P8-07        | Deployment. After P8-05.     |
| F    | P8-08, P8-09 | Final balance and documents. |
| G    | P8-10        | Optional.                    |

### P8-01 Guided first session

- **Scope:** A config-driven objective list (send a rig, build a refinery, refine plates, sell to
  Mars) shown in the shell and completed from journal events. No blocking tutorial.
- **Files:** `gameconfig/objectives.json`, `packages/game-config`, a small objectives read model,
  a web component.
- **Acceptance:** Tests for completion detection. A new player can finish the list using only what
  the UI shows.
- **Depends on:** P7-04. **Lane:** A.

### P8-02 "While you were away" summary

- **Scope:** On the first load after an absence, summarise journal entries since the last visit:
  resources gained, items produced, orders filled, warnings.
- **Files:** `services/journal.service.ts` (aggregate query), contracts, web shell.
- **Acceptance:** Tests with a fixed journal set. Shown once per return.
- **Depends on:** P6-05, P5-09. **Lane:** A.

### P8-03 Web resilience and accessibility

- **Scope:** Error boundaries per route, consistent loading and empty states, keyboard access to
  panels and forms, readable contrast, and a layout that works on a laptop and a tablet.
- **Files:** `apps/web/src/App.tsx`, `components/*`, panels.
- **Acceptance:** Automated axe checks on each page in component tests. Manual checklist recorded
  in the PR.
- **Depends on:** P7-05. **Lane:** B.

### P8-04 End-to-end golden path

- **Scope:** Playwright against the Compose stack: start, mine, refine, sell to Mars, see credits.
  Time is controlled as follows. The `Clock` adapter gains an offset that
  `POST /v1/test/clock/advance` increases. The route and the offset exist only when
  `TEST_CLOCK_ENABLED=true`, and config refuses that flag in production. The offset lives in the
  memory of one process, so the end-to-end Compose profile runs the API with
  `RUN_WORKER_IN_PROCESS=true` and no separate worker service: API and agent then share one clock.
  The two-process topology keeps its own coverage in the integration test of `P1-08`. The browser
  keeps real time, so the spec reloads the page after each advance. The profile runs the `migrate`
  and `bootstrap` services of `P0-11` first, so the belt, the system accounts and the NPC quotes
  exist before the first test.
- **Files:** `e2e/**`, CI workflow, `docker-compose.yml` (e2e profile), `apps/api/src/config.ts`,
  the clock adapter, new `routes/test-clock.routes.ts`.
- **Acceptance:** The spec runs in CI in a few minutes from an empty volume and is stable over
  repeated runs. Config tests: the flag is refused in production, and the route is absent without
  it.
- **Depends on:** P7-04, P0-11. **Lane:** C.

### P8-05 Observability

- **Scope:** Request ids in logs, structured event logs, and a metrics endpoint with event lag,
  failed events, settle duration and order throughput. `/ready` also checks the migration version.
- **Files:** `server.ts`, `routes/health.routes.ts`, worker, `README.md`.
- **Acceptance:** Tests for the readiness cases. Metrics are documented.
- **Depends on:** P1-08. **Lane:** D.

### P8-06 Security pass

- **Scope:** Security headers, origin check on state-changing routes, session rotation on login
  and upgrade, cleanup of abandoned guests, password rules, rate limits on all write routes, and
  `npm audit` in CI.
- **Files:** `server.ts`, `services/auth.service.ts`, `services/session.service.ts`, CI workflow.
- **Acceptance:** Tests for each control. A short `docs/security.md` lists threats and controls.
- **Depends on:** P0-11. **Lane:** D.

### P8-07 Deployment

- **Scope:** A documented production setup (API, worker, static web, Postgres), migrations and the
  idempotent world bootstrap on every release, a release workflow that builds images from a tag,
  and a backup note. From this item on, migrations preserve player data (section 3.8).
- **Files:** `.github/workflows/release.yml`, deployment files, `docs/deployment.md`.
- **Acceptance:** A tagged release produces images. The deployed stack passes the end-to-end spec.
- **Depends on:** P8-05, P8-04. **Lane:** E.

### P8-08 Balance pass and config freeze

- **Scope:** Use the harness and scenarios to tune costs, cycle times and NPC parameters toward
  the pacing targets (sessions of 5 to 15 minutes, first sale within the first session).
- **Files:** `gameconfig/*.json`, scenario tests, `gameconfig/README.md`.
- **Acceptance:** All scenarios and the harness test pass. Targets and results are written down.
- **Depends on:** P7-06, P8-01. **Lane:** F.

### P8-09 Final documentation

- **Scope:** README with screenshots, an architecture diagram and a five-minute tour; an ADR
  index; `CONTRIBUTING.md`; final review of every file in `docs/` against the code; GDD marked
  with what the MVP implements.
- **Files:** `README.md`, `docs/**`, `AGENT.md`, `CONTRIBUTING.md`.
- **Acceptance:** A reader new to the project can run it, play the loop and find the reason for
  each major decision.
- **Depends on:** all other items. **Lane:** F.

### P8-10 Optional: push updates with Server-Sent Events

- **Scope:** One SSE stream per session for journal entries and market summaries, fed by Postgres
  `LISTEN/NOTIFY`. The existing polling stays as the fallback. Cut this item if time is short.
- **Files:** new `routes/stream.routes.ts`, `useMarketFeed`, `JournalNotificationsProvider.tsx`.
- **Acceptance:** Tests for reconnect and fallback. An ADR records the choice (D12).
- **Depends on:** P7-04. **Lane:** G.

## 15. Post-MVP and Out of Scope

Not in the MVP. Listed so that scope questions have a written answer.

| Topic                                       | Why it waits                                                                                    |
| ------------------------------------------- | ----------------------------------------------------------------------------------------------- |
| Combat, sabotage, theft, any PvP loss       | Excluded by the GDD for good, not only for the MVP.                                             |
| Accumulating heat with factory shutdown     | Option (b) of D6. Possible later on the same kernel.                                            |
| Rig wear and rig tiers                      | GDD section 5.1. Needs a maintenance loop that the MVP does not have.                           |
| Crew mood                                   | Named in GDD section 7.1 with no rules yet.                                                     |
| Automation rules and priorities             | GDD pillar 2.2 and progression track. The MVP has one blueprint per factory and no rule editor. |
| Freight time and regional exchanges         | Options (b) of D10 and D11.                                                                     |
| Contracts, direct trades, alliances         | The order book covers indirect trade. Direct deals add abuse surface.                           |
| Market orders beyond limit and IOC          | Stop orders, recurring orders and trade bots.                                                   |
| Reputation and station identity             | GDD section 11. Needs a season of market data to mean anything.                                 |
| Multiple stations per player, expansion     | Changes the one-station assumption in schema and UI.                                            |
| Research or technology tree                 | Not in the GDD.                                                                                 |
| Seasons, universe resets, several universes | Operations features for a live game.                                                            |
| Premium currency or any monetisation        | Excluded by D8.                                                                                 |
| Chat and social features                    | Moderation cost.                                                                                |
| Email or browser push notifications         | Polling and the away summary cover the MVP.                                                     |
| Mobile-first layout or native apps          | The canvas scenes target desktop and tablet.                                                    |
| Localisation                                | English only.                                                                                   |
| Redis, message brokers, read replicas       | Postgres is enough at MVP scale. `AGENT.md` already defers Redis.                               |
| Admin console and live balancing tools      | Config changes ship through pull requests.                                                      |
| Animated or generated art beyond icons      | The asset scripts stay as they are.                                                             |
