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
free number in its phase. An item that is dropped is retired and its id is not reused. The number
therefore does not give the build order. The lane table of each phase and the "Depends on" line of
each item do.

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
| The world has no bootstrap. The belt exists only after someone runs `npm run asteroids:generate` by hand. Compose does not run it, and nothing seeds the trading hubs, the weekly contracts and the system accounts a market needs.                               | `package.json`, `docker-compose.yml`, `scripts/generateAsteroids.ts`                                             |
| Nothing brings credits into the game over time, and nothing takes finished goods out of it. The GDD names Mars and the Moon as traders and gives them no demand, so advanced components have no buyer who uses them up.                                           | GDD sections 2.4 and 9.1, no contract config in `gameconfig/`                                                    |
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
| Events have no retry count, backoff or dead-letter state. An event whose handler throws is retried on every poll forever. Events without a station id are deleted as invalid, so world events are not possible.                                                                                                                                                                                                                                                                                                          | `domain-events.service.ts`, `domain-events-agent.service.ts`                                                                                              |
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
14. See the trading hubs on the map. Each hub lists the commodities it trades, with an estimate of
    its buying and selling price for each, its stock against its target and its maximum, and how
    long a cargo trip from the player's station takes.
15. Build a Trade Dock and send a freighter to a hub to sell goods, to bring goods back, or both.
    Before confirming, see a quote for the exact quantities: total price, commission, arrival and
    return times. The price is fixed when the trip is confirmed, and it is never worse than the
    limit the player accepted. Sale proceeds arrive when the freighter reaches the hub, and bought
    goods when it is back.
16. See prices move: a sale lowers that hub's price for everyone as soon as the freighter is
    committed, a purchase raises it, and a larger quantity gets a worse average price. A price
    moves only when somebody trades. A hub stops buying a commodity when its stock is full and
    stops selling it when its stock is empty. Prices differ from hub to hub, so carrying goods to
    the right hub pays.
17. See current price, 24-hour change, stock level and a price history chart per hub and
    commodity.
18. Pay a commission on sales that falls as the Trade Dock level rises.

**Delivery contracts**

Contracts are late game. A new player is steered to station upgrades and is not shown contracts,
and none of the criteria above depends on them. The three below hold for a player whose Trade Dock
has reached the level that opens contracts.

19. See the delivery contracts that Mars and the Moon open every week: the advanced material each
    one asks for, the reward per unit, the demand, how much all players together have delivered, the
    player's own contribution, and when the week ends. A contract is the same for every player, and
    it is large: all players together need most of the week to fill it. Its reward and its demand
    do not change during the week.
20. Add a delivery to a freighter trip to the hub that issued the contract. The delivery counts
    toward the shared demand as soon as the freighter is committed, and the goods are used up. The
    reward reaches the wallet when the freighter arrives, also when the week has ended in the
    meantime. A player may deliver as much as the demand has left. A delivery that would exceed it
    is refused, with the largest quantity that fits.
21. See a leaderboard for each contract that ranks the players by what they delivered, and the
    contracts and leaderboards of past weeks. See how this week's contract follows last week's: a
    contract that was not filled comes back smaller and pays more per unit, and a contract that was
    filled early comes back larger and pays less.

**Persistence and pacing**

22. Close the browser, return hours later, and find construction, mining, production and freighter
    trips all applied as if the player had been online, with a "while you were away" summary.
23. Get the same result whether or not the background worker was running during the absence. This
    includes mining, trading and deliveries: what a rig brings back is fixed when it launches,
    and what a freighter earns or brings back is fixed when it is committed.

**Quality bar**

24. CI is green on every merge: format, lint, typecheck, unit, integration (real Postgres), and one
    end-to-end golden path.
25. Every document in `docs/` describes the code as merged.

### 2.2 Scope Limits Inside the MVP

- One station per player, one shared universe, one currency.
- One construction or upgrade at a time per station.
- One active blueprint per factory building.
- All trade is between a player and an NPC hub. Players do not trade with each other.
- A committed trip cannot be recalled, and a trip goes to one hub.
- Contracts ask for advanced materials only, a contract belongs to one hub and one week, and a rank
  on a contract leaderboard gives no reward. A contract has no limit per player, no tier and no
  threshold: the leaderboard is all there is. Contracts open at a Trade Dock level and are not part
  of the first session.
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
| Domain unit | Vitest, fast-check          | Formulas, simulation, hub pricing, contract rules. Property tests for invariants.                | Written before the adapter or UI that uses it. No database.         |
| Integration | Vitest, real Postgres       | Repositories, use cases, routes through `app.inject`, concurrency.                               | Uses the injected clock. Never sleeps on real time.                 |
| Web         | Vitest, Testing Library     | Hooks, panels, pages against mocked contract responses.                                          | Fixtures are built from `packages/contracts` schemas.               |
| End to end  | Playwright (from Phase 8)   | One golden path against the Compose stack with a controllable test clock (mechanism in `P8-04`). | Kept small. One spec per MVP loop.                                  |
| Scenario    | Vitest in `packages/domain` | Scripted play sessions and the economy harness that guard balancing.                             | Config changes that break a scenario must update it in the same PR. |

Invariants that must hold in property tests once the related phase lands:

- Settling a station from `a` to `c` equals settling from `a` to `b` and then from `b` to `c`.
- Settling twice to the same instant changes nothing.
- Resources are conserved: inputs consumed equal cycles times recipe inputs.
- The ledger sums to zero across all accounts for every transaction.
- No station inventory, wallet balance or transit balance is ever negative. No hub stock is ever
  negative, and no sale raises a hub stock above its `max_stock`. The system accounts (one per hub,
  one contract account per issuing hub, and the treasury) are exempt: their balance may go below
  zero, and it measures the net credits paid out to players.
- A hub stock is a whole number. It equals its seeded value plus the units players sold to the
  hub minus the units they bought from it, and it does not change with time.
- A trade cut into parts never gives the player a better total than the single trade, however
  long the player waits between the parts, as long as nobody else trades in between. It differs
  from the single trade by at most one credit per extra part (`P6-11` states the one rounding
  case this allows for).
- At one hub that starts at target stock, no sequence of trades gains more credits than
  `base_price` times the net units delivered. A round trip gains nothing. All players together
  never gain more from one hub commodity than the bound of section 12, point 2, which follows
  from `max_stock`.
- Every ledger entry kind has exactly one tag: faucet, sink or transfer. At every instant the money
  supply (the sum of all wallet and transit balances) equals the sum of the faucet entries minus the
  sum of the sink entries, and transfer entries leave it unchanged.
- For every contract, `committed_units` equals the sum of its contributions and of its delivery
  lines, never exceeds `demand_units`, and does not change after `closes_at`. The credits paid for a
  contract equal `committed_units` times `reward_per_unit` exactly and never exceed its
  `budget_credits`. `reward_per_unit` and `demand_units` never change after the row is created.
- Every `reward_per_unit` lies in the price range of its template. From one contract of a template
  to the next, the reward changes by at most the factor `max_step_permille / 1000`, up or down. It
  does not fall after a contract that was not filled and does not rise after one that was.
- The credits the contracts issue in a week never exceed the sum of that week's `budget_credits`.
- A hub trade creates and removes no unit of any resource. A delivery removes exactly the units
  delivered: they leave an inventory and enter no stock.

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

On 2026-12-14 the owner reviewed the roadmap and replaced the order-book market with NPC trading
hubs on the map. That decides D9, D10 and D11, which are rewritten below. The same day the owner
answered the questions that the hub design had left open. That decides D13, D20 and D21, and it
replaces the price bounds of the first design with a `max_stock` per commodity. D19 and D22 are
choices the owner's design leaves open; each has a recommended default that follows from it. The
full design is in section 12 ("Hub market design"). The owner's answers and the questions that
remain are listed below the table.

Later on 2026-12-14 the owner decided where credits come from and where goods go: Mars and the Moon
open weekly delivery contracts for advanced materials, shared by all players, with a participation
leaderboard. That decided D23, D24 and D25. In a follow-up the same day the owner decided how a
contract is sized and paid (D27), that the MVP has a leaderboard and no limit per player (D25, D28),
and that contracts are late game (D30). D26 and D29, and the numbers and formulas inside D27 and
D30, are recommended defaults. The design is in section 12 ("Delivery contracts design"), and the
owner's words are quoted below the table.

The "GDD" column says whether the default changes the game design as written in
`docs/beltwork_game_design_document.md`: "changes" means it contradicts or replaces a statement
there, "adds" means it fixes a rule the GDD leaves open, "no" means it is an engineering choice.

| Id  | Decision                                 | Options                                                                                                                                                                                                                                                                        | Recommended default                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  | GDD                                                                                                         | Decide before                                                                   |
| --- | ---------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------- |
| D1  | Simulation model                         | (a) Keep tick-less, event-driven catch-up. (b) Scheduled global tick.                                                                                                                                                                                                          | (a). Keep it and finish it: a pure `simulateStation(state, from, to)` runs on every request and on wake events, and handlers use the event due time. A global tick would cost more, scale worse and discard working code.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            | no                                                                                                          | Decided. Recorded in ADR-0001 (`P0-07`).                                        |
| D2  | Station locking                          | (a) Row lock on `stations` inside the transaction. (b) Lease rows in `simulation_locks`. (c) Postgres advisory locks.                                                                                                                                                          | (a). The lock is `SELECT ... FOR NO KEY UPDATE` on the station row, so an insert that references the station does not wait for it. One mechanism for commands and events. Drop `simulation_locks`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   | no                                                                                                          | P1-05                                                                           |
| D3  | Quantity representation                  | (a) Integers everywhere. (b) Keep `numeric(20,4)`.                                                                                                                                                                                                                             | (a). Stored amounts, mining cargo and blueprint amounts are whole units. Two things are fractional and each carries a remainder so that nothing is lost and settling stays split-invariant: continuous consumption (reactor water at 0.05 per second, life support at 0.03) keeps one remainder per station and resource, and refinery efficiency keeps one remainder per job.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       | no                                                                                                          | P1-09                                                                           |
| D4  | Construction queue                       | (a) One job per station. (b) One per building. (c) Queue with slots.                                                                                                                                                                                                           | (a), as in OGame. It makes the build order a real choice. A second slot can come later as an upgrade.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                | adds                                                                                                        | Phase 2                                                                         |
| D5  | Station level                            | (a) Remove the concept. (b) Derive it from building levels. (c) Add a "station core" building.                                                                                                                                                                                 | (a) for MVP. Caps come from `max_level`, `buildings_required` and the life support gate. Remove `station_level_min` from config and the sentence from the GDD.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       | changes (section 7.3 caps buildings by station level)                                                       | Phase 2                                                                         |
| D6  | Power and heat model                     | (a) Steady-state throttle: factories slow down by `min(1, supply / demand)`. (b) Heat accumulates over time and factories stop at a threshold.                                                                                                                                 | (a). It is tick-less by nature, easy to explain in the UI and never punishes an absent player. Option (b) can be added later on the same kernel.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     | changes (section 7.3 says factories stop when the station overheats)                                        | Phase 4                                                                         |
| D7  | Storage overflow                         | (a) Soft cap: deliveries always arrive, but factories and new launches pause above capacity. (b) Hard cap with loss. (c) Hard cap with waiting rigs.                                                                                                                           | (a). Nothing is ever lost, which keeps the no-loss pillar, and the rule is one comparison.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           | adds                                                                                                        | Phase 4                                                                         |
| D8  | Currency model                           | (a) One soft currency, integer credits, double-entry ledger. (b) Barter only. (c) Soft plus premium currency.                                                                                                                                                                  | (a). Credits move only through hub trades, the commission on them, contract rewards (D23) and the starting grant, all against system accounts. Every ledger entry kind is tagged as a faucet, a sink or a transfer, so the money supply and what feeds and drains it can be measured from the ledger. A hub is not a renewable source of credits: what it can pay out in total is bounded by its `max_stock`, and it takes back more than it paid when players buy the goods again (the spread, which is a sink). The renewable source of credits is the delivery contracts of D23. No premium currency.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             | adds                                                                                                        | Phase 6                                                                         |
| D9  | Market mechanism                         | (a) Central limit order book between players. (b) NPC hubs that each price their commodities from a curve of their own stock. (c) Order book where NPCs quote from a price curve.                                                                                              | (b). Decided by the owner on 2026-12-14; it replaces the earlier default (c). Each hub is an automated NPC market, as in Guild Wars 1. Per commodity it stores `stock`, `target_stock`, `base_price`, `elasticity` and `spread`, plus a `max_stock` (the hub stops buying at `max_stock` and stops selling at zero), and its spot price is `base_price * e^(elasticity * (1 - stock / target_stock))`. A trade pays the integral of that curve over its stock change, so volume moves the price and splitting a trade gains nothing. Every trade is between one player and one hub. Players do not trade with each other.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            | changes (section 9.1 describes one open market shared by players and NPC traders)                           | Decided. Recorded in ADR-0009 (`P6-01`).                                        |
| D10 | Market geography                         | (a) One global exchange. (b) Several hubs on the map, each with its own commodity list, stock and prices.                                                                                                                                                                      | (b). Decided by the owner on 2026-12-14. Hubs are fixed map entities from config. Each declares the commodities it trades with its own parameters, so one commodity has a different price at each hub, and choosing where to haul is the trading game. Mars and the Moon are the operators of the hubs.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              | adds                                                                                                        | Decided. Recorded in ADR-0009 (`P6-01`).                                        |
| D11 | Delivery of traded goods                 | (a) Instant. (b) A cargo trip whose duration depends on the distance.                                                                                                                                                                                                          | (b). Decided by the owner on 2026-12-14: buying and selling both need a cargo trip between the station and the hub. Recommended detail: the player gives at commit and receives on delivery. Sold goods leave the station at commit and the proceeds reach the wallet when the freighter reaches the hub. A purchase is paid at commit and the goods reach the station when the freighter is back. No trade delivers into another player's station, so there is no delivery inbox.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   | adds                                                                                                        | Decided. Recorded in ADR-0009 (`P6-01`).                                        |
| D12 | Real-time transport                      | (a) Polling plus due-time refresh. (b) Server-Sent Events. (c) WebSocket.                                                                                                                                                                                                      | (a) for MVP, behind a `useMarketFeed` hook so the transport can change. If push is added, use (b) with Postgres `LISTEN/NOTIFY`. The server only sends, so WebSocket adds cost without benefit. This is the optional item `P8-10`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   | no                                                                                                          | Phase 7                                                                         |
| D13 | Guest accounts and trading               | (a) Guests trade like anyone. (b) Guests can sell but not buy. (c) Guests cannot trade.                                                                                                                                                                                        | (a). Decided by the owner on 2026-12-14: guests can trade. A trade is only ever against a hub's price curve, so there is no resting order to park for an accomplice and no counterparty to favour. Moving value between two accounts through a hub costs the spread and happens in the open. It keeps the frictionless start: a guest can make a first sale in the first session.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    | adds                                                                                                        | Decided. Recorded in ADR-0009 (`P6-01`).                                        |
| D14 | Bootstrap of a new station               | (a) Pre-built core buildings. (b) Larger starting kit, nothing built.                                                                                                                                                                                                          | (a). Reactor, storage, scanner and mining docks at level 1. The scanner is included because the docks require it. The first session starts with a rig to send, not with a wait.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      | adds                                                                                                        | P2-07                                                                           |
| D15 | When a mining outcome is fixed           | (a) At launch: the rig reserves its haul on the asteroid when it leaves. (b) At arrival and completion, as today: one miner per asteroid, and the haul is whatever is left.                                                                                                    | (a). The outcome is then known from the station's own data, so settling late or with the worker stopped gives the same result, and a rig never arrives to find the rock taken. The asteroid's remaining units drop at launch. A recall returns the part not yet mined. The one-miner-per-asteroid rule is replaced by "an asteroid accepts rigs until its unreserved units reach zero".                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              | changes (several rigs may work one asteroid; a rival's launch, not arrival, is what a player competes with) | P5-08                                                                           |
| D16 | Existing data before release             | (a) Wipe development databases when a change needs it. (b) Backfill every new concept for existing rows.                                                                                                                                                                       | (a) until the first public deployment, then (b). See section 3.8. Choose (b) from the start only if a database with players to keep already exists.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  | no                                                                                                          | P1-09                                                                           |
| D17 | Reactor and life support without water   | (a) As configured: constant burn, no output when dry. (b) Burn only in proportion to load. (c) Constant burn, with a baseline output that needs no water.                                                                                                                      | (c). A dry reactor still supplies a configured baseline that covers idle draw, the mining docks and one rig, so a player who was away never returns to a station that cannot recover. Water buys the output above the baseline. Dry life support holds factories at the efficiency floor and stops nothing. The burn rates are retuned in `P4-08`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   | changes (section 7.3: the reactor and life support consume water with no stated fallback)                   | P4-01                                                                           |
| D18 | What the scanner level gives             | (a) Scan range grows with level. (b) As in config: longer discovery list and a higher chance of rare asteroids.                                                                                                                                                                | (a). The belt is a shared map, not a per-player discovery list, so list size and rare chance have nothing to act on. Delete `asteroid_list_size`, `rare_asteroid_chance` and the `scanner_integration` block.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        | changes (section 7.3 says "level up: rare asteroid")                                                        | P5-03                                                                           |
| D19 | When the price of a trade is fixed       | (a) At commit: the hub's stock moves when the freighter is committed, so it always counts cargo in transit, and the price is final. (b) On arrival at the hub.                                                                                                                 | (a). It follows from the owner's requirement of 2026-12-14 that stock counts cargo in transit and that a transaction is priced consistently, and it is the trading counterpart of D15. The player knows the result before the freighter leaves, and nobody can move the price between commit and arrival. The price shown before commit is an estimate. The commit computes it again under the hub lock and is refused if it is worse than the limit the player accepted.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            | adds                                                                                                        | P6-01                                                                           |
| D20 | Recalling a committed trip               | (a) Not possible: a commit is final and is undone only by the opposite trade. (b) A recall reverses the trade at its fixed price. (c) A recall is priced as a new trade at the current price.                                                                                  | (a). Decided by the owner on 2026-12-14: no recall on trading. A free recall would let a player move a hub's price with cargo that never arrives. A mistake is undone by the opposite trade. Nothing is lost by a final commit: its outcome is the one the player confirmed, and no other player can change it.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      | adds                                                                                                        | Decided. Recorded in ADR-0009 (`P6-01`).                                        |
| D21 | Hub stock over time                      | (a) Exponential return to `target_stock` with a half-life per commodity, a closed form of the elapsed time. (b) A constant drift per hour. (c) No drift: only trades move the stock.                                                                                           | (c). Decided by the owner on 2026-12-14: no reversion and no drift, so that volumes are consistent. Hub stock changes only through player trades: every unit in a hub's stock was seeded or sold to it by a player, and every unit a player buys leaves it. A price moves only when somebody trades. It replaces the earlier default (a).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            | adds                                                                                                        | Decided. Recorded in ADR-0009 (`P6-01`).                                        |
| D22 | Station building for trade               | (a) A building is required to trade, provides the freighters and sets the commission. (b) No building: every station has one freighter.                                                                                                                                        | (a). It is the building the GDD calls "Trading hub", renamed Trade Dock so that "hub" always means the map entity. Its level raises the number of freighters and lowers the commission. It is not in the pre-built core (D14), and its first level is cheap enough for the first session.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            | changes (section 7.3 names the building "Trading hub" and says it sells on the market)                      | P6-07                                                                           |
| D23 | Source of credits and sink of goods      | (a) Hub stock that drifts back to its target (rejected with D21). (b) NPC delivery contracts that pay credits for goods and use the goods up. (c) Nothing: the starting grant only.                                                                                            | (b). Decided by the owner on 2026-12-14: deliveries to Mars and the Moon are both the item sink and the money faucet. They ask for advanced materials and are requested weekly. Recommended detail: "advanced materials" are the resources tagged `advanced_component` (today `rig_kits` and `station_parts`); a week runs from Monday 00:00 UTC to the next Monday 00:00 UTC; the reward is paid from a contract account of the issuing hub, a system account that may go below zero; delivered goods enter no stock.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               | adds (section 9.1 names Mars and the Moon as traders and gives them no demand)                              | Decided. Recorded in ADR-0011 (`P6-01`).                                        |
| D24 | Who can fill a contract                  | (a) Each player gets contracts of their own. (b) Contracts are public and shared by all players.                                                                                                                                                                               | (b). Decided by the owner on 2026-12-14: contracts are publicly shared by all players, and everyone can contribute until the demand is reached. A contract has one demand and one progress number, the same for every player.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        | adds                                                                                                        | Decided. Recorded in ADR-0011 (`P6-01`).                                        |
| D25 | Contract leaderboard and perks           | (a) No ranking. (b) A participation leaderboard per contract. (c) A leaderboard whose top ranks earn perks.                                                                                                                                                                    | (b) in the MVP, (c) beyond it. Decided by the owner on 2026-12-14, and confirmed the same day: "keep just a leaderboard for MVP". The MVP ranks the contributors of each contract and keeps every past board, which is the data the perks need. It gives no perk and has no tier and no threshold (section 15). Recommended detail: rank by units delivered; with equal units, the player who reached the total first ranks higher.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  | adds (section 10.2 lists the ways players compete indirectly)                                               | Decided. Recorded in ADR-0011 (`P6-01`).                                        |
| D26 | How a delivery is made and counted       | (a) Instantly, from the station. (b) By a freighter trip to the issuing hub: counted when the freighter is committed, paid when it arrives. (c) By a trip, counted and paid on arrival.                                                                                        | (b). Recommended default. It follows from D11, D19 and D20. A delivery is a line of an ordinary trip to the hub that issued the contract. At commit the goods leave the station and the contract's progress rises, so the progress counts cargo in transit and the demand cannot be oversubscribed. The reward reaches the wallet when the freighter arrives, like sale proceeds. A committed delivery cannot be recalled. With (c), several freighters could aim at the last units and all but one arrive at a filled contract.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     | adds                                                                                                        | P6-01                                                                           |
| D27 | Size and reward of a contract            | (a) A fixed reward per unit and a fixed demand, from config. (b) Balanced automatically from the previous contract of the same hub and resource, with a budget that scales with the daily active players. (c) A price curve, as at a hub. (d) A pool of credits split by rank. | (b). Decided by the owner on 2026-12-14: a contract is a large demand that takes most of the week to complete; a partial contract reduces the amount and increases the value next time; a fulfilled contract increases the amount and reduces the price; the current daily active users multiply the base value. Recommended detail (section 12, point 4): the budget of a contract is `base_budget_credits` (the roadmap's reading of the owner's "base value") times the average number of daily active registered players of the seven days before; the demand is the budget divided by the reward per unit; the reward moves so that the contract is full after about 85 percent of the week, by at most a factor of 1.25 per week and within 1 to 3 times the resource's base value; a contract filled in the last 15 percent of the week is repeated unchanged, which departs from the owner's second rule (question 2 below); at a limit of the price range the reward and the amount stop moving (question 3); the first contract uses a seed from config. Reward and demand are fixed when the contract is created and do not change during the week. No commission is taken on a delivery. | adds                                                                                                        | Decided. The formula and its numbers are recommended defaults. `P6-14`, `P6-15` |
| D28 | Limit per player on a shared contract    | (a) No limit: anyone may deliver up to the demand that is left. (b) A cap per player as a share of the demand. (c) A quota reserved for each player.                                                                                                                           | (a). Decided by the owner on 2026-12-14: the MVP keeps just a leaderboard. The earlier default (b) is withdrawn, with its share cap, its minimum cap and its refusal. One station may deliver most of a contract, and the leaderboard shows it. What limits the effect is the size of the demand: it is sized for all active players and for most of the week (D27), and a contract that is filled early is followed by a larger one. Guests contribute like anyone (D13).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           | adds                                                                                                        | Decided. Recorded in ADR-0011 (`P6-01`).                                        |
| D29 | Demand left at the end of the week       | (a) It lapses. (b) It is carried into the next week. (c) Players are penalised for it.                                                                                                                                                                                         | (a). Recommended default, and what the owner's rule for a partial contract implies (D27): the missing units are dropped, and the next contract of the same hub and resource is smaller and pays more per unit. A contract closes at the week boundary. From then on no delivery to it can be committed. Cargo committed before the boundary already counts and is paid on arrival, also after the boundary. Nobody loses anything when a contract is not filled, so (c) is excluded by the cozy pillars.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             | adds                                                                                                        | P6-14                                                                           |
| D30 | When a station can deliver to a contract | (a) As soon as it has a Trade Dock. (b) From a configured Trade Dock level. (c) From a station or player level.                                                                                                                                                                | (b). Decided by the owner on 2026-12-14: planetary contracts are late game, and a new player should focus on upgrading the station. Recommended detail: a delivery needs a Trade Dock of at least `min_trade_dock_level` (first value 3). The commit already reads that level, so the gate needs no new state. Option (a) is simpler, but the Trade Dock is built in the first session (D22), so it would not keep contracts out of the early game. The web client shows no contracts to a station below the gate, and the guided first session leads to station upgrades and never to a contract.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   | adds                                                                                                        | Decided. The gate is a recommended default. `P6-14`, `P6-18`, `P7-10`, `P8-01`  |

**The owner's answers on the hub market (2026-12-14).** The design of section 12 applies them and
ADR-0009 (`P6-01`) records them.

1. **No stock drift (D21).** A hub's stock changes only through player trades. Nothing returns it
   to `target_stock` over time, so volumes are consistent.
2. **No price floor and no price ceiling.** Instead, a hub stops buying a commodity when its
   stock reaches `max_stock`, a new value per commodity, and stops selling it when its stock
   reaches zero. The roadmap's choice within this answer: a line that would cross either limit is
   refused as a whole with `hub_stock_limit` and the largest quantity that fits. It is not filled
   in part, because that would change the quantities the player confirmed.
3. **Consistent quantities.** The roadmap reads this in two ways and applies both: a hub's stock
   is a whole number of units, like every other quantity (D3), and a trip always moves exactly
   the quantities the player confirmed (answer 2).
4. **Hauling between hubs is ordinary play.** A player buys at one hub and sells at another, in
   two trips. It has no rule and no tuning of its own.
5. **No recall of a committed trip (D20).**
6. **Guests can trade (D13).**

**Question for the owner (hub market).** One point was not answered and stays a default of the
roadmap: sale proceeds reach the wallet when the freighter arrives at the hub, not at commit
(D11).

**The owner's economy model (2026-12-14).** Asteroids are the renewable source of raw materials,
players convert them into advanced items, and the items upgrade the station. A hub adds no goods to
the game and removes none: it holds its seed and what players sold to it, and sells it back. It is a
sink of credits through the spread, and what it can pay out in total is bounded (section 12, point
2). Hub stock does not drift (D21). On what brings credits in and takes goods out, the owner
decided, in these words:

> ok, Mars and Moon deliveries will be both item sink and money faucet,
>
> - these deliveries will be advanced materials requested weekly.
> - contract are publicly shared by all players. everyone can contribute until the demand is
>   reached.
> - we'll have participation leaderboard on the contracts, top contributors will get perks beyond
>   the MVP

D23, D24 and D25 record this decision. Credits now enter through contract rewards and the starting
grant, and leave through the spread and the commission. Raw materials enter through mining, and
goods leave by being built into stations and by being delivered.

The roadmap first proposed a fixed reward, a demand sized by the players of the last week and a cap
per player. The owner answered, the same day, in these words:

> it should be a large demand balanced to take most of the week to complete, balanced automatically
> based on the previous (identical) demand:
>
> - a partial contract reduce amount and increase value next time
> - a fulfilled contract increase amount and reduce price
> - current daily active users should multiply the base value
>
> keep just a leaderboard for MVP, new player should focus on station upgrade, planetary contract
> is late game.

D27, D28 and D30 record this answer, and it confirms D25. The fixed reward, the fixed demand sizing
and the cap per player are withdrawn. "Delivery contracts design" in section 12 applies both
decisions. What stays a recommended default of the roadmap: how a delivery travels and when it
counts (D26), that unfilled demand lapses (D29), and the details the owner's rule leaves open. Those
are the exact formula and its numbers (the target of 85 percent of the week, the step bound of a
factor of 1.25, the price range, the seed), the definition of a daily active player (a registered
player with at least one command on that UTC day, averaged over seven days; guests deliver and are
not counted), and the gate (Trade Dock level 3).

The roadmap also reads three of the owner's phrases in one way where another is possible. "Keep just
a leaderboard" is read as: no cap per player, no tier and no threshold (D28). "Multiply the base
value" is read as: the players multiply a budget in credits, so that the amount grows with them and
the reward per unit does not. "Daily active users" is read as registered players only. Questions 2
to 4 below are the places where the design does not follow the owner's words to the letter.

**Questions for the owner (economy).** Four points need the owner. The roadmap proceeds with the
recommendation until they are answered.

1. **What credits buy.** Contracts add credits every week. The only sinks are the spread and the
   commission, which only players who trade at hubs pay, and buildings cost resources, not credits.
   Credits may therefore pile up with nothing to spend them on. The economy review recommends a
   credit cost on Trade Dock levels and on upper building levels, a few goods that only hubs sell,
   and a floor under the commission. None of this is decided and the roadmap adds none of it
   (section 15). Recommended: add a credit cost to Trade Dock levels and to upper building
   levels as the first sink, and size it with numbers, after `P7-06` reports what the contracts
   issue against what the spread takes back and before the balance pass of `P8-08`.
2. **A contract filled late in the week.** The owner's rule says that a fulfilled contract increases
   the amount and reduces the price. The design makes one exception: a contract filled in the last
   15 percent of the week counts as on target and is repeated unchanged (`target_fill_permille`
   850). It reads "most of the week" as the result to aim at. With the value 1000 the rule is the
   owner's to the letter and no code differs: every filled contract comes back larger and cheaper,
   by as little as the time that was left, and a settled template then alternates between weeks that
   are just filled and weeks that just miss. Recommended: keep 850, so that a settled contract is
   filled every week and its reward stays put.
3. **The price range stops the rule.** The budget of a week is the base value times the active
   players, so the amount can only move by moving the reward, and the reward stays between 1 and 3
   times the resource's base value. The amount of a template therefore varies by a factor of 3 at
   most. At the bottom of the range a contract that is still filled early is repeated and not
   enlarged, and at the top one that is still not filled is repeated and not reduced. The
   alternative is to let the amount go on moving at a limit, which makes the credits of a week
   depend on more than the players. Recommended: keep the range, because it is what bounds the
   faucet, and treat a template that stays at a limit as a wrong `base_budget_credits`, which the
   balance pass (`P8-08`) corrects. The harness reports the weeks each template spent at a limit.
4. **Who counts as a daily active user.** The roadmap counts registered players with a command on
   that day, over the seven days before the week. Guests are left out because a guest account
   costs one click and each counted player raises the budget. Stations below the Trade Dock gate
   are counted although they cannot deliver, so a wave of new players enlarges a demand that only
   the older stations fill, and the reward then rises for some weeks. The alternative is to count
   only players whose station has reached the gate. Recommended: keep the count as it is, which is
   the closest to "daily active users", and let `P7-06` measure a wave of new players.

Three further additions are defaults and not questions: `spread` is read as a fraction of the spot
price (`ask - bid = spread * spot`), so that one value fits cheap and expensive commodities; the
station building is named Trade Dock (D22); and `base_value_credits` is multiplied by 100 so that
prices round finely (`P6-10a`).

## 5. Phase Overview

| Phase | Name                             | Items | Outcome                                                                                         |
| ----- | -------------------------------- | ----- | ----------------------------------------------------------------------------------------------- |
| 0     | Foundations                      | 16    | Green lint and tests, CI, truthful docs, shared packages, safe defaults, world bootstrap.       |
| 1     | Simulation kernel                | 11    | Pure domain package, settle-on-request, correct time, robust events, idempotency keys.          |
| 2     | Construction economy             | 7     | Buildings cost resources and time, with prerequisites and a queue.                              |
| 3     | Production chain                 | 9     | Refinery and assembler run blueprints persistently, offline included.                           |
| 4     | Station constraints              | 8     | Storage, power and heat shape what a station can run.                                           |
| 5     | Mining depth and the shared belt | 9     | Fixed-at-launch hauls, mining settled on request, yield, scanner range, belt refill, rig costs. |
| 6     | Economy core                     | 17    | Wallet, ledger, NPC hubs with stock-driven prices, trips priced at commit, weekly contracts.    |
| 7     | Trade UI and economy tuning      | 7     | Market page, contracts page, hubs on the map, economy harness, abuse guards, leaderboard.       |
| 8     | MVP polish and release           | 10    | Onboarding, away summary, end-to-end tests, security, deployment.                               |

The total is 94 items, of which one (`P8-10`) is optional. Six ids are retired (see section 12).

```mermaid
graph LR
    P0[Phase 0 Foundations] --> P1[Phase 1 Kernel]
    P1 --> P2[Phase 2 Construction]
    P1 --> P3[Phase 3 Production]
    P1 --> P5[Phase 5 Mining]
    P1 --> P6[Phase 6 Economy core]
    P2 --> P6
    P2 --> P4[Phase 4 Constraints]
    P3 --> P4
    P4 --> P5
    P4 --> P6
    P5 --> P6
    P4 --> P7[Phase 7 Trade UI and tuning]
    P6 --> P7
    P3 --> P7
    P5 --> P7
    P5 --> P8[Phase 8 Polish and release]
    P7 --> P8
```

An arrow means that at least one item of the later phase depends on an item of the earlier one,
not that the whole earlier phase must be finished.

- Phases 2 and 3 can run side by side after Phase 1.
- The hub pricing model (`P6-11`) and the contract rules (`P6-15`) touch only `packages/domain`.
  `P6-11` can start as soon as `P1-02` is merged, and `P6-15` after `P6-11`.
- The Phase 2 to Phase 6 arrow is the Trade Dock (`P6-07`), a building with a cost. The Phase 5 to
  Phase 7 arrow is the hubs on the map (`P7-09`), which extends the map read model of `P5-05`.
- The Phase 4 to Phase 6 arrow is storage capacity (`P4-02`, which itself needs `P4-01` and
  `P3-02`). Trade trips (`P6-13`) deliver above capacity and the trade commands (`P6-05`) refuse a
  purchase with `storage_full`, so both need it. The Phase 5 to Phase 6 arrow is the invariant
  suite (`P6-09`), whose split-invariance test includes mining settled on request (`P5-09`). The
  rest of Phase 6 (ADRs, ledger, config, pricing, hub state, contract state) needs neither.
- The contract items of Phase 6 (`P6-14` to `P6-18`) follow the hub items they extend: config after
  the hub config, state after the hub state, deliveries after trade trips, routes after the trade
  routes. The weekly creation (`P6-16`) is the one item of Phase 6 that needs the generic event
  scope of `P1-04`.
- In Phase 5, `P5-01` to `P5-05`, `P5-08` and `P5-09` need nothing later than Phase 1. `P5-06` and
  `P5-07` need Phase 4.
- The Phase 3 and Phase 4 to Phase 7 arrows are the economy harness (`P7-06`), which needs
  factories and the balanced constraints of `P4-08`.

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
  origin. Add `@fastify/rate-limit` on auth routes. Serve the web build from a static server image.
  Add `npm run world:bootstrap`, an idempotent command that brings a migrated database to a playable
  state. At this point it generates the belt when it is below its target (the logic of
  `asteroids:generate`). Later items extend it (`P6-02` system accounts, `P6-12` hubs and their
  stock, `P6-16` the contracts of the current week). Add `npm run db:reset` (drop, migrate,
  bootstrap) for section 3.8. Add one-shot `migrate` and `bootstrap` services to Compose that run
  before the API starts.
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
  mining operation row, then asteroid row, then the hub row, then system account rows; `P6-01`
  defines the last two in detail). It also states the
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
  which is safe while the worker runs and is the known gap against criterion 23 until then.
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
  `POST /v1/mining/operations`. Later command routes (build, production, trade trips) use it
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
  `base_volume_m3`. Above capacity, factories block with `storage_full` and new mining launches are
  refused. Deliveries already under way always arrive. (Purchases at a hub get the same check in
  `P6-05`.)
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

**Goal.** Credits exist and are accounted for exactly. Trading hubs exist in the world, each with
its own stock and prices, and a player can send a freighter to a hub to sell and to buy at a price
that is fixed when the freighter leaves. Mars and the Moon open delivery contracts every week that
pay credits for advanced materials and use the goods up.

**Rationale.** This is the centre of the vision and the part where a bug creates or destroys
value. It is built as a pure pricing model plus a double-entry ledger, each with invariants that
tests can state, before any screen is added. At the end of this phase the whole market works
through the API: every trade is one player against one NPC hub, so it needs no second player, no
order matching and no delivery into another station. The delivery contracts are built on the same
trips and the same ledger. They are the one renewable source of credits and the one place where
finished goods leave the game, so they carry their own invariants: a contract never takes more
than its demand, and every credit it pays is one tagged ledger entry.

**Design change of 2026-12-14.** The owner replaced the order-book market with NPC trading hubs on
the map (D9, D10, D11). The items of the order book are retired. A retired id is not reused.

| Retired id | Was                                                 | Replaced by                                       |
| ---------- | --------------------------------------------------- | ------------------------------------------------- |
| `P6-03`    | Matching engine in the domain                       | `P6-11` (hub pricing in the domain)               |
| `P6-04`    | Orders, trades and escrow                           | `P6-12` (hub state) and `P6-13` (trade trips)     |
| `P6-06`    | Delivery inbox                                      | Nothing. No trade writes to another station.      |
| `P7-01`    | Market config                                       | `P6-10b` (hub config), moved to this phase        |
| `P7-02`    | NPC pricing model and quote policy in the domain    | `P6-11`, moved to this phase                      |
| `P7-03`    | NPC market makers (quotes as orders, wake per book) | `P6-12`. A hub has no orders and needs no events. |

**Lanes.**

| Lane | Items                                        | Notes                                                                                                              |
| ---- | -------------------------------------------- | ------------------------------------------------------------------------------------------------------------------ |
| A    | P6-01                                        | ADRs first.                                                                                                        |
| B    | P6-11, then P6-15                            | Pure domain. P6-11 can start once P1-02 is merged.                                                                 |
| C    | P6-10a, P6-10b, then P6-10c, P6-07 and P6-14 | Config. P6-10c also needs P1-02. P6-07 adds a building, so it needs P2-03. P6-14 needs P6-10b and P6-07.           |
| D    | P6-02, P6-12, P6-13, P6-16, P6-17            | Persistence, in this order. Each has a migration. P6-13 also needs P4-02. P6-16 also needs P6-14, P6-15 and P1-04. |
| E    | P6-05, then P6-08 and P6-18                  | API. P6-05 writes the trip rows of P6-13 and needs the Trade Dock and P4-02. P6-18 also needs P6-17.               |
| F    | P6-09                                        | Last. It also needs P5-09 and P6-18.                                                                               |

`P6-10` was split into `P6-10a`, `P6-10b` and `P6-10c`. `P6-14` to `P6-18` were added on 2026-12-14
for the delivery contracts.

### Hub market design

This section is the design that `P6-01` records in ADR-0009 and that the items below build. The
words are used as follows: a **hub** is an NPC trading post on the map, a **commodity** is a
resource that a hub trades, a **freighter** is the ship a station sends to a hub, and a **trip**
is one freighter going to one hub and back.

**1. Hubs and commodities.** Hubs are fixed map entities defined in `gameconfig/hubs.json`: an
id, a name, an operator (Mars or the Moon, which keeps the fiction of the GDD), a position and the
list of commodities the hub trades. A hub does not trade a commodity it does not list. For each
commodity the config gives `target_stock` (S0), `max_stock` (S_max), `base_price` (P0),
`elasticity` (k) and `spread`. The current `stock` (S) is not config. It is runtime state in the
database, a whole number of units, seeded at `target_stock` by the world bootstrap. It changes
only when a player trades (D21): a sale adds the units sold and a purchase removes the units
bought. A hub therefore adds no goods to the game and removes none. It holds what players sold
to it, on top of its seed. The parameters differ from hub to hub, so one commodity has a
different price at each hub.

**2. Price.** `exp` is the natural exponential. All of this is one pure domain module.

```text
spot(S)     = P0 * exp(k * (1 - S / S0))
bid(S)      = spot(S) * (1 - spread / 2)        what the hub pays, per unit, for a very small sale
ask(S)      = spot(S) * (1 + spread / 2)        what the hub charges, per unit, for a very small buy
value(a, b) = (P0 * S0 / k) * (exp(k * (1 - a / S0)) - exp(k * (1 - b / S0)))      for a <= b
```

`value(a, b)` is the integral of `spot` from stock `a` to stock `b`. `spread` is a fraction of the
spot price: `ask - bid = spread * spot`. A trade of quantity `q` (a whole number of units) is
priced over the stock change it causes, not at the spot price:

```text
The player sells q:  S -> S + q    proceeds = floor((1 - spread / 2) * value(S, S + q))
The player buys q:   S -> S - q    cost     = ceil((1 + spread / 2) * value(S - q, S))
commission (sales only)            = ceil(proceeds * commission_rate)
```

- **Volume moves the price.** The average price of a sale falls as `q` grows, and the next trader
  starts from the new stock. With P0 = 100, S0 = 10 000, k = 1 and spread = 0.1, selling 1 000
  units at target stock pays `floor(0.95 * 95 162.58) = 90 404` credits (90.40 per unit against a
  bid of 95.00 for the first unit), and the spot price is 90.48 afterwards. Buying 1 000 units at
  target stock costs `ceil(1.05 * 105 170.92) = 110 430` credits.
- **Path independence.** `value(a, c) = value(a, b) + value(b, c)`, and the stock is a whole
  number that only trades move. So selling `q` in one trade or in several parts moves the stock
  to the same place and has the same real-valued total. Time plays no part: the parts can be an
  hour apart, and as long as nobody else trades in between they pay what they would pay at one
  instant. Splitting a trade cannot be used to get a better price.
- **Rounding is in the hub's favour, once per trade line.** Proceeds are rounded down and costs
  up. Since `floor(x) + floor(y) <= floor(x + y)` and `ceil(x) + ceil(y) >= ceil(x + y)`, a trade
  cut into `n` parts never pays more and never costs less than the single trade, and differs from
  it by at most `n - 1` credits. Many small trades therefore only lose.
- **No profitable round trip.** For one hub and commodity, take all players together and define
  `W = credits + P0 * units held + D(S)`, with `D(S)` the integral of `P0 - spot(s)` from S0 to S.
  `D` is zero at S0 and positive everywhere else. A trade at zero spread and without rounding
  leaves `W` unchanged. The spread, the commission and the rounding lower it. Nothing else moves
  S (D21). So `W` never rises, and from a hub at target stock:
  `credits gained <= P0 * net units delivered to the hub`. A set of trades that returns the same
  number of units (a round trip, by one account or by several working together, with any waiting
  in between) gains nothing and loses the spread on the value traded. A player can gain only by
  delivering goods, or by trading toward S0 after other players moved the stock away from it,
  which is the trading game the design wants.
- **Stock limits.** No trade takes the stock below zero or above `S_max`. A sale with
  `S + q > S_max` and a purchase with `q > S` are refused with `hub_stock_limit`, and the error
  details give the largest quantity that fits (`max(0, S_max - S)` for a sale, `S` for a
  purchase). A quote reports the same two
  numbers. The line is refused as a whole and never filled in part, so the quantities of a trip
  are always the ones the player confirmed. There is no price floor and no price ceiling in the
  config. The limits bound the price by themselves: the spot price lies between
  `P0 * exp(k * (1 - S_max / S0))` and `P0 * exp(k)`. The least a hub ever pays for a unit is the
  bid at `S_max`, and the most it ever charges is the ask at a stock of zero. With the numbers
  above and S_max = 20 000 these are 34.95 and 285.42 credits. These two, not the spot values,
  are the price range that the API and the UI show.
- **What a hub can pay out is bounded in total.** The stock never exceeds `S_max`, so from a hub
  at target stock all players together gain at most `(1 - spread / 2) * value(S0, S_max)` credits
  from one commodity, however long they trade. That is less than `P0 * S0 / k`. With the numbers
  above it is about 600 500 credits. Beyond it, credits only come back to the hub: goods bought
  back from the hub cost more than the hub paid for them. A hub is therefore not a renewable
  source of credits, and trading is a sink through the spread and the commission. The renewable
  source of credits is the delivery contracts (D23, "Delivery contracts design" below).
- **Hauling between hubs is two ordinary trades.** A player buys at hub A on one trip and sells
  at hub B on another. Nothing in the design treats this as a special case and nothing is tuned
  for it. `W` is per hub, so the haul pays when the price at B is far enough above the price at A
  to cover both spreads and the commission. Each haul raises the price at A and lowers it at B,
  and moves units from one stock to the other.
- **Number types.** Goods, credits and hub stocks are all whole numbers (D3, D8), and a hub
  stock is stored as `bigint`. Stock arithmetic is exact. Only the price is evaluated in floating
  point, and its result is rounded to whole credits at once. `value` is computed as
  `(P0 * S0 / k) * exp(k * (1 - b / S0)) * expm1(k * (b - a) / S0)`, which does not cancel for a
  small trade. The error of the evaluation is many orders of magnitude below one credit, but it
  is not zero: a real-valued total that lies within that error of a whole number can round to
  either side. The splitting bound therefore allows one more credit in that case (`P6-11`). The
  same stock and the same line always give the same total. Base prices are set so that one unit
  of the cheapest commodity is worth about 100 credits (`P6-10a`), which keeps the rounding below
  one percent of the smallest trade.

**3. The price is fixed at commit, and the stock counts cargo in transit (D19).** Committing a
trip prices every line under the hub lock and moves the hub's stock in the same transaction: up
by the units sold, down by the units bought. The hub's stock is therefore always its effective
stock, cargo on the way included, and there is no second number. The price of a line is final at
commit. The arrival of the freighter changes nothing at the hub.

- What a player sees before commit (the prices on the map and the market page, and the quote for
  an exact quantity) is an estimate. It reads the hub without a lock and binds nobody. It stays
  exact for as long as nobody trades that commodity at that hub, because a price does not move
  with time (D21). Another player's commit in between changes it, so the limit of a line needs
  some room, and the client's default tolerance is above zero (`P7-04`).
- The commit computes the price again under the hub lock. Each line carries a limit
  (`limit_total_credits`: the least proceeds accepted for a sale, the highest cost accepted for a
  purchase). If any line is worse than its limit, the whole trip is refused with `price_moved` and
  the fresh quote, and nothing is changed. A player never gets a worse price than the one
  accepted.
- A trip is all or nothing: every line is priced and written, or none is.

**4. Stock over time (D21).** Nothing happens to a hub between two trades. A hub commodity row
stores `stock` and no clock, and there is no hub settle, no tick and no event. A commit reads the
stock under the hub lock, applies its lines and writes the new stock. A read (map, market page,
quote) returns the stored stock and writes nothing. What a hub's stock is depends only on the
trades made, never on when they were made or on who looked at it.

**Changing the parameters of a live hub.** Tuning (`P8-08`, and any later config change) changes
`target_stock`, `max_stock`, `base_price`, `elasticity` or `spread` of a commodity whose stock
already exists. The stock is a number of goods, so it is never converted, reset or cut. The new
parameters apply to the unchanged stock from the next trade on, and the price steps at the
change. If the new `max_stock` is below the current stock, the hub buys none of that commodity
until purchases bring the stock below it, and nothing is removed. Each commodity row stores the
parameters last applied. When the world bootstrap finds that the config differs, it stores the
new ones under the hub lock and writes a `retune` row to `hub_trades` with the spot price before
and after, so the price history shows the step. The bounds of point 2 (the price range, the
round trip and the total paid out) are stated for one set of parameters: they hold between two
changes, once the stock is inside the new limits. A change of parameters is an operator's act
and is checked with the harness (`P7-06`) before it ships.

**5. Trips (D11, D20).** A station needs a Trade Dock (point 7) and a free freighter. A trip goes
to one hub. Its outbound leg carries the goods sold and its return leg the goods bought, each up
to the freighter's `cargo_units`. A commodity appears at most once in a trip. A trip can also carry
delivery lines for the contracts of its hub, which share the outbound leg ("Delivery contracts
design", point 6). One leg lasts
`travelDurationMs(distance(station, hub), freighter speed)`, the function mining already uses
(`P1-02`), so `arrive_at = commit time + leg` and `return_at = arrive_at + leg`. Both are fixed at
commit and stored on the trip row, which the station owns.

| When        | Sale lines                                                         | Purchase lines                                                           |
| ----------- | ------------------------------------------------------------------ | ------------------------------------------------------------------------ |
| Commit      | Goods leave the inventory. Net proceeds go to the transit account. | The cost is paid: first from this trip's proceeds, then from the wallet. |
| `arrive_at` | The proceeds left in transit move to the wallet.                   | Nothing.                                                                 |
| `return_at` | Nothing.                                                           | Goods enter the inventory, above capacity too (D7).                      |

The freighter is free again at `return_at`, with or without return cargo. The steps at `arrive_at`
and `return_at` are rules of `simulateStation` and terms of `nextChangeAt`. They read only the
trip rows and the player's own two accounts, so the settle stays station-local (ADR-0003) and a
player who is away gets the same result at the same times.

A committed trip cannot be recalled (D20, decided by the owner). A free recall would let a
player move a price with cargo that never arrives. A mistake is undone by the opposite trade,
which costs the spread.
Nothing can be lost on the way: no other player and no later price can change what a committed
trip brings. A purchase is refused with `storage_full` when the goods, together with freight
already on its way back, would not fit in the storage at commit.

**6. Ledger (D8).** Each hub has one system account, each hub that issues contracts has a second one
(its contract account), and one `treasury` system account pays the starting grant. System accounts
may go below zero: a hub's negative balance is the net amount of credits it has paid out to players,
which point 2 bounds, and a contract account's negative balance is what the issuer has paid in
rewards. Each player has a wallet and a transit account, and neither may go below zero. Credits move
between players and system accounts only through hub trades, the commission on them, contract
rewards and the starting grant. At commit, one balanced ledger transaction posts: hub to transit
(gross proceeds), transit to hub (commission, as its own entry kind, so there is no shared fees
account to lock), transit to hub (the part of the cost that the proceeds cover) and wallet to hub
(the rest of the cost). At `arrive_at` the settle posts transit to wallet, between two accounts of
the same player.

**Entry tags.** Every entry kind has one tag, fixed in the domain beside the kind. A faucet moves
credits from a system account to a player, a sink moves them from a player to a system account, and
a transfer moves them between two accounts of one player. ADR-0008 settles the names.

| Entry kind        | From, to                    | Tag      |
| ----------------- | --------------------------- | -------- |
| `starting_grant`  | treasury to wallet          | faucet   |
| `contract_reward` | contract account to transit | faucet   |
| `hub_sale`        | hub to transit              | faucet   |
| `hub_purchase`    | transit or wallet to hub    | sink     |
| `commission`      | transit to hub              | sink     |
| `transit_release` | transit to wallet           | transfer |

The money supply is the sum of all wallet and transit balances. It equals the faucet entries minus
the sink entries, at every instant, so it can be reported per day or per week and per entry kind
from the ledger alone. The spread is not an entry of its own: it is the difference between what
players paid in `hub_purchase` and received in `hub_sale` for the same goods. `hub_sale` less
`hub_purchase` and `commission` is what the hubs issued net, which point 2 bounds. A tag states the
direction of one entry and not the effect of the market: `hub_sale` is tagged faucet because it
moves credits from a system account to a player, and the hubs together are still a bounded source
and, beyond that bound, a sink. A hub pays from its system account, which may go below zero, so it
needs no credits of its own to buy. A ratio of sinks to faucets is therefore computed with the hubs
net. `contract_reward` is the renewable faucet, bounded per week ("Delivery contracts design", point
9).

**7. Trade Dock (D22).** The station building that the GDD calls "Trading hub" is renamed Trade
Dock, so that "hub" always means the map entity. It is required to trade. Its config gives the
freighter (`cargo_units`, `move_speed_units_per_min`), and its level raises the number of
freighters and lowers the commission on sales. It is not part of the pre-built core (D14). Its
first level is priced so that the first-hour scenario reaches it.

**8. Locks.** The commit runs in one transaction, in the lock order of ADR-0003:

1. Lock the own station row (`withStationLock`) and settle it.
2. Check the command against the station: Trade Dock, free freighter, cargo capacity, inventory,
   storage room.
3. Lock the hub row (`withHubLock`: `SELECT ... FOR NO KEY UPDATE` on `hubs`). The lock covers
   the hub's commodity rows, its contract rows and the hub's accounts. A transaction locks at most
   one hub.
4. Read the traded commodity rows, price every line, and check the stock limits, the price
   limits and the wallet.
5. Write the commodity rows, the inventory, the trip and its lines, the ledger transaction, one
   `hub_trades` row per line and the journal entry. Then finish the station settle (save the
   station row and rewrite the wake row).

The lock order governs acquiring a lock that the transaction does not hold yet. The rows written
in step 5 after the hub lock (the station row, the wake row, the inventory, the trip, the
player's accounts) are covered by the station lock taken in step 1 and may be written at any
point (ADR-0003, section 5).

A player's wallet and transit rows are station-owned: only transactions that hold that player's
station lock touch them. No transaction ever involves two stations, and none involves two hubs.
Two players trading at the same hub wait for each other on the hub row only, each holding its own
station lock, so they cannot deadlock. The second one is priced on the stock the first one left.

**9. Why this resists manipulation.**

- _Racing a freighter._ The price is final at commit, so nobody can sell ahead of a freighter that
  is on its way, and nobody can push the price just before it lands and push it back after.
- _Stale prices._ The stock moves at commit, so the price every other player sees already counts
  all cargo in transit. Ten players cannot all aim at the same high price and all receive it.
- _Fake pressure._ A commit is binding (D20) and delivery is certain, so stock that counts cargo
  in transit cannot be inflated with cargo that will be withdrawn.
- _Estimate against execution._ The limit on each line (point 3) bounds the difference.
- _Wash trading and second accounts._ There is no trade between players. Every trade is on the
  hub's curve, a round trip loses the spread (point 2), and goods moved from one account to
  another through a hub can be bought by anyone else on the way.
- _Many players selling at one hub._ This is not abuse, it is the game: the price there falls for
  everyone and other hubs become the better destination. When the stock reaches `max_stock` the
  hub stops buying that commodity. The price rises again when players buy there.
- _Size._ A line is limited by the freighter's cargo, by the stock limits and by a cap relative to
  `target_stock` (`P7-07`). Trips are limited by the number of freighters and the travel time.
- _Cornering a commodity._ An empty stock is one way to hurt others that the price curve does not
  stop: a rich player can buy a commodity until the hub has none, and every other buyer then gets
  `hub_stock_limit` until somebody sells. It costs the cornering player the highest price, the
  goods can only be sold back at a loss, and an empty hub pays its best price to the first
  seller. But it breaks the cozy pillar (no loss caused by other players) for anyone who needs
  that commodity. `P7-07` adds a cap on what one player can buy of one hub commodity per time
  window. The cap slows cornering and does not rule it out. D17 already makes sure that no
  station depends on a purchase to recover.

### Delivery contracts design

This section is the design that `P6-01` records in ADR-0011 and that `P6-14` to `P6-18` and `P7-10`
build. It applies the owner's two decisions of 2026-12-14 (D23, D24, D25, D27, D28 and D30, quoted
in section 4). Where a point says "decided", the owner decided it. Where it says "recommended
default", it is a choice of the roadmap that the owner has not confirmed: the numbers and the exact
formula of the controller (point 4), D26 and D29. Three of those choices do not follow the owner's
words to the letter, and section 4 puts them to the owner as questions 2 to 4. The words are used as
follows: a **contract** is one request by one hub for one resource during one week, the **issuer**
is the operator of that hub (Mars or the Moon), a **template** is a pair of issuing hub and resource
that opens one contract every week, a **delivery** is a trip line that carries goods to a contract,
and a **contribution** is the total one player has delivered to one contract.

**1. What a contract is.** Contracts are the renewable source of credits and the place where goods
leave the game (D23): the issuer pays a reward for every unit delivered, and the delivered goods
enter no stock. A contract is public and shared by all players (D24): it is one row with one demand
and one progress number, and everyone can contribute until the demand is reached. A player may
deliver any quantity up to the demand that is left: there is no limit per player (D28, decided). A
contract is large. It is sized so that all players together need most of the week to fill it (D27,
decided), and it is late-game content (D30, decided). The row stores the hub, the resource, the week
(`opens_at`, `closes_at`), `reward_per_unit`, `demand_units`, the `budget_credits` and the
`active_player_days` it was sized from, `committed_units` (the progress) and `filled_at`. The
reward and the demand are fixed when the row is created and never change during the week, so
neither a config change nor anything the players do alters a running contract. Only
`committed_units` and `filled_at` change.

**2. Weeks.** Contracts are weekly (D23). Recommended default: a week is the ISO week in UTC. It
opens on Monday at 00:00:00 UTC and closes at the same instant seven days later, so
`closes_at = opens_at + 7 days` and one week's `closes_at` is the next week's `opens_at`. The
interval is half-open: a contract is open for a commit at time `t` when `opens_at <= t < closes_at`.
UTC has no daylight saving time, so every week has the same length. `weekOf(instant)` is a pure
domain function.

**3. Config.** `gameconfig/contracts.json` lists the templates of each issuing hub (a hub of
`hubs.json`). A template is identified by its hub and its `resource_id`, and it opens one contract
every week, so each week's contract has exactly one predecessor: last week's contract of the same
template (the owner's "previous (identical) demand"). The owner decided that contracts request
advanced materials, so the resource must carry the tag `advanced_component` in `resources.json`
(today `rig_kits` and `station_parts`, the outputs of the assembler's advanced blueprints). A hub
does not have to trade a resource on its market to request it. All values below are recommended
first values, and `P8-08` tunes them.

| Value                      | Where    | First value             | Meaning                                                                                                      |
| -------------------------- | -------- | ----------------------- | ------------------------------------------------------------------------------------------------------------ |
| `base_budget_credits`      | template | set by `P6-14`          | The roadmap's reading of the owner's "base value": the credits one contract can pay per daily active player. |
| `seed_price_credits`       | template | 1.5 times the reference | The reward per unit of the template's first contract.                                                        |
| `min_price_permille`       | file     | 1000                    | Lowest reward per unit, in thousandths of the reference value.                                               |
| `max_price_permille`       | file     | 3000                    | Highest reward per unit, in thousandths of the reference value.                                              |
| `target_fill_permille`     | file     | 850                     | The part of the week after which a contract should be full.                                                  |
| `max_step_permille`        | file     | 1250                    | The largest factor by which the reward may rise in one week. It falls by at most the reciprocal.             |
| `min_daily_active_players` | file     | 1                       | The floor under the player count, so that an empty world still gets a contract.                              |
| `min_trade_dock_level`     | file     | 3                       | The Trade Dock level from which a station may deliver (point 11).                                            |

The **reference value** of a template is the `base_value_credits` of its resource in
`resources.json`, after the rescaling of `P6-10a` (3,000 credits for `station_parts`, 2,400 for
`rig_kits`). The price range in credits is
`p_min = ceil(reference * min_price_permille / 1000)` and
`p_max = floor(reference * max_price_permille / 1000)`.

**4. Size and reward: the weekly controller (D27).** The owner decided the rule on 2026-12-14: a
contract is a large demand that takes most of the week to complete, and it is balanced automatically
from the previous contract of the same template. A contract that was only partly filled is followed
by a smaller one that pays more per unit. A contract that was filled is followed by a larger one
that pays less per unit. The number of daily active players multiplies the base value. The formulas
below are the recommended way to do exactly that. All values are whole numbers, and every division
is written with its rounding.

_Budget._ The contract has a budget in credits, and the budget is what scales with the players:

```text
active_player_days = max(counted_player_days, 7 * min_daily_active_players)
budget_credits     = floor(base_budget_credits * active_player_days / 7)
```

`counted_player_days` is the number of pairs of a registered player and a UTC day, over the seven
UTC days before `opens_at`, in which the player was active. Divided by seven it is the average
number of daily active players, so the budget is the base value times that average, as the owner
asked. A player is active on a UTC day when at least one of their commands was applied with a time
in that day. A command is anything a player asks a station to do (build, upgrade, cancel, start or
stop production, launch or recall a rig, commit a trip). A read is not a command, and neither is
what the settle does for a player who is away. The table `player_activity_days` holds one row per
player and day, inserted by the command's own transaction when the row is missing. One timestamp
of the last command per station would not do, because it cannot give a count per day. The seven days
before `opens_at` are over when the contract is created, so the count does not depend on who creates
the contract or when. Recommended default: guests deliver like anyone (D13) and are not counted. A
guest account costs one click, and every counted player adds `base_budget_credits` to what the week
can pay, so counting guests would let anyone raise the budget for free. A guest who registers is
counted with all their days from then on.

_Reward per unit._ The controller carries one number from week to week, the reward per unit `p`. The
first contract of a template takes `p = seed_price_credits`. Every later contract reads its
predecessor: its reward `p0`, its demand `D0`, its progress `C0` and, when it was filled, the time
it took, `e = filled_at - opens_at` in milliseconds. With `week = 604,800,000` ms:

```text
target = target_fill_permille * week / 1000            (85 percent of the week, in ms)

filled (C0 = D0), e >= target:   raw = p0                          on target, no change
filled (C0 = D0), e <  target:   raw = floor(p0 * e / target)      filled early, pay less
partial (0 < C0 < D0):           raw = ceil(p0 * D0 / C0)          not filled, pay more
nothing delivered (C0 = 0):      raw = step_high                   pay as much more as allowed

step_low  = ceil(p0 * 1000 / max_step_permille)        (p0 / 1.25)
step_high = floor(p0 * max_step_permille / 1000)       (p0 * 1.25)
p         = min(p_max, max(p_min, min(step_high, max(step_low, raw))))
```

_Amount._ The demand is what the budget buys at that reward:

```text
reward_per_unit = p
demand_units    = floor(budget_credits / p)
```

Both are stored in the row and fixed for the week. A contract that is filled pays
`demand_units * p`, which is at most `budget_credits` and less than `p` credits below it. So the
credits one contract can issue in a week are one number that is known when the week opens.

_What the rule does._ The reward and the amount always move in opposite directions, because their
product is the budget. Take a week with the same number of active players as the week before:

- A partly filled contract is followed by `p = p0 * D0 / C0` and so by a demand of about `C0`, the
  amount the players did deliver, now at a higher reward. This is the owner's first rule.
- A contract filled early is followed by `p = p0 * e / target` and so by a demand of about
  `D0 * target / e`: the amount that would have taken 85 percent of the week at the pace the players
  showed. The earlier it was filled, the larger the step. This is the owner's second rule.
- A contract filled in the last 15 percent of the week is on target and is repeated unchanged. This
  band is an exception to the owner's second rule, by which every filled contract grows, and a
  recommended default (section 4, question 2): without a result that counts as right, the reward
  would change every week for ever. `target_fill_permille = 1000` removes the band, because a
  contract is always filled before its week ends, and the formulas stay as they are.
- No step changes the reward by more than a factor of 1.25, up or down, so the amount changes by at
  most the same factor. The two bounds are reciprocal, so a rise followed by a fall returns to the
  same reward, within one credit of rounding.
- The rounding always moves: `ceil` for a rise and `floor` for a fall, so a contract that missed the
  target changes the reward by at least one credit. `P6-10a` makes every reference value at least
  100 credits, so a step of 25 percent is at least 20 credits.
- When the number of active players changes, the budget changes with it and the reward does not: the
  demand grows or shrinks in proportion, at the same reward. The step bound applies to the reward
  only, and the demand follows the players without a bound, as the owner asked. The reward moves
  in the weeks after, when the new players deliver more or less per head than the old ones.
- The rule stops at the limits of the price range. The amount is the budget divided by the reward,
  so for one number of players it lies between `budget / p_max` and `budget / p_min`, a factor of 3
  with the first values. At `p_min` a contract that is still filled early is not enlarged, and at
  `p_max` one that is still not filled is not reduced. There the owner's rule is not followed and
  "most of the week" is not reached: the template's `base_budget_credits` is wrong and the balance
  pass corrects it (section 4, question 3).

_Why it settles._ Write `S(p)` for the units the active players would deliver in a week at reward
`p` if the demand had no end. A contract is on target when `demand_units` lies between
`0.85 * S(p)` and `S(p)`, which means `p * S(p)` lies between the budget and the budget divided by
0.85. `p * S(p)` rises with `p`, because a higher reward never makes players deliver less, so the
rewards on target form one interval. Below it the contract is not filled and the reward rises, above
it the contract is filled early and the reward falls, and inside it nothing changes. A step aims at
the near edge of the interval. It lands inside whenever the players' supply changes by less than 17
percent for that step, and otherwise it overshoots by less than it missed as long as the supply
grows less than in proportion to the reward. That is the expected case here: what a station can
assemble in a week is bounded by its factories and its mining, whatever the reward. If the supply
reacts more strongly than that, the reward can swing around the interval, and the step bound keeps
the swing within a factor of 1.25 per week. Both the budget and `S(p)` grow with the number of
players, so the interval does not move when the world grows, as long as the new players deliver
like the old ones. They do not at first: a new station is below the gate (point 11) and is counted
(section 4, question 4), so a wave of new players enlarges the demand, the older stations do not
fill it, and the reward rises by the step bound per week until they do or it reaches `p_max`. It
comes down the same way once the new stations deliver. The reward cannot drift either: it
stays in `[p_min, p_max]`. At `p_max` a contract that is still not filled is simply repeated, and
what it pays is the units delivered times `p_max`, less than the budget. At `p_min` a contract that
is still filled early is repeated too, and pays its budget. The harness (`P7-06`) runs the rule for
several weeks and asserts the bounds and the settling.

_Example._ `station_parts`, reference value 3,000 credits, so the reward stays between 3,000 and
9,000. `seed_price_credits` is 4,500 and `base_budget_credits` is 90,000. The players' supply is
assumed to grow with the square root of the reward and to arrive at an even pace: in a week without
a limit the players of the first world would deliver `342 * sqrt(p / 4500)` units, rounded to the
nearest unit, which is little:

| Week | Daily active players | Budget    | Reward per unit    | Demand | Delivered | Result                         | Credits issued |
| ---- | -------------------- | --------- | ------------------ | ------ | --------- | ------------------------------ | -------------- |
| 1    | 40                   | 3,600,000 | 4,500 (seed)       | 800    | 342       | 43 percent filled              | 1,539,000      |
| 2    | 40                   | 3,600,000 | 5,625 (step bound) | 640    | 382       | 60 percent filled              | 2,148,750      |
| 3    | 40                   | 3,600,000 | 7,031 (step bound) | 512    | 427       | 83 percent filled              | 3,002,237      |
| 4    | 40                   | 3,600,000 | 8,431              | 426    | 426       | full at 91 percent of the week | 3,591,606      |
| 5    | 40                   | 3,600,000 | 8,431              | 426    | 426       | full at 91 percent             | 3,591,606      |
| 6    | 60                   | 5,400,000 | 8,431              | 640    | 640       | full at 91 percent             | 5,395,840      |

In week 6 half as many players again are active: the budget and the demand grow by half and the
reward stays, because the supply is assumed to grow with the players. In a second world with the
same config the players would deliver `1480 * sqrt(p / 4500)` units, about four times as much, and
the rule goes the other way:

| Week | Daily active players | Budget    | Reward per unit    | Demand | Delivered | Result                         | Credits issued |
| ---- | -------------------- | --------- | ------------------ | ------ | --------- | ------------------------------ | -------------- |
| 1    | 40                   | 3,600,000 | 4,500 (seed)       | 800    | 800       | full at 54 percent of the week | 3,600,000      |
| 2    | 40                   | 3,600,000 | 3,600 (step bound) | 1,000  | 1,000     | full at 76 percent             | 3,600,000      |
| 3    | 40                   | 3,600,000 | 3,199              | 1,125  | 1,125     | full at 90 percent             | 3,598,875      |
| 4    | 40                   | 3,600,000 | 3,199              | 1,125  | 1,125     | full at 90 percent             | 3,598,875      |

**5. Creation without a tick.** One function, `ensureContracts(hub, week)`, creates the contracts of
one hub for one week when they do not exist yet. It takes the hub lock. For each template of the hub
it reads the predecessor, which is the latest contract of the same hub and resource that opened
before this week, counts the active player days of the seven days before `opens_at`, computes the
reward and the demand as in point 4, and inserts the row. A template with no predecessor starts from
its seed. A unique index on hub, `opens_at` and resource makes a second run change nothing. Three
callers use it:

- The world bootstrap, for the week that contains the current time, so a new world starts with
  contracts at their seed reward.
- One event per issuing hub, `hub.contracts.open.v1`, scoped to the hub and due at the next week
  boundary. Its handler ensures the contracts of the week that contains the clock's current time and
  moves its own row to that week's `closes_at`. The event has no station: its row is claimed
  directly, and the handler then locks one hub row and never a station (ADR-0003). It has a fixed
  idempotency key per hub, so a hub has one such row.
- The contract read routes (`P6-18`), when the current week has no rows for a hub. So contracts
  appear without the worker, as soon as one player looks. The route first reads without a lock. Only
  when the week's rows are missing does it open a transaction of its own, take the hub lock, look
  again and insert. It holds no station lock then. So a read takes the hub lock at most a few times
  per hub and week, for one short transaction, and every other read takes none.

The event exists so that contracts open on time. It is not needed for correctness, and the result
does not depend on the caller: the predecessor is final when its week is over (point 7) and the
activity days counted are in the past, so a contract created late has the same reward and the same
demand as one created at the boundary. There are two small exceptions: a guest who registered in
between is then counted, and a command of the last day whose transaction was still open at the
boundary is missed by a creation that runs at that instant. A week in which no caller ran has no
contracts, and nobody loses anything by it. The next contract then reads the latest one that exists,
however old it is.

**6. A delivery is a trip line (D26, recommended default).** A delivery travels on an ordinary
freighter trip (hub design, point 5) to the hub that issued the contract. It is a third kind of line
beside sale and purchase lines: it names a contract of that hub and a quantity. It shares the cargo
of the outbound leg with the sale lines, needs a free freighter like any trip, and a resource still
appears at most once in a trip.

| When        | Delivery lines                                                                                                                                          |
| ----------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Commit      | Goods leave the inventory and are consumed. `committed_units` and the player's contribution rise. The reward goes from the contract account to transit. |
| `arrive_at` | The reward moves from transit to the wallet, together with any sale proceeds of the trip.                                                               |
| `return_at` | Nothing. The freighter is free.                                                                                                                         |

- **Counted at commit.** The contract's progress rises when the freighter is committed, as a hub's
  stock does (D19). `committed_units` therefore always includes cargo in transit, there is no second
  number, and the demand cannot be oversubscribed. If deliveries were counted on arrival, ten
  freighters could aim at the last hundred units and nine would arrive at a filled contract.
- **Checks at commit.** Against the station, under the station lock: the Trade Dock is at least at
  `min_trade_dock_level`, else `contract_locked` (point 11). Then under the hub lock: the contract
  belongs to the trip's hub and is open, else `contract_closed`; and
  `committed_units + q <= demand_units`, else `contract_demand_limit` with the largest quantity that
  fits. There is no check per player. The line is refused as a whole and never cut, and the trip
  stays all or nothing, so a trip always moves the quantities the player confirmed.
- **Filled.** The commit that brings `committed_units` to `demand_units` also writes `filled_at`,
  its commit time. The next week's controller reads it (point 4).
- **The reward is fixed and exact.** `reward = q * reward_per_unit`, in whole credits with no
  rounding. Every unit of a contract pays the same to every player for the whole week (point 4), so
  there is no price to move, no limit field on the line, and nothing to gain by delivering in parts.
  No commission is taken on a delivery. A quote can only go stale in one way: other players take the
  remaining demand first.
- **Paid on arrival.** The reward is posted to the player's transit account at commit and moves to
  the wallet at `arrive_at`, by the same settle step as sale proceeds. If the owner moves sale
  proceeds to commit (the open question of section 4), rewards move with them. A purchase on the
  same trip can be paid from the reward in transit, as from sale proceeds.
- **Final.** A committed delivery cannot be recalled (D20). The goods are gone at commit and the
  reward is certain.
- **Station-local.** The line stores its reward. At `arrive_at` the settle reads only the trip rows
  and the player's two accounts, never the contract, so a player who is away is paid at the same
  time with or without the worker.

**7. The end of a week (D29, recommended default).** At `closes_at` a contract closes. Precisely:

- A delivery counts for a contract if and only if its trip was committed at a time `t` with
  `opens_at <= t < closes_at`. The time of arrival plays no part.
- A trip committed before `closes_at` whose freighter arrives after it is already counted in
  `committed_units` and in the contribution. Its reward is paid at `arrive_at` like any other.
- A commit at or after `closes_at` is refused with `contract_closed`. So is a commit that reaches
  the hub lock after the contract's successor was created, whatever its own time: the successor was
  sized from the final progress, which must not change afterwards. This can only happen to a commit
  that was in flight at the boundary. Goods a player made for a contract that closed stay in the
  station and can be delivered to a later contract or sold.
- The demand that was not delivered, `demand_units - committed_units`, lapses. It is not carried
  into the next week and nobody is penalised. It is what makes the next contract of the template
  smaller and better paid (point 4), which is the owner's rule for a partial contract.
- Nothing is written when a contract closes: "closed" is `closes_at <= now`, and "filled" is
  `committed_units = demand_units`. Since every counted delivery was committed before `closes_at`,
  the progress and the leaderboard of a contract are final at that instant and never change again.

**8. Leaderboard (D25, decided).** The owner decided on 2026-12-14 to keep just a leaderboard for
the MVP. Each contract has a participation leaderboard: its contributions, one row per player with
the units delivered and `reached_at`, the commit time of that player's latest delivery. Recommended
default for the order: more units ranks higher; with equal units, the earlier `reached_at` ranks
higher (the player who got there first); a remaining tie is broken by the player id, so the order is
total and stable. The board shows display names. It is public, like the contract. Contracts and
contributions are never deleted in the MVP, so the board of every past week stays readable: that
history is what the perks for top contributors will be computed from. The perks themselves, and
standings over several weeks, are beyond the MVP (section 15). A rank gives nothing in the MVP.
There is no tier, no threshold and no limit per player: the board is the only thing that tells the
contributors apart, and one large station may hold most of it.

**9. Faucet and sink, measured.** A delivery posts one ledger entry of kind `contract_reward` (tag
faucet, hub design point 6) from the contract account of the issuing hub. That account is a system
account and may go below zero: its negative balance is the total the issuer has paid. The credits
one week can add are bounded by the sum of `budget_credits` over its contracts, a number that is
known when the week opens and that equals the base values times the average number of daily active
players. What a week does add is the units delivered times the reward, contract by contract.
Delivered goods are destroyed: they leave the inventory and enter no stock. A delivery is the only
way a finished good leaves the game other than being built into a station. The harness (`P7-06`)
reports per week the budgets, what the contracts issued, what the spread and the commission took
back, and the units destroyed.

**10. Locks.** A delivery adds no new kind of lock and no cross-station write. The hub lock covers
the hub's contract rows, their contribution rows and the hub's contract account, as it covers the
hub's commodity rows. The commit sequence of the hub design (point 8) is unchanged: station lock and
settle, checks against the station, the hub lock, then the checks of point 6, then the writes. A
trip goes to one hub, so one hub lock covers all its lines, whatever their kind. A trip with trade
lines and delivery lines posts to both accounts of the hub in one ledger transaction, and takes the
two account rows in ascending id (`P6-02`). A contribution row is written only by its own player's
commit. A `player_activity_days` row belongs to one player and is written only by that player's own
command, under that player's station lock, so it is a station-owned row. The creation of a week's
contracts reads the predecessors under the same hub lock that every delivery to them takes, and
reads the activity rows without a lock. The insert of an activity row waits for nobody: it is one
`INSERT ... ON CONFLICT DO NOTHING` per command on a row that only its own player writes. The read
routes take no lock, with the one exception of point 5: the first read of a week that has no
contracts yet creates them under the hub lock. ADR-0003 is amended to name
the contract rows under the hub lock, the activity rows and the hub-scoped event that locks a hub
without a station.

**11. Late game (D30).** The owner decided on 2026-12-14 that planetary contracts are late game and
that a new player should focus on upgrading the station. Three things follow. First, contracts ask
only for advanced materials, which need the whole production chain and which a young station needs
for its own upgrades. Second, recommended default: a station may deliver only when its Trade Dock is
at least at `min_trade_dock_level` (first value 3). The commit already reads the Trade Dock level
for the freighters and the commission, so the gate is one more check against the station and needs
no new state. A gate on the mere presence of a Trade Dock would be simpler still, but the Trade Dock
is built in the first session (D22), so it would not keep contracts out of the early game. Third,
the web client does not show contracts to a station below the gate: no navigation entry and no
contract list in the hub panel. The read routes stay public, and the page opened by its address
shows the contracts read-only with the level that opens them. Contracts are not part of the guided
first session (`P8-01`), whose objectives lead to station upgrades, and no MVP criterion expects a
delivery from a new player. A station below the gate is counted as active like any other (point 4).

**12. Fairness and abuse.**

- _A few players fill the contract._ Accepted. The owner decided against a limit per player (D28):
  contributions are unlimited up to the demand, and the leaderboard shows who delivered. What
  limits the effect is the size of the demand. It is sized so that all active players together need
  most of the week, so one station cannot fill it in its first hours, and when the strongest
  stations do fill it early the next one is larger (point 4). A small station can still find a
  contract full near the end of a week. Nothing it owns is lost by that: the goods stay in the
  station and the next week opens a new contract.
- _Several accounts._ There is no share per account to multiply, so extra accounts give no extra
  room on a contract. An extra registered account that issues a command every day raises the budget
  by `base_budget_credits` per contract. That enlarges the demand at once. It also raises the
  reward in the weeks after, because the idle accounts deliver nothing, the larger contract is not
  filled and the controller pays more, up to `p_max`. So accounts kept active only to be counted
  can hold a template at `p_max` with a demand nobody exhausts. The gain is bounded: credits are
  still paid only for goods that were made and delivered, at no more than `p_max` per unit. Guests
  are not counted (point 4). The guards are those against account farming: a rate limit on account
  creation and the cleanup of abandoned guests (`P8-06`). The threat model of `P7-07` names it.
- _Holding back._ Players who agree not to fill a contract get a higher reward next week, and the
  goods they held back are still theirs to deliver then. What they cannot get back is the budget:
  a week pays at most its own budget, and the part that was not claimed lapses (point 7). So
  holding back never brings more credits per week than filling the contract does. What it brings
  is the same credits for fewer goods: up to a factor of 1.25 per week, and at most the ratio of
  `p_max` to the reward the template would settle at. It works only while every large supplier
  takes part, because any player who delivers anyway takes the reward. A group that controls the
  supply can also fill a contract just after the target time instead of early, which keeps the
  reward from falling and costs it nothing. Both are accepted in the MVP: the price range bounds
  them and nobody loses anything by them. The threat model of `P7-07` names them, and the harness
  runs the same world with and without a group that holds back and reports the difference.
- _Buying at a hub to deliver._ A player may buy an advanced material at a hub and deliver it to a
  contract. It raises that hub's price with every unit, it is bounded by the demand, and it removes
  goods from the hub's stock, which nothing else does. It is ordinary play.
- _Pressure._ A weekly deadline and a ranking add some pressure to a cozy game. Nothing is lost by
  not taking part, the reward per unit is the same for everyone, a rank gives nothing in the MVP,
  and a new player is not shown contracts at all (point 11).

### P6-01 ADRs: currency, ledger, hub markets, delivery contracts

- **Scope:** ADR-0008 currency and ledger (D8): account kinds, which accounts may be negative, the
  entry kinds, the tag of each kind (faucet, sink or transfer) and the rounding rule. It states that
  the delivery contracts are the renewable source of credits (D23) and that the money supply is
  measured from the tagged entries. ADR-0009 hub markets (D9, D10, D11, D13, D19, D20, D21, D22):
  the whole of "Hub market design" above, with the formulas, the stock limits and the price range
  they give, the argument that a round trip cannot gain, the bound on what a hub can pay out,
  hauling between hubs as two ordinary trades, the number types, the rule for changed parameters,
  the commit sequence and the trip timeline. It records the owner's answers of 2026-12-14 and the
  open question on proceeds (section 4). ADR-0009 confirms the place of the hub row and of system
  account rows in the lock order of ADR-0003. ADR-0011 delivery contracts (D23 to D30): the whole of
  "Delivery contracts design" above. It quotes the owner's two decisions of 2026-12-14, says which
  parts the owner decided and which are defaults of the roadmap, and records the economy questions
  of section 4. It defines the week, the daily active players, the budget, the controller with its
  formulas, its rounding, its seed and the argument that it settles, the creation without a tick,
  the delivery line and its timeline, the end of a week, the ranking rule, the Trade Dock gate and
  the weekly bound on the credits issued. It states that there is no limit per player and what
  follows from that. This item also owns the GDD changes of the market redesign and of the
  contracts. Section 9.1 is rewritten for hubs (what a hub is, that each hub has its own prices,
  that a price falls when players sell and rises when they buy, that a hub stops buying when its
  stock is full and stops selling when it is empty, that trading takes a freighter trip and that the
  price is fixed when the freighter leaves). Section 9 gains the delivery contracts: Mars and the
  Moon ask every week for advanced materials, all players fill one large shared demand, the goods
  are used up, the reward per unit is fixed for the week and paid when the freighter arrives,
  unfilled demand lapses, the next contract is smaller and better paid after a partial one and
  larger and paid less after one that was filled early, and contracts open late, at a Trade Dock
  level. Section 9.2 ("Selling vs Keeping") gains delivering as a third use of a finished good.
  Section 7.3 replaces "Trading hub" with the Trade Dock and what its level gives. Section 2.4
  ("Shared markets", "NPCs fill the market") and section 10.2 ("shared markets") are reworded for
  hub prices and shared contracts as the ways players affect each other, and section 10.2 gains the
  contract leaderboard. Step 5 of section 4 says "sell at a trading hub or deliver to a contract".
- **Files:** `docs/adr/0008-*.md`, `docs/adr/0009-hub-markets.md`,
  `docs/adr/0011-delivery-contracts.md`, `docs/adr/README.md`, GDD sections 2.4, 4, 7.3, 9 and
  10.2.
- **Acceptance:** Accepted ADRs. ADR-0009 walks through one trip that sells one commodity and buys
  another, naming each lock, each row written and each ledger entry, with numbers, and through two
  players committing at the same hub at the same instant. ADR-0011 walks through one delivery
  committed before the end of a week that arrives after it, through two players committing
  for the last units of a contract, naming each lock, row and ledger entry, and through four
  weeks of one template with numbers: a partial week, a week filled early, a week on target and
  a week in which the number of active players changes. ADR-0008 lists every
  entry kind with its tag. The GDD describes the market and the contracts a player will see and
  no longer mentions an open market between players.
- **Depends on:** P0-07, P1-01. **Lane:** A.

### P6-02 Wallet and double-entry ledger

- **Scope:** Tables `accounts` and `ledger_entries` (append-only, grouped by transaction, each
  transaction sums to zero, each entry has a kind and an effective time). The tag of each kind
  (faucet, sink or transfer, point 6 of the hub design) is a constant of the domain. Account kinds:
  player wallet, player transit, hub, contract and treasury. Each account stores its balance,
  updated with the entries under a row lock; when one transaction locks several system accounts it
  takes them in ascending account id. A check constraint keeps every balance at or above zero except
  for the system accounts (hub, contract, treasury). A `Ledger` port with `post(transaction)`. A new
  player gets a wallet, a transit account and starting credits from config, paid from the treasury
  so the ledger still sums to zero. The world bootstrap (`P0-11`) creates the treasury. A query
  returns the money supply and the faucet and sink totals per entry kind for a time range. Read
  routes `GET /v1/wallet` (balance and credits in transit; it settles the station first) and `GET
/v1/wallet/entries`.
- **Files:** `db/schema.ts`, migration, `packages/domain/src/ledger/**`, `infra/ledger.ts`,
  `scripts/worldBootstrap.ts`, new `routes/wallet.routes.ts`, contracts,
  `gameconfig/new-station.json`.
- **Acceptance:** Property test: any sequence of posts keeps the global sum at zero, every stored
  balance equal to the sum of its entries, no wallet or transit balance below zero, and the money
  supply equal to the faucet entries minus the sink entries. Test: every entry kind has exactly
  one tag, and a kind without one does not compile. A database
  constraint or trigger rejects an unbalanced transaction. Concurrency test: two transactions that
  post to the same system accounts do not deadlock. Players created before this item have no
  wallet (section 3.8). `docs/database.md` and `docs/route.md` updated.
- **Depends on:** P6-01, P1-09, P0-11. **Lane:** D.

### P6-10a Price scale

- **Scope:** Multiply `base_value_credits` in `resources.json` by 100, so that one unit of the
  cheapest commodity is worth about 100 credits and the rounding of a trade stays below one
  percent. This is a default of the design, not a decision of its own. Update everything that
  reads the values: the config schema and its tests, `gameconfig/README.md`, and any scenario
  that states a value in credits. The leaderboard (`P7-08`) values inventory at these numbers.
- **Files:** `gameconfig/resources.json`, `packages/game-config`, `gameconfig/README.md`,
  scenario tests that read credit values.
- **Acceptance:** Schema test: every `base_value_credits` is a whole number of at least 100. The
  ratios between resources are unchanged. All scenarios pass.
- **Depends on:** P6-01, P0-08. **Lane:** C.

### P6-10b Hub config

- **Scope:** `gameconfig/hubs.json` as in point 1 of the design: hubs with id, name, operator,
  position and commodities, each commodity with `target_stock`, `max_stock`, `base_price`,
  `elasticity` and `spread` (the last two may come from file-level defaults). At least two hubs
  with different commodity lists and prices (for example, a Mars depot that pays well for
  advanced components and a Moon relay that sells water). Base prices are set around the rescaled
  `base_value_credits` of `P6-10a`. The schema and the typed loader in `packages/game-config`.
- **Files:** `gameconfig/hubs.json`, `packages/game-config`, `gameconfig/README.md`.
- **Acceptance:** Schema and cross-reference tests: positions inside the world bounds, resource
  ids exist, no commodity twice in one hub, `target_stock`, `max_stock` and `base_price` positive
  integers with `target_stock < max_stock`, `elasticity > 0`, `0 <= spread < 2`. No test compares
  prices between hubs: hauling is ordinary play. The README documents the file and no longer says
  there is no market.
- **Depends on:** P6-10a. **Lane:** C.

### P6-10c Hub distance in placement

- **Scope:** Add `min_hub_distance` to `map.json` and apply it in the placement rules for stations
  and asteroids (the placement functions that `P1-02` moved to `packages/domain`), so that nothing
  is placed on top of a hub and no station starts next to one.
- **Files:** `gameconfig/map.json`, `packages/game-config`, `packages/domain` (placement), the
  asteroid generation script, `gameconfig/README.md`.
- **Acceptance:** Property test: every generated station and asteroid position is at least
  `min_hub_distance` from every hub. Schema test: the hubs of `hubs.json` are themselves far
  enough apart for a position to exist. Existing development worlds are regenerated (section
  3.8).
- **Depends on:** P6-10b, P1-02. **Lane:** C.

### P6-11 Hub pricing in the domain

- **Scope:** Pure functions for point 2 of the design: `spotPrice`, `tradableQuantities` (the
  most the hub can still buy, `max(0, max_stock - stock)`, and the most it can sell, `stock`),
  `priceRange` (the bid at `max_stock` and the ask at a stock of zero), `quoteSale`,
  `quotePurchase` and `quoteTrip(hubState, lines, commissionRate)`, which prices every line and
  returns the totals, the commission, the new stocks and a typed refusal (`hub_stock_limit` with
  the largest quantity that fits, `price_moved`, `commodity_not_traded`). Stocks and quantities
  are whole numbers, and no function takes a time. `value` is computed with `expm1` as the design
  states. Parameters are arguments, so the item does not need the config file. The API, the web
  estimate and the harness of `P7-06` all call these functions.
- **Files:** `packages/domain/src/hub/**`.
- **Acceptance:** Example tests with the numbers of the design section. Property tests
  (fast-check):
  - the spot price falls as the stock rises, equals `base_price` at `target_stock` and stays in
    the price range for every stock from zero to `max_stock`;
  - stock limits: a sale that would raise the stock above `max_stock` and a purchase of more than
    the stock are refused with the largest quantity that fits, that quantity is accepted, and no
    accepted trade takes a stock below zero or raises it above `max_stock`;
  - path independence: a trade cut into `n` parts ends at exactly the same stock, never pays the
    player more (sale) or costs less (purchase) than the single trade, and differs from it by at
    most `n - 1` credits. When a real-valued total of the single trade or of a part lies within
    the evaluation error of a whole number, its rounding may fall on either side, so the test
    then allows one more credit in each direction. The module exports that error bound. The test
    counts these cases and fails if they are more than a stated small share of its runs;
  - no profitable round trip: for any sequence of sales and purchases by any number of actors at
    a hub that starts at target stock, credits gained are at most
    `base_price * net units delivered`, and at most zero when the net is zero;
  - total paid out: over any such sequence, the credits all actors gained together never exceed
    `(1 - spread / 2) * value(target_stock, max_stock)`;
  - a sale followed by the purchase of the same quantity never costs less than it paid;
  - the average price of a sale falls, and that of a purchase rises, as the quantity grows;
  - changed parameters: a quote with new parameters at an unchanged stock is valid for every
    stock, including a stock above the new `max_stock`, where every sale is refused and
    purchases are priced as usual.
- **Depends on:** P1-02. **Lane:** B.

### P6-12 Hub state

- **Scope:** Tables `hubs` (one row per configured hub: the row that is locked and referenced),
  `hub_commodities` (`hub_id`, `resource_id`, `stock` as `bigint` with a check that it is not
  negative, and the parameters last applied) and `hub_trades` (hub, resource, side, quantity,
  total credits, stock and spot price after the trade, time; no player id is exposed by any
  route). The spot price is stored, not derived later, so that a change of parameters does not
  rewrite the past. The world bootstrap creates missing hubs and commodity rows at `target_stock`
  and one hub account each (`P6-02`), and never changes an existing stock. When the configured
  parameters of an existing commodity differ from the stored ones, it applies the rule of point 4
  of the design under the hub lock: it stores the new parameters and writes a `retune` row to
  `hub_trades` (quantity zero, spot price before and after). A `HubRepository` and
  `withHubLock(tx, hubId)`, the only way to lock a hub, with `FOR NO KEY UPDATE`. There is no hub
  settle: the stored stock is the hub's state. Read route `GET /v1/hubs`: hubs, positions,
  distance from the caller's station and, per commodity, the spot, bid and ask estimates, the
  price range (the bid at `max_stock` and the ask at a stock of zero), the stock against its
  target and its maximum, and the largest quantity the hub can still buy and sell, read without a
  lock and without a write.
- **Files:** `db/schema.ts`, migration, `infra/hub.repository.ts`,
  `apps/api/src/application/hub/**`, `scripts/worldBootstrap.ts`, new `routes/hub.routes.ts`,
  contracts.
- **Acceptance:** Repository tests. Running the bootstrap twice changes nothing, and a hub added
  to the config appears on the next run. Test: after a trade and simulated hours, the route shows
  the same stock and the same prices as right after the trade. Tests for changed parameters:
  after trades moved a stock, a bootstrap run with a changed `target_stock`, `max_stock`,
  `base_price`, `elasticity` or `spread` leaves the stock as it is, writes one `retune` row with
  the spot price before and after, and a second run changes nothing; with a `max_stock` below
  the stock, the route reports that the hub buys nothing and a purchase still works. Concurrency
  tests: two transactions on one hub run one after the other; on two hubs they run in parallel;
  an insert that references a locked hub does not wait. `docs/database.md` and `docs/route.md`
  updated. `docs/architecture.md` gains a hub section.
- **Depends on:** P6-10b, P6-11, P6-02. **Lane:** D.

### P6-07 Trade Dock

- **Scope:** Close D22. Add `trade_dock` to `buildings.json`: cost, duration, power and heat like
  any building, `operational_rules.freighter` (`cargo_units`, `move_speed_units_per_min`) and the
  level stats `max_active_freighters` and `commission_rate`. Domain functions return the
  freighter stats and the commission rate for a level. Update the first-hour scenario of `P2-07`
  so that a new player can afford level 1 in the first session.
- **Files:** `gameconfig/buildings.json`, `packages/game-config`, `packages/domain/src/hub/**`,
  a `TradeDockPanel` stub, building icon entry, scenario test.
- **Acceptance:** Schema tests. Table tests for freighter count and commission by level (the
  commission never rises with the level). The scenario passes. GDD section 7.3 and
  `gameconfig/README.md` updated.
- **Depends on:** P6-10b, P2-03. **Lane:** C.

### P6-13 Trade trips in the station simulation

- **Scope:** Tables `trade_trips` (station, hub, `launched_at`, `arrive_at`, `return_at`, phase)
  and `trade_trip_lines` (side, resource, quantity, final total credits, commission). The trip
  rows are station-owned. Add trips, the wallet balance and the transit balance to `StationState`.
  `simulateStation` applies point 5 of the design: at `arrive_at` the proceeds left in transit
  move to the wallet, and at `return_at` the bought goods enter the inventory and the freighter is
  free, each with a journal entry dated at that time. `nextChangeAt` gains both times. The
  repository saves the transit release through the `Ledger` port with the effective time of the
  step. This item delivers the tables, the repository functions and the settle steps. `P6-05`
  writes the rows.
- **Files:** `db/schema.ts`, migration, station repository, `packages/domain/src/station/**`,
  `packages/domain/src/hub/trip.ts`, journal registry.
- **Acceptance:** Tests with rows inserted by the test: the proceeds are in the wallet on the
  first read after `arrive_at`, with a ledger entry dated `arrive_at`; the goods are in the
  inventory on the first read after `return_at`, also above storage capacity (D7); neither step
  can be applied twice; the result is the same with the worker stopped and running. Split
  invariance property test with a trip and an upgrade in one interval (mining joins this test in
  `P6-09`, so that this item does not wait for `P5-09`). The ledger stays balanced.
  `docs/database.md` updated.
- **Depends on:** P6-12, P1-07b, P4-02. **Lane:** D.

### P6-05 Trade use cases and routes

- **Scope:** `POST /v1/hubs/:hubId/quotes` (an estimate for exact lines: total, average unit
  price and commission per line, the largest quantity the hub can still buy or sell, leg
  duration; it locks and writes nothing), `POST /v1/trade/trips` (commit, with
  `Idempotency-Key`, `P1-10`; body: hub, lines with side, resource, quantity and
  `limit_total_credits`) and `GET /v1/trade/trips` (own trips, active and recent). The commit
  follows point 8 of the design in one transaction. Errors:
  `trade_dock_required`, `no_free_freighter`, `cargo_capacity_exceeded`, `commodity_not_traded`,
  `insufficient_inventory`, `insufficient_funds`, `storage_full`, `hub_stock_limit`,
  `price_moved`.
- **Files:** `apps/api/src/application/trade/**`, new `routes/trade.routes.ts`,
  `routes/hub.routes.ts`, contracts.
- **Acceptance:** Route tests for a sale trip, a purchase trip and a mixed trip whose purchase is
  paid from its own proceeds, for each error, and for a replayed idempotency key (one trip, one
  trade). Tests for the price rules: a quote and a later commit, with no trade at that hub in
  between, give exactly the same totals however far the injected clock advanced; after another
  player's trade, a commit whose limit no longer holds returns `price_moved` and changes no row;
  a second seller gets a lower price as soon as the first has committed, long before the first
  freighter arrives. Tests for the stock limits: a sale line that would raise the stock above
  `max_stock`, and a purchase line for more than the stock, return `hub_stock_limit` with the
  largest quantity that fits and change no row, also when another line of the same trip is
  valid. Test: a player who stays offline has the proceeds and the goods at the fixed times.
  `docs/route.md` updated.
- **Depends on:** P6-13, P6-07, P1-10, P4-02 (the storage check of `storage_full`). **Lane:** E.

### P6-08 Price history

- **Scope:** `GET /v1/hubs/:hubId/commodities/:resource/history` returns price points for a time
  range: one per row of `hub_trades` (the spot price stored with the row, never computed again)
  and one per bucket boundary. A price changes only at a trade or at a change of parameters, so
  it is a step function: the point at a bucket boundary carries the last stored price forward,
  and no sampler or scheduled event is needed. A `retune` row gives two points (before and
  after). `GET /v1/hubs` gains the 24-hour price change and traded volume per commodity.
- **Files:** `infra/hub.repository.ts`, `routes/hub.routes.ts`, contracts.
- **Acceptance:** Tests with a fixed trade set and clock, including a range with no trade (a flat
  line at the last price) and a range with a retune in it: the points before the retune are the
  same before and after the parameters change. An index supports the query (checked with
  `EXPLAIN` in the PR description). `docs/route.md` updated.
- **Depends on:** P6-05. **Lane:** E.

### P6-14 Contract config

- **Scope:** `gameconfig/contracts.json` as in point 3 of "Delivery contracts design": the
  file-level values of the controller (`min_price_permille`, `max_price_permille`,
  `target_fill_permille`, `max_step_permille`, `min_daily_active_players`) and the gate
  (`min_trade_dock_level`), and per issuing hub its `hub_id` and its templates (`resource_id`,
  `base_budget_credits`, `seed_price_credits`). First values: the Mars hub asks for `station_parts`
  and the Moon hub for `rig_kits`, one template each, with the controller values of point 3, a seed
  of 1.5 times the reference value, and a `base_budget_credits` chosen so that the seed demand per
  daily active player is about what one station with a mid-level assembler makes in a week. The
  schema and the typed loader in `packages/game-config`, with a function that returns the price
  range of a template in credits. This item closes D27, D29 and D30 as far as they are config.
- **Files:** `gameconfig/contracts.json`, `packages/game-config`, `gameconfig/README.md`.
- **Acceptance:** Schema and cross-reference tests: every `hub_id` exists in `hubs.json` and appears
  once; every `resource_id` exists and carries the tag `advanced_component`; a hub lists a resource
  at most once; all values are positive whole numbers; `min_price_permille <= max_price_permille`;
  `0 < target_fill_permille <= 1000`; `max_step_permille > 1000`; every `seed_price_credits` lies in
  the price range of its template; every `base_budget_credits` is at least the highest price of its
  template, so that a contract always asks for at least one unit; `min_trade_dock_level` is a level
  the Trade Dock has. A test computes the budget of one week per daily active player from the config
  (the sum of `base_budget_credits`) and the README states it. The README documents the file and the
  controller.
- **Depends on:** P6-10b, P6-07. **Lane:** C.

### P6-15 Contract rules in the domain

- **Scope:** Pure functions for "Delivery contracts design": `weekOf(instant)` (point 2);
  `contractBudget(baseBudget, activePlayerDays, minDailyActivePlayers)`,
  `nextReward(previous, priceRange, controller)` and `contractDemand(budget, reward)` (point 4),
  where `previous` is the reward, the demand, the progress and the fill time of the predecessor, or
  nothing for the seed; `quoteDelivery(contract, quantity, at)`, which returns the reward and the
  new progress or a typed refusal (`contract_closed`, or `contract_demand_limit` with the largest
  quantity that fits); `deliveryAllowed(tradeDockLevel, minLevel)` (point 11); and
  `rankContributions` (point 8). All of them use whole numbers and the rounding of point 4.
  `quoteTrip` of `P6-11` accepts delivery lines beside sale and purchase lines and counts them in
  the outbound cargo. The count of active player days and the config values are arguments, so the
  item needs neither the database nor the config file. The API, the web estimate and the harness of
  `P7-06` all call these functions.
- **Files:** `packages/domain/src/contract/**`, `packages/domain/src/hub/**` (`quoteTrip`).
- **Acceptance:** Example tests with fixed weeks, including the two instants around a Monday 00:00
  UTC, and with the two tables of point 4, week by week. Property tests (fast-check):
  - every instant lies in exactly one week, `opens_at` is a Monday at 00:00 UTC and
    `closes_at - opens_at` is seven days;
  - the budget is a whole number, never falls when the active player days rise, and is the same for
    any count below the floor;
  - the reward is a whole number in the price range, for any predecessor;
  - the step bound: when the predecessor's reward lies in the price range, the new reward is at
    least `ceil(p0 * 1000 / max_step_permille)` and at most `floor(p0 * max_step_permille / 1000)`;
  - the direction: after a partly filled contract the reward does not fall, and it rises by at least
    one credit unless it is at the top of the range; after a contract filled before the target time
    it does not rise, and it falls by at least one credit unless it is at the bottom; after a
    contract filled at or after the target time it is unchanged;
  - with the same budget, the demand does not rise when the reward rises and does not fall when it
    falls; `demand_units * reward_per_unit` never exceeds the budget and is less than one reward
    below it; the demand is at least 1;
  - with the same reward, the demand is proportional to the budget up to rounding;
  - settling: for a simulated supply that never falls when the reward rises and that grows less than
    in proportion to it, the sequence of contracts reaches the target band or a limit of the price
    range within a bounded number of weeks and stays there;
  - for any sequence of deliveries by any number of players, accepted or refused: `committed_units`
    never exceeds `demand_units`, `committed_units` equals the sum of the contributions, and the
    rewards paid equal `committed_units * reward_per_unit` exactly;
  - one player can deliver the whole demand;
  - a delivery cut into parts gives the same reward and the same progress as the single delivery, as
    long as nobody else delivers in between;
  - the largest quantity a refusal reports is accepted, and one unit more is refused;
  - no delivery is accepted at a time before `opens_at` or at or after `closes_at`;
  - the ranking is a total order: more units ranks higher, equal units rank by the earlier
    `reached_at`, and the result does not depend on the input order.
- **Depends on:** P1-02, P6-11. **Lane:** B.

### P6-16 Contract state and weekly creation

- **Scope:** Tables `contracts` (hub, resource, `opens_at`, `closes_at`, `reward_per_unit`,
  `demand_units`, `budget_credits`, `active_player_days`, `committed_units`, `filled_at`; unique on
  hub, `opens_at` and resource; a check keeps `committed_units` between zero and `demand_units`),
  `contract_contributions` (contract, player, `units`, `reached_at`; unique on contract and player)
  and `player_activity_days` (player, UTC day; unique on both). A new account kind, the contract
  account, one per issuing hub (`P6-02`), created by the world bootstrap. Every command inserts the
  activity row of its player and its day in its own transaction when the row is missing, and one
  query counts the rows of registered players over seven days. `ensureContracts(tx, hubId, week)` as
  in point 5 of the design, under `withHubLock`: it reads each template's predecessor and the
  activity count and stores the reward, the demand and the two values they were computed from. The
  bootstrap ensures the current week and schedules `hub.contracts.open.v1` for each issuing hub. The
  handler of that event, scoped to the hub with the generic scope of `P1-04`: it is claimed
  directly, locks one hub and no station, ensures the week of the clock's current time and moves its
  row to that week's `closes_at`. A `ContractRepository` with the reads for the routes of `P6-18`
  (contracts of a week, one contract with a page of its leaderboard, the predecessor of a template).
  Rows are never deleted.
- **Files:** `db/schema.ts`, migration, `infra/contract.repository.ts`,
  `apps/api/src/application/contract/**`, new event handler, `scripts/worldBootstrap.ts`, the
  command path of the station use cases (activity row).
- **Acceptance:** Repository tests. Running the bootstrap twice changes nothing. Handler tests with
  the injected clock: at the boundary it creates the new week's contracts and reschedules itself;
  run twice, or beside a second worker, it creates one set; run three weeks late, it creates only
  the current week, from the latest contract that exists. Test: an activity row appears on a command
  and not on a read or on a settle without a command; two commands on one day leave one row; a
  command just before and one just after 00:00 UTC leave two. Test: the count takes the seven days
  before `opens_at`, ignores guests and applies the floor. Tests for the creation with rows inserted
  by the test: a first contract takes the seed; a partly filled predecessor gives a higher reward
  and a smaller demand; a predecessor filled early gives a lower reward and a larger demand; one
  filled after the target time is repeated; twice the active player days give twice the budget and
  the same reward; the result is the same whether the contract is created at the boundary or two
  days later; a config change alters no existing row. Test: the rows of a closed week are unchanged
  by the creation of the next. Concurrency tests: two `ensureContracts` calls for one hub and week
  create one set; the event handler and a trip commit at the same hub run one after the other and do
  not deadlock. `docs/database.md` and `docs/architecture.md` updated.
- **Depends on:** P6-12, P6-14, P6-15, P6-02, P1-04, P1-07b. **Lane:** D.

### P6-17 Deliveries in the trip simulation

- **Scope:** `trade_trip_lines` gains the side `deliver` and a `contract_id`; the line's final total
  credits is its reward and its commission is zero. The ledger gains the entry kind
  `contract_reward` with the tag faucet. `simulateStation` treats the reward like sale proceeds
  (point 6 of the design): at `arrive_at` everything the trip left in transit moves to the wallet in
  one release, with a journal entry for the reward dated at that time. The settle reads the trip
  rows and the player's accounts only, never a contract row. This item delivers the columns, the
  repository functions, the settle step and the journal entry kinds (delivery committed, reward
  received). `P6-18` writes the rows.
- **Files:** `db/schema.ts`, migration, station repository, `packages/domain/src/station/**`,
  `packages/domain/src/hub/trip.ts`, `packages/domain/src/ledger/**`, journal registry.
- **Acceptance:** Tests with rows inserted by the test: the reward is in the wallet on the first
  read after `arrive_at`, with a ledger entry dated `arrive_at`, also when `arrive_at` is later than
  the contract's `closes_at`; the step cannot be applied twice; the result is the same with the
  worker stopped and running, and the same after the contract row was changed by the test (the
  settle does not read it). Split invariance property test with a delivery line, a sale line and an
  upgrade in one interval. The ledger stays balanced and its faucet and sink totals match the money
  supply. `docs/database.md` updated.
- **Depends on:** P6-13, P6-16. **Lane:** D.

### P6-18 Contract use cases and routes

- **Scope:** `GET /v1/contracts` (the contracts of the current week, or of a past week with
  `?week=`; per contract the hub, the resource, the reward per unit, the demand, the progress, the
  times, `filled_at`, the caller's contribution, whether the caller's station may deliver and the
  Trade Dock level that allows it, and the top of its leaderboard with the caller's rank; for the
  current week also the reward and the demand of the predecessor, so that a client can show how the
  contract changed) and `GET /v1/contracts/:contractId/leaderboard` (paged, with cursor). Both read
  without a lock and are open to every player. When the current week has no rows for an issuing hub,
  they first call `ensureContracts` in a transaction of its own, which takes the hub lock and holds
  no station lock (point 5); a past week is only read. `POST /v1/hubs/:hubId/quotes` and
  `POST /v1/trade/trips` accept delivery lines (`side: deliver`, `contract_id`, `quantity`). The
  commit follows point 8 of the hub design with the checks and writes of point 6 of the contract
  design: in one transaction it lowers the inventory, raises `committed_units` and the contribution,
  writes `filled_at` when the contract becomes full, posts the reward to transit and writes the trip
  line and the journal entry. It refuses a delivery to a contract whose successor exists (point 7).
  New errors: `contract_not_found`, `contract_wrong_hub`, `contract_closed`,
  `contract_demand_limit`, `contract_locked`. Schemas in `packages/contracts`.
- **Files:** `apps/api/src/application/contract/**`, `apps/api/src/application/trade/**`, new
  `routes/contract.routes.ts`, `routes/trade.routes.ts`, `routes/hub.routes.ts`, contracts.
- **Acceptance:** Route tests for a delivery trip, for a trip that sells, buys and delivers at once,
  for each error, and for a replayed idempotency key (one trip, one contribution). Tests for the
  shared demand: a second player sees the progress as soon as the first has committed, long before
  the freighter arrives; two players commit for the last units at the same instant, one succeeds and
  the other gets `contract_demand_limit` with the quantity left, and no row of the refused trip is
  written; one player delivers the whole demand in several trips and no limit stops them; the commit
  that fills the contract writes `filled_at` once, and later refused commits do not change it. Tests
  for the gate: a station below `min_trade_dock_level` reads the contracts and is refused a delivery
  with `contract_locked`, and the same station delivers after the upgrade. Tests for the week
  boundary with the injected clock: a commit one millisecond before `closes_at` counts and is paid
  when the freighter arrives in the next week; a commit at `closes_at` is refused; a commit with a
  time before `closes_at` that runs after the next week's contracts were created is refused; the
  closed contract and its leaderboard are the same before and after that arrival. Test: a delivery
  changes no hub stock and the delivered units are in no inventory. Test: a guest delivers. Test:
  the leaderboard order with equal units follows `reached_at`. Test: with the worker stopped, the
  first read of a new week creates its contracts from the week before. `docs/route.md` updated.
- **Depends on:** P6-17, P6-05. **Lane:** E.

### P6-09 Concurrency and invariant suite

- **Scope:** An integration test that fires several hundred random quotes and trip commits from
  parallel clients, across several hubs and commodities, with station reads and clock advances in
  between, against real Postgres. It then checks all invariants from section 3.2, and that each
  hub's stock equals exactly its seeded stock plus the units sold minus the units bought in its
  `hub_trades` rows, and that replaying those rows through the domain functions in commit order
  gives the stored totals. The random trips include delivery lines, and the clock advances
  cross a week boundary: the suite checks that every contract's `committed_units` equals the sum
  of its contributions and of its delivery lines and never exceeds its demand, that its reward
  and its demand are the values it was created with, that `filled_at` is set exactly when it is
  full, that nothing counted after `closes_at`, that the second week's contracts follow from
  the first week's by the controller of the design (point 4), and that the money supply equals
  the faucet entries minus the sink entries. It also holds the split-invariance property
  test of the station settle with a trade trip, a delivery, a mining operation and an upgrade in
  one interval.
- **Files:** `apps/api/src/application/trade/trade.concurrency.test.ts`, test helpers.
- **Acceptance:** The suite passes repeatedly in CI within a fixed time budget with no deadlock
  error from Postgres. A targeted test commits two trips at one hub at the same instant: both
  succeed, and the second is priced on the stock the first left. A second targeted test commits
  two deliveries for the last units of one contract at the same instant: one succeeds and the
  other is refused. The seed is printed on failure so a run can be reproduced.
- **Depends on:** P6-08, P6-18, P5-09. **Lane:** F.

## 13. Phase 7: Trade UI and Economy Tuning

**Goal.** Players see the hubs on the map, read their prices, plan and send trips from the browser,
follow the weekly contracts and their leaderboards, and the economy is measured and guarded.

**Rationale.** After Phase 6 the market works through the API only. A market that players cannot
read is not a game: prices that differ by hub and move with every freighter need a map and a page
that make those movements visible. A shared contract needs a page that shows its progress and who
contributed. Every credit a player earns or spends in play passes through a hub or a contract, so
the harness in this phase measures prices, stocks, the money supply, and what the contracts issue
against what the spread takes back. It runs the weekly controller of the contracts for several
weeks and shows that it settles. It makes balancing a measured activity, and it gives the open
question of what credits buy (section 4) its numbers.

**Lanes.** `P7-01`, `P7-02` and `P7-03` are retired (see Phase 6).

| Lane | Items                    | Notes                                                                                                  |
| ---- | ------------------------ | ------------------------------------------------------------------------------------------------------ |
| A    | P7-04, P7-05, then P7-10 | Web. P7-04 after P6-08, P7-05 after P6-05. Parallel to each other. P7-10 after P6-18, P7-04 and P7-09. |
| B    | P7-09                    | Map. After P6-12, P5-05 and P7-04: it changes the map route and links to the trip builder.             |
| C    | P7-06                    | Harness. It uses only the domain code of P6-11, P6-13, P6-15, P6-17 and P6-07, and needs P4-08.        |
| D    | P7-07                    | After P6-05.                                                                                           |
| E    | P7-08                    | Read model. After P6-13.                                                                               |

### P7-04 Market page

- **Scope:** Route `/market`: the list of hubs with distance and trip time; per hub, a commodity
  table (bid and ask estimates, the lowest bid and highest ask the hub can reach, stock against
  target, 24-hour change) and a price chart drawn on canvas; a trip builder with sale and purchase
  lines, a cargo bar per leg, a live estimate (computed in the browser with the domain functions
  of `P6-11` and confirmed by the quote route), the commission, the arrival and return times and a
  price tolerance setting that becomes the limit of each line; a confirmation step; own trips with
  countdowns. The tolerance has a default above zero (1 percent, from config), so that a small
  trade by another player between the estimate and the commit does not send the player back to
  the confirmation step. A line the hub cannot take shows the largest quantity that fits. The
  builder opens for a given hub from a URL (`/market?hub=<id>`), which `P7-09` links to. On
  `price_moved` the page shows the new quote and asks again. Data comes through a `useMarketFeed`
  hook that polls while the page is visible (D12).
- **Files:** `apps/web/src/pages/MarketPage.tsx`, `pages/market/**`, `features/market/*`, `App.tsx`,
  `StationLayout.tsx` navigation.
- **Acceptance:** Component and hook tests (polling stops when hidden; the limit sent equals the
  estimate adjusted by the tolerance; the `price_moved` flow; the `hub_stock_limit` flow, which
  offers the largest quantity that fits). The page labels prices as estimates until a trip is
  confirmed. The price range it shows for a commodity is the bid at `max_stock` and the ask at
  a stock of zero from the API, and a commodity whose stock is full or empty is marked as not
  bought or not sold by the hub. `docs/route.md` and `docs/web_architecture.md` updated.
  Empty, loading and error states exist.
- **Depends on:** P6-08. **Lane:** A.

### P7-09 Hubs on the map

- **Scope:** The map read model returns the hubs. The map scene draws them with their own icon. A
  `HubPanel` shows the hub's operator, its commodities with price estimates, the distance, the
  round-trip time of a freighter and a link that opens the trip builder for that hub. Freighters
  on a trip are drawn like rigs.
- **Files:** map read model and `routes/map.routes.ts`, contracts, `apps/web/src/pages/map/**`,
  `HubPanel.tsx`, `gameconfig/game_assets.json`.
- **Acceptance:** Route test: the map contains every configured hub. Component tests for the panel
  with and without a Trade Dock. `docs/route.md` and `docs/web_architecture.md` updated.
- **Depends on:** P6-12, P5-05, P7-04 (the trip builder the panel links to). **Lane:** B.

### P7-10 Contracts page

- **Scope:** Route `/contracts`: the contracts of the current week, grouped by hub, each with its
  resource, reward per unit, a progress bar of delivered against demand, the time left, the player's
  own contribution, and its leaderboard (the top ranks and the player's own row, with a link to the
  full board). Each contract shows how it changed from the week before (reward and demand, each with
  its direction) and one sentence on the rule: a contract that is not filled comes back smaller and
  better paid, one filled early larger and paid less. A selector shows past weeks with their final
  boards. "Deliver" opens the trip builder of `P7-04` for the issuing hub with a delivery line
  filled in (`/market?hub=<id>&contract=<id>`). The trip builder gains delivery lines: they share
  the outbound cargo bar with sale lines, show the fixed reward, and offer the largest quantity that
  fits on `contract_demand_limit`. Contracts are late game (point 11 of the design): the navigation
  entry and the contract list in the `HubPanel` of `P7-09` appear only when the station's Trade Dock
  has reached the level the API reports. Below it, the page opened by its address is read-only,
  names that level and offers no delivery. Data comes through the polling hook of `P7-04` (D12).
- **Files:** `apps/web/src/pages/ContractsPage.tsx`, `pages/contracts/**`, `features/contracts/*`,
  `pages/market/**` (trip builder), `HubPanel.tsx`, `App.tsx`, `StationLayout.tsx` navigation.
- **Acceptance:** Component and hook tests: progress and time left; a filled contract and a closed
  contract offer no delivery; the demand limit flow; the change from the week before in both
  directions and for a first contract, which has none; the board marks the player's own row and
  orders equal units as the API does; a past week is read-only; a station below the gate sees no
  navigation entry and no delivery control, and a station at the gate sees both. The page says that
  a delivery counts when the freighter leaves and is paid when it arrives. Empty, loading and error
  states exist. `docs/route.md` and `docs/web_architecture.md` updated.
- **Depends on:** P6-18, P7-04, P7-09. **Lane:** A.

### P7-05 Wallet and Trade Dock in the station UI

- **Scope:** Credit balance and credits in transit in the shell header, ledger list on the account
  or wallet view, a real `TradeDockPanel` (freighters and their trips, commission, link to the
  market) and a "sell" shortcut from the storage panel.
- **Files:** `StationLayout.tsx`, `StoragePanel.tsx`, `TradeDockPanel.tsx`, `features/wallet/*`.
- **Acceptance:** Component tests. The balance updates when a freighter arrives, without a full
  reload (the arrival is a term of `next_change_at`).
- **Depends on:** P6-05. **Lane:** A.

### P7-06 Economy simulation harness

- **Scope:** A headless program that runs scripted bot players through the domain for simulated
  days: a miner, a refiner, a hauler that buys at one hub and sells at another in two trips, a
  dumper that sells everything at the nearest hub, several contractors of different size that
  assemble advanced materials and deliver them to the weekly contracts (one of them large enough to
  lead every board), and a latecomer that starts in a later week and upgrades its station first. A
  second run repeats the first with the contractors acting as a group that holds back: it stops
  delivering before a contract is full for as long as the reward can still rise, and afterwards
  fills each contract just after the target time. The number of daily active players is an input of
  the run and changes once during it. It uses `simulateStation`, the hub pricing and trip functions
  of `P6-11` and `P6-13` and the contract functions of `P6-15` and `P6-17` directly, so it exercises
  the rules that production runs and needs no database. It reports prices and stock per hub and
  commodity, how long each commodity spent full or empty, the net credits each hub commodity paid
  out against the bound of the design (point 2), the income of each bot in credits per hour and per
  unit, and the wealth distribution. Per simulated week it reports the money supply in total and per
  player, the faucet totals and the sink totals per entry kind (so the contract rewards stand beside
  what the spread and the commission took back), their ratio and the units the contracts destroyed.
  The ratio counts the hubs net (`hub_sale` less `hub_purchase` and `commission`), so that goods
  sold to a hub and bought back do not count as a faucet and a sink of the same credits. Per week
  and contract it reports the daily active players, the budget, the reward per unit, the demand, the
  units delivered, the fill ratio, the time at which it was filled, the step of the reward from the
  week before, whether the reward is at a limit of the price range and the share of its top
  contributor. The credits the contracts can issue in a week are reported as the sum of that week's
  budgets, beside what they did issue. A short run is a CI test; a long run is a script. The report
  format is documented. The harness asserts the rules of the design. It asserts no target for the
  ratio of sinks to faucets and none for what hauling earns: the first is set by the balance pass
  (`P8-08`) once the question of what credits buy is answered (section 4), and the second is
  ordinary play.
- **Files:** `packages/domain/test/harness/**`, `package.json` script `economy:simulate`.
- **Acceptance:** CI test asserts over 8 simulated weeks, with the contracts of the first week at
  their seed:
  - every hub stock stays in `[0, max_stock]` and equals its seed plus the units sold to the hub
    minus the units bought from it;
  - no hub trade creates or removes a unit: the goods of the bots, on their freighters and in
    the hub stocks change in total only through mining, production, construction and deliveries
    to contracts, and a delivery removes exactly the units delivered;
  - no hub commodity has paid out, net, more credits than the bound of the design;
  - once the dumper has filled a commodity, its next sale is refused with `hub_stock_limit`; the
    price there stays where it is while nobody trades, and rises when a bot buys;
  - no contract takes more than its demand, and a delivery committed before a week boundary is
    paid on arrival after it and counts for the week of its commit;
  - the reward and the demand of a contract do not change during its week, and every reward lies
    in the price range of its template;
  - the step bound holds in every week: the reward of a contract is at most
    `floor(p0 * max_step_permille / 1000)` and at least `ceil(p0 * 1000 / max_step_permille)`,
    with `p0` the reward of the week before;
  - the direction holds in every week: the reward does not fall after a contract that was not
    filled, does not rise after one that was, and is unchanged after one filled at or after the
    target time;
  - the controller settles: with the bots and the number of daily active players unchanged, from
    the sixth week on every contract is filled at or after the target time, or its reward is at
    a limit of the price range, and its reward no longer changes; the seed is set too low in one
    run and too high in another, and both settle;
  - in the week in which the number of daily active players changes, the budget changes in
    proportion and the reward follows only from the week before;
  - the credits the contracts issue in a week never exceed the sum of that week's budgets, and
    the report states both numbers for every week;
  - nothing limits the large contractor but the demand: it can deliver more than half of a
    contract, and the report states its share;
  - in the run with the group that holds back, no week pays the group more than that week's
    budgets, whatever was left unpaid the week before, and the reward never leaves the price
    range; the report states, for both runs, the credits the contractors received, the
    units they delivered and the credits per unit, so that the gain of holding back is a number;
  - the report states for every template the number of weeks its reward spent at a limit of the
    price range;
  - the latecomer is refused with `contract_locked` until its Trade Dock reaches the gate, and
    can deliver from then on unless the contract is full;
  - the ledger sums to zero, the change of the money supply in each week equals that week's
    faucet entries minus its sink entries, and the report states the money supply per player for
    each day.
- **Depends on:** P6-13, P6-15, P6-17, P6-07, P4-08. **Lane:** C.

### P7-07 Market abuse guards

- **Scope:** A guest trades like any player (D13, decided by the owner), so no guard depends on the
  kind of account. Add what the price curve does not already give: a cap on one line relative to the
  commodity's target stock (`max_trade_ratio`), a refusal of a sale whose proceeds after commission
  would be zero credits (`zero_proceeds`), and rate limits on the quote and commit routes. An ADR
  records the threat model of point 9 of the design and what is and is not prevented. In particular,
  value can be moved between two accounts through a hub, at the cost of the spread and in the open.
  The threat model names cornering: a rich player buys a commodity until the hub has none, so that
  every other buyer gets `hub_stock_limit` until somebody sells. That is a loss caused by another
  player and so against the cozy pillar. The mitigation is a cap on the units one player can buy of
  one hub commodity per time window, as a share of its target stock (`max_player_buy_ratio` and
  `buy_window_hours`, refusal `player_buy_limit`). It is computed from the player's own trip lines,
  which are station-owned rows, so it needs no new lock. Nothing refills a hub but sales (D21), so
  the cap slows cornering and does not rule it out, and the ADR says so. Filling a hub takes goods
  that a player mined or made, and a full hub that stops buying is what the owner's `max_stock` rule
  intends, so sales get no such cap. The threat model also covers the delivery contracts ("Delivery
  contracts design", point 12). A contract has no limit per player (D28, decided by the owner), so
  the ADR records as accepted that a few large stations can deliver most of a contract and lead its
  board. The mitigation is the size of the demand: it is sized for all active players and for most
  of the week, and it grows when a contract is filled early. No guard is added for it. The ADR also
  names what the controller allows: registered accounts that are kept active only to raise the
  budget, which enlarges the demand and, because they deliver nothing, raises the reward up to the
  top of the price range, and players who hold back deliveries or fill a contract late to keep the
  reward high, which costs them the budget they leave unclaimed and which the price range limits.
  Guests are not counted as active. The rate limit on the commit route covers delivery lines.
- **Files:** trade use cases, `gameconfig/hubs.json`, `packages/game-config`, a new ADR.
- **Acceptance:** Tests for each refusal. Test: a guest completes a sale trip and a purchase
  trip. Test: one player cannot buy more than the cap of one hub commodity within a window,
  whatever the number of trips, and a second player can still buy in the same window. Test: the
  largest single line moves the spot price by at most `e^(elasticity * max_trade_ratio)`.
  Accepted ADR.
- **Depends on:** P6-05. **Lane:** D.

### P7-08 Leaderboard

- **Scope:** `GET /v1/leaderboard` ranks players by net worth: credits in the wallet and in
  transit, plus inventory and goods on freighters at `base_value_credits`, plus building costs.
  Hub prices are not used, so a player cannot move a rank by moving a price. A simple page shows
  it. This is the indirect competition of GDD section 10.2.
- **Files:** new `routes/leaderboard.routes.ts`, a read-model query, a web page.
- **Acceptance:** Tests with a fixed data set. Result is cached for a short, configured time.
- **Depends on:** P6-13. **Lane:** E.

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

- **Scope:** A config-driven objective list (send a rig, build a refinery, refine plates, upgrade a
  building, build a Trade Dock, sell at a hub, upgrade the station further) shown in the shell and
  completed from journal events. No blocking tutorial. The owner decided on 2026-12-14 that a new
  player should focus on upgrading the station and that contracts are late game (D30). So the list
  leads to station upgrades, with the hub sale as the way to turn a surplus into credits. No
  objective mentions a contract, and the shell shows a new player no contract (`P7-10`).
- **Files:** `gameconfig/objectives.json`, `packages/game-config`, a small objectives read model,
  a web component.
- **Acceptance:** Tests for completion detection. A test of the config: no objective refers to a
  contract or a delivery. A new player can finish the list using only what
  the UI shows.
- **Depends on:** P7-04. **Lane:** A.

### P8-02 "While you were away" summary

- **Scope:** On the first load after an absence, summarise journal entries since the last visit:
  resources gained, items produced, freighter trips (proceeds and contract rewards received, goods
  delivered), warnings. It also shows the final result of the contracts the player contributed to
  and that closed since the last visit, read from the contract rows: a contract's close writes
  nothing to a station's journal, because that would be a write from outside the station.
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

- **Scope:** Playwright against the Compose stack: start, mine, refine, send a freighter to a hub,
  see credits.
  Time is controlled as follows. The `Clock` adapter gains an offset that
  `POST /v1/test/clock/advance` increases. The route and the offset exist only when
  `TEST_CLOCK_ENABLED=true`, and config refuses that flag in production. The offset lives in the
  memory of one process, so the end-to-end Compose profile runs the API with
  `RUN_WORKER_IN_PROCESS=true` and no separate worker service: API and agent then share one clock.
  The two-process topology keeps its own coverage in the integration test of `P1-08`. The browser
  keeps real time, so the spec reloads the page after each advance. The profile runs the `migrate`
  and `bootstrap` services of `P0-11` first, so the belt, the system accounts and the hubs with
  their stock exist before the first test.
- **Files:** `e2e/**`, CI workflow, `docker-compose.yml` (e2e profile), `apps/api/src/config.ts`,
  the clock adapter, new `routes/test-clock.routes.ts`.
- **Acceptance:** The spec runs in CI in a few minutes from an empty volume and is stable over
  repeated runs. Config tests: the flag is refused in production, and the route is absent without
  it.
- **Depends on:** P7-04, P0-11. **Lane:** C.

### P8-05 Observability

- **Scope:** Request ids in logs, structured event logs, and a metrics endpoint with event lag,
  failed events, settle duration, trade throughput, the money supply and the faucet and sink
  totals per entry kind (the query of `P6-02`). `/ready` also checks the migration version.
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

- **Scope:** Use the harness and scenarios to tune costs, cycle times, hub parameters and contract
  parameters (`base_budget_credits`, the seeds, the price range, the target fill time, the step
  bound and the Trade Dock gate) toward the pacing targets: sessions of 5 to 15 minutes, a first
  upgrade and a first sale within the first session, the first weeks spent on station upgrades, and
  contracts that all active players together fill in most of a week. No target expects a delivery
  from a new player. The seeds are set close to where the harness settles, so that a new world does
  not spend its first weeks correcting them. Hub parameters are changed while stocks exist, so every
  such change follows the rule of `P6-12`: the stocks stay as they are, and no stock is reset by
  hand. A contract that is open keeps the values it was created with; new contract values apply from
  the next week, and the controller then continues from the last reward, moved into the new price
  range if needed. This item also sets the target for the money supply: the ratio of sinks to
  faucets over a week, with the hubs counted net as in `P7-06`, and the growth of the money supply
  per active player. A template whose reward stays at a limit of its price range in the harness gets
  a new `base_budget_credits`. The economy review proposes sinks at 80 to 100 percent of faucets as
  a starting point, which the spread and the commission alone may not reach. The target is written
  down with the owner's answer on what credits buy (section 4), and it becomes an assertion of the
  harness. This item tunes what exists. It adds no new sink: a sink the owner decides on gets its
  own items.
- **Files:** `gameconfig/*.json`, scenario tests, `gameconfig/README.md`.
- **Acceptance:** All scenarios and the harness test pass. Targets and results are written down,
  among them the budget and the credits issued by contracts per daily active player and week, the
  reward and the fill time at which each template settled in the harness, and the ratio of sinks to
  faucets.
  After the final config is deployed to a world with trades, every hub stock holds the same
  number of units as before and the price history before the change is unchanged.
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

- **Scope:** One SSE stream per session for journal entries and hub prices, fed by Postgres
  `LISTEN/NOTIFY`. The existing polling stays as the fallback. Cut this item if time is short.
- **Files:** new `routes/stream.routes.ts`, `useMarketFeed`, `JournalNotificationsProvider.tsx`.
- **Acceptance:** Tests for reconnect and fallback. An ADR records the choice (D12).
- **Depends on:** P7-04. **Lane:** G.

## 15. Post-MVP and Out of Scope

Not in the MVP. Listed so that scope questions have a written answer.

| Topic                                       | Why it waits                                                                                                                                                                                      |
| ------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Combat, sabotage, theft, any PvP loss       | Excluded by the GDD for good, not only for the MVP.                                                                                                                                               |
| Accumulating heat with factory shutdown     | Option (b) of D6. Possible later on the same kernel.                                                                                                                                              |
| Rig wear and rig tiers                      | GDD section 5.1. Needs a maintenance loop that the MVP does not have.                                                                                                                             |
| Crew mood                                   | Named in GDD section 7.1 with no rules yet.                                                                                                                                                       |
| Automation rules and priorities             | GDD pillar 2.2 and progression track. The MVP has one blueprint per factory and no rule editor.                                                                                                   |
| Trade between players                       | D9: all MVP trade is with NPC hubs. An order book, contracts between players or direct deals need escrow, delivery into another station and abuse guards that the hub design avoids.              |
| Alliances and shared freight                | Needs trade between players first.                                                                                                                                                                |
| Standing orders and trade automation        | Recurring trips, price alerts, multi-hub routes and trade bots. GDD pillar 2.2.                                                                                                                   |
| Recalling a freighter                       | D20, decided by the owner: a committed trip is final.                                                                                                                                             |
| Hubs that open, close or move; price events | Hubs are fixed config in the MVP. World events on prices need a season of data.                                                                                                                   |
| Perks for top contract contributors         | D25, decided by the owner: beyond the MVP. The MVP keeps the final leaderboard of every contract, the data perks need. Standings over several weeks wait with them.                               |
| Limits, tiers or thresholds on a contract   | D28, decided by the owner: the MVP has only the leaderboard. A cap per player or reward tiers can be added with the perks, once the boards of several weeks show whether a few stations dominate. |
| Further credit sinks                        | A credit cost on buildings, goods that only hubs sell and a floor under the commission are recommended by the economy review and not decided (section 4, questions for the owner).                |
| Reputation and station identity             | GDD section 11. Needs a season of market data to mean anything.                                                                                                                                   |
| Multiple stations per player, expansion     | Changes the one-station assumption in schema and UI.                                                                                                                                              |
| Research or technology tree                 | Not in the GDD.                                                                                                                                                                                   |
| Seasons, universe resets, several universes | Operations features for a live game.                                                                                                                                                              |
| Premium currency or any monetisation        | Excluded by D8.                                                                                                                                                                                   |
| Chat and social features                    | Moderation cost.                                                                                                                                                                                  |
| Email or browser push notifications         | Polling and the away summary cover the MVP.                                                                                                                                                       |
| Mobile-first layout or native apps          | The canvas scenes target desktop and tablet.                                                                                                                                                      |
| Localisation                                | English only.                                                                                                                                                                                     |
| Redis, message brokers, read replicas       | Postgres is enough at MVP scale. `AGENT.md` already defers Redis.                                                                                                                                 |
| Admin console and live balancing tools      | Config changes ship through pull requests.                                                                                                                                                        |
| Animated or generated art beyond icons      | The asset scripts stay as they are.                                                                                                                                                               |
