# Beltwork Roadmap: Proof of Concept to MVP

This document plans the work that takes Beltwork from its proof of concept to a playable MVP. It
was grounded in the code as it existed when the plan was written, not only in the other documents.

**Status (2026-12-16).** Every item of the roadmap is merged, the optional `P8-10` included, and
`P8-09` (final documentation) is the last. Section 1 is kept as the starting point the plan was
written against; it no longer describes the code. What the game does today is in `AGENT.md`
("What Is Built Today") and the "As built" line of each item. The questions that remain for the
owner are gathered in section 16.

How to read it:

- Sections 1 and 2 say where the project is and what "MVP" means.
- Section 3 lists engineering standards that apply to every pull request.
- Section 4 lists open design decisions. Each has a recommended default, and the phases below
  assume those defaults. Changing one changes the items that reference it.
- Sections 5 to 14 are the phases. Each item is sized to be one pull request.
- Section 15 lists what is deliberately left out of the MVP.
- Section 16 lists the questions that remain open for the owner.

Item ids have the form `P<phase>-<number>` (for example `P3-02`). Ids are stable. An item that
was split keeps its number and gains a letter (`P0-06a`, `P0-06b`), and a new item takes the next
free number in its phase. An item that is dropped is retired and its id is not reused. The number
therefore does not give the build order. The lane table of each phase and the "Depends on" line of
each item do.

Each item names a **lane**. Within one phase, items in different lanes can be built in parallel on
separate branches, as long as the dependencies listed on the item are already merged.

## 1. Current State Assessment

This section records the proof of concept as the roadmap found it, before Phase 0. It is kept as
the baseline that the phases answer, and every table below describes that starting point, not the
code of today. The items of sections 6 to 14 were written to close these gaps, and their "As
built" lines say what each one did.

### 1.1 What Exists and Works

| Area             | State                                                                                                                                                                                                                                                                                                                | Where                                                                                                               |
| ---------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------- |
| Auth and session | Guest start, email/password, Google sign-in and linking, signed cookie sessions stored in Postgres.                                                                                                                                                                                                                  | `apps/api/src/routes/auth.routes.ts`, `services/auth.service.ts`, `services/session.service.ts`                     |
| Station          | One station per player, 10 slots, one building per type. Build is free and instant. Upgrade is free and takes a fixed 60 seconds, finalised by a domain event.                                                                                                                                                       | `apps/api/src/services/station.service.ts`                                                                          |
| Mining           | Persistent three-phase operation (outbound, mining, returning) with recall, shared asteroid depletion, a haul reserved on the asteroid at launch so that several rigs can work one asteroid (`P5-08`), cargo split by composition and credited to inventory, settled on request by the station simulation (`P5-09`). | `services/mining.service.ts`, `packages/domain/src/station/terms/mining-phase-end.ts`                               |
| Deferred events  | `domain_events` table, handler registry, in-process agent that polls every 10 seconds. A per-station lease lock is taken only by the handlers that ask for it (rig returned, upgrade finalize). The rig-arrived and mining-completed handlers lock only the operation row.                                           | `services/domain-events.service.ts`, `services/domain-events-agent.service.ts`, `services/domain-events/handlers/*` |
| Journal          | Player-facing history with filters and cursor pagination, plus shell banners.                                                                                                                                                                                                                                        | `services/journal.service.ts`, `apps/web/src/pages/JournalPage.tsx`                                                 |
| Map              | Shared world, asteroid generation script, per-player scan snapshots.                                                                                                                                                                                                                                                 | `services/map.service.ts`, `scripts/generateAsteroids.ts`, `map/placement.ts`                                       |
| Web client       | Canvas station and map scenes, panel registry per building type, context providers, due-time refresh timers.                                                                                                                                                                                                         | `apps/web/src/pages/**`, `apps/web/src/hooks/useStationState.ts`                                                    |
| Balancing data   | Resources, buildings, blueprints, asteroid templates, map rules as JSON.                                                                                                                                                                                                                                             | `gameconfig/*.json`                                                                                                 |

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
| Advanced components (`rig_kits`, `station_parts`) have no use. The Trade Dock named in the GDD is not in the building config. "Station level" is referenced by config but does not exist.                                                                         | `gameconfig/resources.json`, `gameconfig/buildings.json` (`station_level_min`), GDD section 6.2                  |
| The starting kit cannot pay for the first building once costs are enforced (25 conductors owned, 30 needed for a fusion reactor).                                                                                                                                 | `gameconfig/new-station.json`, `gameconfig/buildings.json`                                                       |
| Mining outcomes depend on processing order. Asteroid occupancy and depletion are decided when the arrival and completion events are processed, so a late agent can change who mines what.                                                                         | `handlers/station-mining-rig-arrived.handler.ts`, `handlers/station-mining-completed.handler.ts`                 |
| Water upkeep in config cannot be sustained once it is simulated. The reactor burns 0.05 water per second (180 per hour) and life support 0.03 (108 per hour). The starting kit holds 100 water, and a full rig (600 units) on the common asteroid brings back 90. | `gameconfig/buildings.json` (`consumes_per_sec`), `gameconfig/new-station.json`, `gameconfig/asteroids.json`     |
| The world has no bootstrap. The belt exists only after someone runs `npm run asteroids:generate` by hand. Compose does not run it, and nothing seeds the trading hubs, the weekly contracts and the system accounts a market needs.                               | `package.json`, `docker-compose.yml`, `scripts/generateAsteroids.ts`                                             |
| Nothing brings credits into the game over time, and nothing takes finished goods out of it. The GDD names Mars and the Moon as traders and gives them no demand, so advanced components have no buyer who uses them up.                                           | GDD sections 2.4 and 7.2, no contract config in `gameconfig/`                                                    |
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
    it is large: all players together need most of the week to fill it. Its reward and its demand do
    not change during the week. See on the map the Aldrin Cycler that collects the week's
    deliveries: the straight path it follows across the map during the week, and where it is now.
20. Send a freighter to the Aldrin Cycler with deliveries for the week's contracts. The cycler
    crosses the map from one side to the opposite side during the week, on a new random path every
    week, so how long the trip takes depends on where the station lies and on the day. The delivery
    counts toward the shared demand as soon as the freighter is committed, and the goods are used
    up. The reward reaches the wallet when the freighter meets the cycler. A trip that cannot meet
    the cycler before it leaves the map is refused. A player may deliver as much as the demand has
    left. A delivery that would exceed it is refused, with the largest quantity that fits.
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

- One station per player, one shared universe, one currency. Credits are for trading: no building
  and no upgrade costs credits.
- One construction or upgrade at a time per station.
- One active blueprint per factory building.
- All trade is between a player and an NPC hub. Players do not trade with each other.
- A committed trip cannot be recalled. A trip goes to one hub or to the Aldrin Cycler, never to
  both.
- Contracts ask for advanced materials only, a contract belongs to one hub and one week, and a rank
  on a contract leaderboard gives no reward. A contract has no limit per player, no tier and no
  threshold: the leaderboard is all there is. Contracts open at a Trade Dock level and are not part
  of the first session.
- One Aldrin Cycler per week collects the deliveries for the contracts of both issuers. Its path is
  a straight line that is fixed for the week, and nothing a player does changes it.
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
  sum of the sink entries, and transfer entries leave it unchanged. Credits leave a player only
  through `hub_purchase` and `commission` entries: no building cost and no upgrade cost in the
  config contains credits.
- For every contract, `committed_units` equals the sum of its contributions and of its delivery
  lines, never exceeds `demand_units`, and does not change after `closes_at`. The credits paid for a
  contract equal `committed_units` times `reward_per_unit` exactly and never exceed its
  `budget_credits`. `reward_per_unit` and `demand_units` never change after the row is created.
- Every `reward_per_unit` lies in the price range of its template. From one contract of a template
  to the next, the reward changes by at most the factor `max_step_permille / 1000`, up or down. It
  does not fall after a contract that was not filled and does not rise after one that was.
- The credits the contracts issue in a week never exceed the sum of that week's `budget_credits`.
- The path of a contract week never changes after its row is created. Its entry point and its exit
  point lie on opposite sides of the map, and the cycler's position, computed from the path and the
  time, lies inside the map bounds at every instant of the week.
- Every delivery trip meets the cycler inside its week: its `arrive_at` is earlier than the week's
  `closes_at`, its stored meeting point is the cycler's position at `arrive_at`, and a freighter
  that left the station at the commit time can cover the distance to that point by `arrive_at`. A
  trip has trade lines or delivery lines, never both.
- A player has at most one connection-day row per UTC day, and `last_seen_at` never moves back. The
  budget of a contract depends only on the connection-day rows of the seven UTC days before its
  week.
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
- After `P8-07`, the default reverses: every migration preserves player data. `P8-07` has landed,
  so this is the rule now. `docs/deployment.md` ("Migrations preserve player data") states what
  it asks of a migration: no wipe, existing rows converted and tested, new concepts backfilled for
  existing players, and compatibility with the previous release, which runs on the migrated schema
  during a rollout and after a rollback.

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
and that contracts are late game (D30). In a third answer the same day the owner settled the
questions that design had raised and added the Aldrin Cycler: credits are for trading and are not a
building cost (D8), contract prices move between 0.5 and 2 times the base value (D27), the band in
which a filled contract is repeated unchanged is accepted (D27), every registered player counts as a
daily active user and the count is taken from the last connection date (D32), and deliveries are
sent to an Aldrin Cycler that crosses the map during the week (D26, D31). D29, the details of D26,
D31 and D32, and the numbers inside D27 and D30 that the owner did not name are recommended
defaults. The design is in section 12 ("Delivery contracts design"), and the owner's words are
quoted below the table.

Also on 2026-12-14 the owner decided how the content values are first set (D33): a balancing agent
decides the first iteration of every item, quantity, cost, recipe, upgrade, contract, asteroid and
hub value, aiming for a game that is interesting without being complex, and a second agent reviews
that iteration against published game design resources. The config files are the reference for
those values, with no separate content document.

On 2026-12-15 the owner answered the four questions that ADR-0007 and the GDD still left open: the
power check on a mining launch (D34), a floor under the commission (D22), goods that only hubs sell,
and a target ratio of sinks to faucets (D8). Each becomes a config value that the balancing agent of
D33 decides (`P7-12`), and the roadmap names the item that adds each key. The owner's words are
quoted below the table.

The "GDD" column says whether the default changes the game design as written in
`docs/beltwork_game_design_document.md`: "changes" means it contradicts or replaces a statement
there, "adds" means it fixes a rule the GDD leaves open, "no" means it is an engineering choice.

| Id  | Decision                                 | Options                                                                                                                                                                                                                                                                        | Recommended default                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              | GDD                                                                                                         | Decide before                                                                                                                          |
| --- | ---------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| D1  | Simulation model                         | (a) Keep tick-less, event-driven catch-up. (b) Scheduled global tick.                                                                                                                                                                                                          | (a). Keep it and finish it: a pure `simulateStation(state, from, to)` runs on every request and on wake events, and handlers use the event due time. A global tick would cost more, scale worse and discard working code.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        | no                                                                                                          | Decided. Recorded in ADR-0001 (`P0-07`).                                                                                               |
| D2  | Station locking                          | (a) Row lock on `stations` inside the transaction. (b) Lease rows in `simulation_locks`. (c) Postgres advisory locks.                                                                                                                                                          | (a). The lock is `SELECT ... FOR NO KEY UPDATE` on the station row, so an insert that references the station does not wait for it. One mechanism for commands and events. Drop `simulation_locks`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               | no                                                                                                          | P1-05                                                                                                                                  |
| D3  | Quantity representation                  | (a) Integers everywhere. (b) Keep `numeric(20,4)`.                                                                                                                                                                                                                             | (a). Stored amounts, mining cargo and blueprint amounts are whole units. Two things are fractional and each carries a remainder so that nothing is lost and settling stays split-invariant: continuous consumption (reactor water at 0.05 per second, life support at 0.03) keeps one remainder per station and resource, and refinery efficiency keeps one remainder per job.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   | no                                                                                                          | Recommended default. Recorded in ADR-0004 (`P1-09`).                                                                                   |
| D4  | Construction queue                       | (a) One job per station. (b) One per building. (c) Queue with slots.                                                                                                                                                                                                           | (a), as in OGame. It makes the build order a real choice. A second slot can come later as an upgrade.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            | adds                                                                                                        | Recommended default. Recorded in ADR-0005 (`P2-01`).                                                                                   |
| D5  | Station level                            | (a) Remove the concept. (b) Derive it from building levels. (c) Add a "station core" building.                                                                                                                                                                                 | (a) for MVP. Caps come from `max_level`, `buildings_required` and the life support gate. Remove `station_level_min` from config and the sentence from the GDD.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   | changes (section 6.2 caps buildings by station level)                                                       | Decided. Recorded in ADR-0005 (`P2-01`).                                                                                               |
| D6  | Power and heat model                     | (a) Steady-state throttle: factories slow down by `min(1, supply / demand)`. (b) Heat accumulates over time and factories stop at a threshold.                                                                                                                                 | (a). It is tick-less by nature, easy to explain in the UI and never punishes an absent player. Option (b) can be added later on the same kernel.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 | changes (section 6.2 says factories stop when the station overheats)                                        | Decided. Recorded in ADR-0007 (`P4-01`).                                                                                               |
| D7  | Storage overflow                         | (a) Soft cap: deliveries always arrive, but factories and new launches pause above capacity. (b) Hard cap with loss. (c) Hard cap with waiting rigs.                                                                                                                           | (a). Nothing is ever lost, which keeps the no-loss pillar, and the rule is one comparison.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       | adds                                                                                                        | Recommended default. Recorded in ADR-0007 (`P4-01`).                                                                                   |
| D8  | Currency model                           | (a) One soft currency, integer credits, double-entry ledger. (b) Barter only. (c) Soft plus premium currency.                                                                                                                                                                  | (a). Credits are for trading. Decided by the owner on 2026-12-14: credits are not a building cost. Buildings and upgrades cost resources and time only, and credits are earned from contracts and hub sales and spent on hub purchases. Credits move only through hub trades, the commission on them, contract rewards (D23) and the starting grant, all against system accounts. Every ledger entry kind is tagged as a faucet, a sink or a transfer, so the money supply can be measured from the ledger. A hub is not a renewable source of credits: what it can pay out is bounded by its `max_stock`, and the spread is a sink. The renewable source is the contracts of D23, and the sinks are the spread and the commission (section 12, "Delivery contracts design", point 9). Decided by the owner on 2026-12-15: a commission floor, goods that only hubs sell and a target ratio of sinks to faucets are config values that `P7-12` decides (`min_commission_rate`, `hub_buys`, `sink_faucet_target`; see below the table). No premium currency.                                                                                                                                                                      | adds                                                                                                        | Decided. Recorded in ADR-0008 (`P6-01`, amended 2026-12-15).                                                                           |
| D9  | Market mechanism                         | (a) Central limit order book between players. (b) NPC hubs that each price their commodities from a curve of their own stock. (c) Order book where NPCs quote from a price curve.                                                                                              | (b). Decided by the owner on 2026-12-14; it replaces the earlier default (c). Each hub is an automated NPC market, as in Guild Wars 1. Per commodity it stores `stock`, `target_stock`, `base_price`, `elasticity` and `spread`, plus a `max_stock` (the hub stops buying at `max_stock` and stops selling at zero), and its spot price is `base_price * e^(elasticity * (1 - stock / target_stock))`. A trade pays the integral of that curve over its stock change, so volume moves the price and splitting a trade gains nothing. Every trade is between one player and one hub. Players do not trade with each other.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        | changes (sections 2.4, 4 and 8.2 name a market shared by players)                                           | Decided. Recorded in ADR-0009 (`P6-01`).                                                                                               |
| D10 | Market geography                         | (a) One global exchange. (b) Several hubs on the map, each with its own commodity list, stock and prices.                                                                                                                                                                      | (b). Decided by the owner on 2026-12-14. Hubs are fixed map entities from config. Each declares the commodities it trades with its own parameters, so one commodity has a different price at each hub, and choosing where to haul is the trading game. Mars and the Moon are the operators of the hubs.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          | adds                                                                                                        | Decided. Recorded in ADR-0009 (`P6-01`).                                                                                               |
| D11 | Delivery of traded goods                 | (a) Instant. (b) A cargo trip whose duration depends on the distance.                                                                                                                                                                                                          | (b). Decided by the owner on 2026-12-14: buying and selling both need a cargo trip between the station and the hub. Recommended detail: the player gives at commit and receives on delivery. Sold goods leave the station at commit and the proceeds reach the wallet when the freighter reaches the hub. A purchase is paid at commit and the goods reach the station when the freighter is back. No trade delivers into another player's station, so there is no delivery inbox.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               | adds                                                                                                        | Decided. Recorded in ADR-0009 (`P6-01`).                                                                                               |
| D12 | Real-time transport                      | (a) Polling plus due-time refresh. (b) Server-Sent Events. (c) WebSocket.                                                                                                                                                                                                      | (a) for MVP, behind a `useMarketFeed` hook so the transport can change. If push is added, use (b) with Postgres `LISTEN/NOTIFY`. The server only sends, so WebSocket adds cost without benefit. This is the optional item `P8-10`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               | no                                                                                                          | Recorded in ADR-0014 (`P8-10`), which adds (b) and keeps (a) as the fallback.                                                          |
| D13 | Guest accounts and trading               | (a) Guests trade like anyone. (b) Guests can sell but not buy. (c) Guests cannot trade.                                                                                                                                                                                        | (a). Decided by the owner on 2026-12-14: guests can trade. A trade is only ever against a hub's price curve, so there is no resting order to park for an accomplice and no counterparty to favour. Moving value between two accounts through a hub costs the spread and happens in the open. It keeps the frictionless start: a guest can make a first sale in the first session.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                | adds                                                                                                        | Decided. Recorded in ADR-0009 (`P6-01`).                                                                                               |
| D14 | Bootstrap of a new station               | (a) Pre-built core buildings. (b) Larger starting kit, nothing built.                                                                                                                                                                                                          | (a). Reactor, storage, scanner and mining docks at level 1. The scanner is included because the docks require it. The first session starts with a rig to send, not with a wait.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  | adds                                                                                                        | P2-07                                                                                                                                  |
| D15 | When a mining outcome is fixed           | (a) At launch: the rig reserves its haul on the asteroid when it leaves. (b) At arrival and completion, as today: one miner per asteroid, and the haul is whatever is left.                                                                                                    | (a). The outcome is then known from the station's own data, so settling late or with the worker stopped gives the same result, and a rig never arrives to find the rock taken. The asteroid's remaining units drop at launch. A recall returns the part not yet mined. The one-miner-per-asteroid rule is replaced by "an asteroid accepts rigs until its unreserved units reach zero".                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          | changes (several rigs may work one asteroid; a rival's launch, not arrival, is what a player competes with) | P5-08                                                                                                                                  |
| D16 | Existing data before release             | (a) Wipe development databases when a change needs it. (b) Backfill every new concept for existing rows.                                                                                                                                                                       | (a) until the first public deployment, then (b). See section 3.8. Choose (b) from the start only if a database with players to keep already exists.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              | no                                                                                                          | Recommended default. Recorded in ADR-0004 (`P1-09`).                                                                                   |
| D17 | Reactor and life support without water   | (a) As configured: constant burn, no output when dry. (b) Burn only in proportion to load. (c) Constant burn, with a baseline output that needs no water.                                                                                                                      | (c). A dry reactor still supplies a configured baseline that covers idle draw, the mining docks and one rig, so a player who was away never returns to a station that cannot recover. Water buys the output above the baseline. Dry life support holds factories at the efficiency floor and stops nothing. The burn rates are retuned in `P4-08`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               | changes (section 6.2: the reactor and life support consume water with no stated fallback)                   | Decided. Recorded in ADR-0007 (`P4-01`).                                                                                               |
| D18 | What the scanner level gives             | (a) Scan range grows with level. (b) As in config: longer discovery list and a higher chance of rare asteroids.                                                                                                                                                                | (a). The belt is a shared map, not a per-player discovery list, so list size and rare chance have nothing to act on. Delete `asteroid_list_size`, `rare_asteroid_chance` and the `scanner_integration` block.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    | changes (section 6.2 says "level up: rare asteroid")                                                        | Accepted default. Built in `P5-03`.                                                                                                    |
| D19 | When the price of a trade is fixed       | (a) At commit: the hub's stock moves when the freighter is committed, so it always counts cargo in transit, and the price is final. (b) On arrival at the hub.                                                                                                                 | (a). It follows from the owner's requirement of 2026-12-14 that stock counts cargo in transit and that a transaction is priced consistently, and it is the trading counterpart of D15. The player knows the result before the freighter leaves, and nobody can move the price between commit and arrival. The price shown before commit is an estimate. The commit computes it again under the hub lock and is refused if it is worse than the limit the player accepted.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        | adds                                                                                                        | Recorded in ADR-0009 (`P6-01`).                                                                                                        |
| D20 | Recalling a committed trip               | (a) Not possible: a commit is final and is undone only by the opposite trade. (b) A recall reverses the trade at its fixed price. (c) A recall is priced as a new trade at the current price.                                                                                  | (a). Decided by the owner on 2026-12-14: no recall on trading. A free recall would let a player move a hub's price with cargo that never arrives. A mistake is undone by the opposite trade. Nothing is lost by a final commit: its outcome is the one the player confirmed, and no other player can change it.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  | adds                                                                                                        | Decided. Recorded in ADR-0009 (`P6-01`).                                                                                               |
| D21 | Hub stock over time                      | (a) Exponential return to `target_stock` with a half-life per commodity, a closed form of the elapsed time. (b) A constant drift per hour. (c) No drift: only trades move the stock.                                                                                           | (c). Decided by the owner on 2026-12-14: no reversion and no drift, so that volumes are consistent. Hub stock changes only through player trades: every unit in a hub's stock was seeded or sold to it by a player, and every unit a player buys leaves it. A price moves only when somebody trades. It replaces the earlier default (a).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        | adds                                                                                                        | Decided. Recorded in ADR-0009 (`P6-01`).                                                                                               |
| D22 | Station building for trade               | (a) A building is required to trade, provides the freighters and sets the commission. (b) No building: every station has one freighter.                                                                                                                                        | (a). It is the building the GDD called "Trading hub" until 2026-12-14, renamed Trade Dock so that "hub" always means the map entity. Its level raises the number of freighters and lowers the commission, never below the floor `min_commission_rate` of `hubs.json`, a config value decided by the owner on 2026-12-15 that `P6-07` adds and `P7-12` sets. It is not in the pre-built core (D14), and its first level is cheap enough for the first session.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    | changes (until 2026-12-14 section 6.2 named a "Trading hub" that sells on the market)                       | Decided: (a), confirmed by the owner on 2026-12-16. Recorded in ADR-0009 (`P6-01`). Built in `P6-07`.                                  |
| D23 | Source of credits and sink of goods      | (a) Hub stock that drifts back to its target (rejected with D21). (b) NPC delivery contracts that pay credits for goods and use the goods up. (c) Nothing: the starting grant only.                                                                                            | (b). Decided by the owner on 2026-12-14: deliveries to Mars and the Moon are both the item sink and the money faucet. They ask for advanced materials and are requested weekly. Recommended detail: "advanced materials" are the resources tagged `advanced_component` (today `rig_kits` and `station_parts`); a week runs from Monday 00:00 UTC to the next Monday 00:00 UTC; the reward is paid from a contract account of the issuing hub, a system account that may go below zero; delivered goods enter no stock. The goods travel to the Aldrin Cycler (D26, D31) and not to the hub.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      | adds (section 7.4 already describes the contracts)                                                          | Decided. Recorded in ADR-0011 (`P6-01`).                                                                                               |
| D24 | Who can fill a contract                  | (a) Each player gets contracts of their own. (b) Contracts are public and shared by all players.                                                                                                                                                                               | (b). Decided by the owner on 2026-12-14: contracts are publicly shared by all players, and everyone can contribute until the demand is reached. A contract has one demand and one progress number, the same for every player.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    | adds                                                                                                        | Decided. Recorded in ADR-0011 (`P6-01`).                                                                                               |
| D25 | Contract leaderboard and perks           | (a) No ranking. (b) A participation leaderboard per contract. (c) A leaderboard whose top ranks earn perks.                                                                                                                                                                    | (b) in the MVP, (c) beyond it. Decided by the owner on 2026-12-14, and confirmed the same day: "keep just a leaderboard for MVP". The MVP ranks the contributors of each contract and keeps every past board, which is the data the perks need. It gives no perk and has no tier and no threshold (section 15). Recommended detail: rank by units delivered; with equal units, the player who reached the total first ranks higher.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              | adds (section 8.2 lists the ways players compete indirectly)                                                | Decided. Recorded in ADR-0011 (`P6-01`).                                                                                               |
| D26 | How a delivery is made and counted       | (a) Instantly, from the station. (b) By a freighter trip to the issuing hub. (c) By a freighter trip to the Aldrin Cycler: counted when the freighter is committed, paid when it meets the cycler. (d) By a trip to the cycler, counted and paid when it meets the cycler.     | (c). The destination was decided by the owner on 2026-12-14: the resources are sent to an Aldrin Cycler that crosses the map over the week. It replaces the earlier default (b). Recommended detail, which follows from D11, D19 and D20: a delivery trip is a freighter trip of its own to the cycler of the current week (D31) and carries only delivery lines. At commit the goods leave the station and the contract's progress rises, so the progress counts cargo in transit and the demand cannot be oversubscribed. The meeting time is computed at commit from the cycler's path and the freighter's speed, and the trip is refused when the freighter cannot meet the cycler before it leaves the map. The reward reaches the wallet when the freighter meets the cycler, like sale proceeds at a hub. A committed delivery cannot be recalled. With (d), several freighters could aim at the last units and all but one arrive at a filled contract.                                                                                                                                                                                                                                                                  | adds                                                                                                        | Destination decided. The rest is a recommended default. Recorded in ADR-0011 (`P6-01`).                                                |
| D27 | Size and reward of a contract            | (a) A fixed reward per unit and a fixed demand, from config. (b) Balanced automatically from the previous contract of the same hub and resource, with a budget that scales with the daily active players. (c) A price curve, as at a hub. (d) A pool of credits split by rank. | (b). Decided by the owner on 2026-12-14: a contract is a large demand that takes most of the week to complete; a partial contract reduces the amount and increases the value next time; a fulfilled contract increases the amount and reduces the price; the current daily active users multiply the base value; prices fluctuate between 0.5 and 2 times the base value. Recommended detail (section 12, point 4): the budget of a contract is `base_budget_credits` (the roadmap's reading of the owner's "base value") times the average number of daily active players of the seven days before (D32); the demand is the budget divided by the reward per unit; the reward moves so that the contract is full after about 85 percent of the week, by at most a factor of 1.25 per week and, as the owner decided, within 0.5 to 2 times the resource's base value; a contract filled in the last 15 percent of the week is repeated unchanged, which the owner accepted; at a limit of the price range the reward and the amount stop moving; the first contract starts at the base value. Reward and demand are fixed when the contract is created and do not change during the week. No commission is taken on a delivery. | adds                                                                                                        | Range and target band decided. The step bound and `base_budget_credits` are defaults. Recorded in ADR-0011 (`P6-01`). `P6-14`, `P6-15` |
| D28 | Limit per player on a shared contract    | (a) No limit: anyone may deliver up to the demand that is left. (b) A cap per player as a share of the demand. (c) A quota reserved for each player.                                                                                                                           | (a). Decided by the owner on 2026-12-14: the MVP keeps just a leaderboard. The earlier default (b) is withdrawn, with its share cap, its minimum cap and its refusal. One station may deliver most of a contract, and the leaderboard shows it. What limits the effect is the size of the demand: it is sized for all active players and for most of the week (D27), and a contract that is filled early is followed by a larger one. Guests contribute like anyone (D13).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       | adds                                                                                                        | Decided. Recorded in ADR-0011 (`P6-01`).                                                                                               |
| D29 | Demand left at the end of the week       | (a) It lapses. (b) It is carried into the next week. (c) Players are penalised for it.                                                                                                                                                                                         | (a). Recommended default, and what the owner's rule for a partial contract implies (D27): the missing units are dropped, and the next contract of the same hub and resource is smaller and pays more per unit. A contract closes at the week boundary. From then on no delivery to it can be committed. A delivery must meet the cycler before the boundary (D26), so every delivery that counts is also paid within its week. Nobody loses anything when a contract is not filled, so (c) is excluded by the cozy pillars.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      | adds                                                                                                        | Recorded in ADR-0011 (`P6-01`). `P6-14`                                                                                                |
| D30 | When a station can deliver to a contract | (a) As soon as it has a Trade Dock. (b) From a configured Trade Dock level. (c) From a station or player level.                                                                                                                                                                | (b). Decided by the owner on 2026-12-14: planetary contracts are late game, and a new player should focus on upgrading the station. Recommended detail: a delivery needs a Trade Dock of at least `min_trade_dock_level` (first value 3). The commit already reads that level, so the gate needs no new state. Option (a) is simpler, but the Trade Dock is built in the first session (D22), so it would not keep contracts out of the early game. The web client shows no contracts to a station below the gate, and the guided first session leads to station upgrades and never to a contract.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               | adds                                                                                                        | Decided. The gate is a recommended default. Recorded in ADR-0011 (`P6-01`). `P6-14`, `P6-18`, `P7-10`, `P8-01`                         |
| D31 | The Aldrin Cycler                        | (a) One cycler per week collects the deliveries for the contracts of both issuers. (b) One cycler per issuer and week. (c) One cycler per contract.                                                                                                                            | (a). The concept was decided by the owner on 2026-12-14: an Aldrin Cycler crosses the map over the week on a random linear trajectory between opposite sides. Recommended detail (section 12, point 2): each contract week has one cycler. It enters the map on one side at the week's `opens_at` and leaves it on the opposite side at `closes_at`, on a straight line at constant speed. The entry and exit points are drawn from a seeded generator when the week is created and stored on the week's row, so the position is a closed form of the time and nothing ever moves the cycler: no tick, no event and no write. Its speed is the path length divided by the week. The week's row is the lock that covers the week's contracts, in the place of the hub row in the lock order of ADR-0003, so a trip goes to one hub or to the cycler and never to both. Option (a) is what "a cycler" says, lets one freighter carry deliveries for both issuers, and gives the map one path to read. Stations near the week's path have shorter trips, and the path changes every week.                                                                                                                                           | adds (the GDD has no carrier and no moving map entity)                                                      | Concept decided. The rest is a recommended default. Recorded in ADR-0011 (`P6-01`). `P6-14` to `P6-18`, `P7-11`                        |
| D32 | Who counts as a daily active player      | (a) A registered player with at least one command on that UTC day. (b) A registered player whose last connection fell in that UTC day, recorded per day. (c) A snapshot of the last connection dates, taken once a day.                                                        | (b). Decided by the owner on 2026-12-14: count the daily active users properly, from the last connection date, and count every registered player, also below the Trade Dock gate. It replaces the earlier default (a). Recommended detail (section 12, point 4): a connection is an authenticated request. It sets `players.last_seen_at` to the clock's time, at most once every few minutes. One timestamp per player cannot say how many players were connected on each of seven past days, so the first connection of a player in a UTC day also inserts one row for that player and day, and the count is the number of those rows over the seven UTC days before the week, divided by seven. Option (c) needs a job that runs exactly at the end of each day and loses a day when it runs late, so it is a tick. Guests are not counted: the roadmap's default, which the owner's answer does not mention (question 2 below).                                                                                                                                                                                                                                                                                              | no                                                                                                          | Decided. What a connection is and the guest rule are recommended defaults. Recorded in ADR-0011 (`P6-01`). `P6-16`                     |
| D33 | Who sets the first content values        | (a) Each item tunes the numbers it touches. (b) One balancing pass over the whole catalog, then an independent review against published game design references.                                                                                                                | (b). Decided by the owner on 2026-12-14, in the owner's words: "it should decide the first iteration of all items, quantities, cost, crafts, upgrades, contracts, asteroid and trade hubs values. Making the game interesting without being too complex. another agent should review these using online game design resources and references." A Fable balancing agent decides the first iteration of all items, quantities, costs, recipes, upgrades, contracts, asteroid values and trade hub values, making the game interesting without being too complex, and another agent reviews it using online game design resources and references. The config files in `gameconfig/` are the reference; there is no separate content document. Recommended detail: the pass runs once every value it decides has a config home (after `P6-14`, `P6-10c`, `P6-12`, `P4-08` and the Phase 5 config items), and before the harness (`P7-06`), which then measures and tunes from it. Values set by earlier items (`P2-07`, `P4-08`) are working values that this pass may replace, with the scenario tests updated in the same PR.                                                                                                      | no                                                                                                          | Decided. The placement is a recommended default. `P7-12`, `P7-13`                                                                      |
| D34 | Power check on a mining launch           | (a) A launch is refused with `insufficient_power` when generation is below the demand of the buildings that are not factories, with the new rig away. (b) Power refuses nothing and only slows factories.                                                                      | A config rule. Added by ADR-0007 (`P4-01`) on 2026-12-15 with (a) as the recommendation, because D6 names only factories. Decided by the owner on 2026-12-15: the choice is the boolean `station_constraints.launch_power_check` of `buildings.json`, true for (a) and false for (b), which `P4-03` adds with the check and the balancing pass (`P7-12`) decides. Its working value is true. The reactor and life support burn the same water, so they run dry together, and a dry life support holds factories at the floor whatever the reactor gives. Under (b) the D17 baseline therefore changes nothing in play while life support is built. Under (a) the baseline is what lets a dry station launch a rig: a config check, which applies while the rule is on, keeps it above the demand of the docks with one rig away. The check refused nothing until rigs drew power of their own (`P5-07`), and since then it can refuse a second rig to a dry station.                                                                                                                                                                                                                                                             | adds                                                                                                        | Decided. Recorded in ADR-0007 (`P4-01`, amended 2026-12-15). The key comes with `P4-03`, its value with `P7-12`.                       |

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
roadmap: sale proceeds reach the wallet when the freighter arrives at the hub, not at commit (D11).
It was asked again with the contract questions and is still open (question 1 of the contract
questions below).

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
and the cap per player are withdrawn.

The roadmap then put five questions to the owner: whether a contract filled in the last 15 percent
of the week may be repeated unchanged (1), whether the reward may be kept between 1 and 3 times the
base value (2), whether every registered player counts as a daily active user, also below the Trade
Dock gate (3), whether Trade Dock levels and upper building levels should cost credits, as a sink
(4), and whether sale proceeds and rewards are paid on arrival (5). The owner answered, the same
day, in these words:

> - count DAU properly using last connection date
> - credits are for trading, not a buildings cost
> - fluctuate prices between 0,5 and 2
> - 1 3 ok
>
> The resources are sent to a Aldrin Cycler crossing the map over the week on a random linear
> trajectory crossing opposite sides.

The roadmap applies the answer as follows.

1. **The target band is accepted (question 1, D27).** A contract filled in the last 15 percent of
   the week counts as on target and is repeated unchanged (`target_fill_permille` 850).
2. **Prices move between 0.5 and 2 times the base value (question 2, D27).** `min_price_permille`
   becomes 500 and `max_price_permille` 2000, and the first contract of a template starts at the
   base value. The roadmap reads the range as a clamp, as the question did: at a limit of the range
   the reward stops moving, and because the budget is set by the players, the amount stops with it.
   For one number of players the amount of a template therefore varies by a factor of 4 at most. A
   template whose reward stays at a limit has a wrong `base_budget_credits`, which the final balance pass
   corrects (`P8-08`).
3. **Every registered player counts, from the last connection date (question 3, D32).** A station
   below the Trade Dock gate counts. The earlier definition of an active player, one command on that
   day, is withdrawn: a player is active on a day on which they connected. The last connection date
   alone cannot give a count per day, because it holds one instant per player: a player who
   connected on Monday and on Thursday shows only Thursday. So the first connection of each UTC day
   is also recorded as a row, and the count is taken from those rows (section 12, "Delivery
   contracts design", point 4).
4. **Credits are for trading (question 4, D8).** No building and no building level costs credits.
   The proposed credit cost on Trade Dock levels and on upper building levels is withdrawn, and the
   question of what credits buy is closed: they buy goods at the hubs. The sinks of credits are the
   spread and the commission and nothing else, so the money supply grows with the contract rewards.
   The roadmap measures that and sets no target for it (section 12, "Delivery contracts design",
   point 9). The owner's answer of 2026-12-15 (below) makes a floor under the commission, goods
   that only hubs sell and a target for that ratio config values that `P7-12` decides.
5. **Deliveries go to the Aldrin Cycler (D26, D31).** The goods of a contract are no longer flown to
   the hub that issued it. One cycler per week crosses the map on a straight path between opposite
   sides, and a delivery is a freighter trip that meets it. Mars and the Moon stay the issuers: they
   name the contracts and pay the rewards. The design is in section 12 ("Delivery contracts design",
   points 2 and 6).

Question 5 was not answered and stays open (question 1 below).

"Delivery contracts design" in section 12 applies these answers. What stays a recommended
default of the roadmap: that unfilled demand lapses (D29), the step bound of a factor of 1.25,
`base_budget_credits`, the gate (Trade Dock level 3), and the details that the owner's words on the
cycler and on the daily active users leave open, which are the questions below.

The roadmap also reads three of the owner's phrases in one way where another is possible. "Keep just
a leaderboard" is read as: no cap per player, no tier and no threshold (D28). "Multiply the base
value" is read as: the players multiply a budget in credits, so that the amount grows with them and
the reward per unit does not. "Daily active users" is read as registered players only, which the
third answer does not contradict (question 2 below).

**Questions for the owner (contracts and the cycler).** The roadmap proceeds with the recommendation
until they are answered.

1. **Paid on arrival.** Asked twice and not answered. Sale proceeds reach the wallet when the
   freighter reaches the hub, and a contract reward when the freighter meets the cycler, not at
   commit. Recommended: keep it.
2. **Guests are not counted as daily active users.** A guest delivers like anyone (D13) and is not
   counted, because a guest account costs one click and each counted player raises the budget. The
   owner's answer speaks of the last connection date and not of guests. Recommended: keep guests out
   of the count.
3. **What a connection is.** The roadmap counts any authenticated request, so a browser tab that is
   left open and keeps polling counts for every day it runs. The alternatives are to count only a
   login, which is rare because sessions last, or only a command, which the owner's answer replaced.
   Recommended: any authenticated request, the closest to "last connection date".
4. **One cycler for both issuers.** The contracts of Mars and of the Moon are collected by the same
   cycler, so one freighter can deliver to both. The alternative is one cycler per issuer, with two
   paths on the map and two trips. Recommended: one cycler, as the owner's "a" cycler says.
5. **A trip goes to a hub or to the cycler, never to both.** A freighter that delivers to the cycler
   sells and buys nothing on that trip. Recommended: keep the two apart. A trip then has one
   destination and one shared lock (ADR-0003).
6. **A delivery must reach the cycler before it leaves the map.** A trip that would arrive after the
   week's end is refused, so a station far from the exit point cannot deliver in the last minutes of
   the week (at most about 47 minutes with the first values). The alternative is to accept it and
   pay at the exit point. Recommended: refuse, so that a reward is never paid by a cycler that is
   gone.
7. **The middle of the map is closer to the path on average.** A straight path between opposite
   sides is drawn anew every week, so no side of the map is favoured over the weeks, but a station
   near the centre is on average nearer to it than a station in a corner. The difference is
   freighter time, some minutes per trip with the first values, and never the reward. Recommended:
   accept it, and let `P7-06` report the trip time by station position.

Three further additions are defaults and not questions: `spread` is read as a fraction of the spot
price (`ask - bid = spread * spot`), so that one value fits cheap and expensive commodities; the
station building is named Trade Dock (D22); and `base_value_credits` is multiplied by 100 so that
prices round finely (`P6-10a`).

**The owner's answer on configurable values (2026-12-15).** ADR-0007 (`P4-01`, 2026-12-15)
records D6, D7 and D17, and added D34, which goes beyond them, as a question for the owner: should a
mining launch be refused with `insufficient_power` when the station's generation is below the
demand of its buildings other than the factories, with the new rig away? Three ideas of GDD section
7.3 were open questions as well: goods that only hubs sell, bought with credits as a sink; a target
of sinks at 80 to 100 percent of faucets; and a floor of a few percent under the commission. The
owner answered all four on 2026-12-15, in these words:

> all that these values are configureable and will be answered by the game design agent that is
> planned in the roadmap

The game design agent is the balancing agent of D33 (`P7-12`). The roadmap applies the answer as
follows.

1. **The power check on a launch is a config rule (D34).** The boolean
   `station_constraints.launch_power_check` of `buildings.json` turns the check on (true) or off
   (false). `P4-03` adds it with the check, and with it the config bound that keeps the reactor's
   dry baseline above the essential demand with one rig away, which applies while the check is on.
   `P5-07` counts the rig's draw in both. The working value is true, the earlier recommendation,
   and `P7-12` decides it.
2. **Goods that only hubs sell can be configured.** A hub commodity may set `hub_buys` to false:
   the hub then sells it and never buys it (`P6-12` adds the key, `P6-05` refuses the sale). A
   resource that no recipe makes and no asteroid holds, listed only at hubs, is a good that only
   hubs sell; the config can already express that. A purchase is a `hub_purchase` entry, already a
   sink, so the ledger gains no entry kind. Because hub stock does not drift (D21), such a
   commodity's stock is its seed, and the credits it can take in are bounded by it. `P7-12` decides
   whether any such goods exist and what needs them.
3. **The ratio of sinks to faucets has a configurable target.** `contracts.json` gains an optional
   `sink_faucet_target`, a range in permille of the ratio over a week (`P6-14` adds it to the
   schema, absent in the first values). `P7-12` decides whether to set one and its range. The
   harness (`P7-06`) reports each week's ratio against it, the final balance pass (`P8-08`) tunes
   toward it, and no test asserts that the game meets it.
4. **The commission has a configurable floor (D22).** `hubs.json` gains `min_commission_rate`: the
   commission rate of a sale is the larger of the Trade Dock level's `commission_rate` and this
   floor (`P6-07` adds the key, `P6-05` applies it to every sale line). Its working value is 0, no
   floor, and `P7-12` sets it.

## 5. Phase Overview

| Phase | Name                             | Items | Outcome                                                                                                                    |
| ----- | -------------------------------- | ----- | -------------------------------------------------------------------------------------------------------------------------- |
| 0     | Foundations                      | 16    | Green lint and tests, CI, truthful docs, shared packages, safe defaults, world bootstrap.                                  |
| 1     | Simulation kernel                | 11    | Pure domain package, settle-on-request, correct time, robust events, idempotency keys.                                     |
| 2     | Construction economy             | 8     | Buildings cost resources and time, with prerequisites and a queue.                                                         |
| 3     | Production chain                 | 9     | Refinery and assembler run blueprints persistently, offline included.                                                      |
| 4     | Station constraints              | 8     | Storage, power and heat shape what a station can run.                                                                      |
| 5     | Mining depth and the shared belt | 9     | Fixed-at-launch hauls, mining settled on request, yield, scanner range, belt refill, rig costs.                            |
| 6     | Economy core                     | 17    | Wallet, ledger, NPC hubs with stock-driven prices, trips priced at commit, weekly contracts.                               |
| 7     | Trade UI and economy tuning      | 10    | Balancing pass and its review, market and contracts pages, hubs and cycler on the map, harness, abuse guards, leaderboard. |
| 8     | MVP polish and release           | 10    | Onboarding, away summary, end-to-end tests, security, deployment.                                                          |

The total is 98 items, of which one (`P8-10`) is optional. Six ids are retired (see section 12).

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
- The contract items of Phase 6 (`P6-14` to `P6-18`) follow the hub items they build on: config
  after the hub config, state after the hub state, deliveries after trade trips, routes after the
  trade routes. The weekly creation (`P6-16`) is the one item of Phase 6 that needs the generic
  event scope of `P1-04`.
- In Phase 5, `P5-01` to `P5-05`, `P5-08` and `P5-09` need nothing later than Phase 1. `P5-06` and
  `P5-07` need Phase 4.
- The Phase 3 and Phase 4 to Phase 7 arrows are the economy harness (`P7-06`), which needs
  factories and the balanced constraints of `P4-08`.
- The Phase 4, Phase 5 and Phase 6 to Phase 7 arrows are also the balancing pass (`P7-12`), which
  needs every config file to exist.

## 6. Phase 0: Foundations

**Goal.** Every quality gate is green and enforced by CI, the documents tell the truth, and the
shared packages that later phases build on exist.

**Rationale.** Later phases add concurrent, money-like logic. That is not safe to build on a
repository where lint fails, a test flakes, nothing runs on push and the docs describe a different
system. For a portfolio piece this phase is also the first thing a reviewer sees.

**Status.** Implementation has started, in the order of the lane table: `P0-12` first, then
`P0-03` and `P0-04`. `P0-01` and the web lint work (`P0-02a`, then `P0-02b`) run in parallel with
them. CI (`P0-05`) landed early with the gates that already passed. The lint, web test and config
jobs were added together once those gates were green on `master`.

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

- **Scope:** `.github/workflows/ci.yml` on push and pull request, with every gate that is green on
  the day it lands: format, typecheck, API tests with a `postgres:17` service (create
  `beltwork_test`, run migrations) and build. Pin Node with `.nvmrc` (22 when this item landed and
  26 today, matching the Dockerfiles), cache npm, cancel superseded runs. The jobs that are still
  red are not added as allowed failures. They are added by the item that makes them green: web tests
  by `P0-01`, API lint by `P0-04`, web lint by `P0-02b`. Those three items merged before their jobs
  did, so the lint, web and package test and `config:validate` jobs were added together once all
  were green.
- **Files:** `.github/workflows/ci.yml`, `.nvmrc`, `package.json` (`engines`), `README.md`.
- **Acceptance:** The workflow is green on the default branch. A PR with a format error or a
  failing API test is red. `README.md` shows the badge, lists which gates CI enforces, and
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
  update the root README (Node version, test database), check the web README (earlier items had
  already replaced the Vite template), list all config files in `gameconfig/README.md`, and
  renumber the GDD sections, with every reference to a GDD section number in the roadmap. GDD rule
  changes wait for the items that own them: this item marks each GDD statement that a decision of
  section 4 changes, says whether the decision is open or decided, and names the item that
  rewrites the text. Statements that already follow a decided decision are left as they are.
- **Files:** `AGENT.md`, `README.md`, `apps/web/README.md`, `gameconfig/README.md`,
  `docs/beltwork_game_design_document.md`, the GDD section references in `docs/roadmap.md`.
- **Acceptance:** No statement in these files contradicts the code. Each GDD statement that an
  open decision would change carries a note with the decision id, and so does each statement that
  a decided decision replaces.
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
- **As built:** the features share one client, `apps/web/src/api/contractClient.ts`
  (`callRoute`), which takes a route contract, types the request inputs from it and throws
  `ApiRequestError` for a declared error or `ApiContractError` for a body that breaks the
  contract. The camelCase view models of `types/app.ts` stay as the UI's shapes; they are mapped
  from the parsed bodies and take their wire-format fields from the contract types. The web app
  resolves the `@beltwork/source` condition in Vite, Vitest and its tsconfig, so it bundles the
  package sources and needs no package build.
- **Files:** `apps/web/src/api/*`, `apps/web/src/features/*/api.ts` and their mapping modules,
  `apps/web/src/types/app.ts`, `apps/web/vite.config.ts`, `apps/web/tsconfig.app.json`,
  `apps/web/src/test/fixtures/apiResponses.ts` and the web tests that stub `fetch`.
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
  stock, `P6-16` the current contract week with its cycler and its contracts). Add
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
3. `simulateStation(state, lastSimulatedAt, effectiveAt, rules)` in the domain, where `rules` is
   the game config that the simulation reads (`StationRules`, from `P3-02`).
4. Apply the command, if any, in the domain.
5. Save the state and journal entries, and schedule one wake event at the next change.

The wake event is `station.wake.v1`. Each station has at most one, due at
`nextChangeAt(state, rules)`. Both are defined in `P1-07a` and wired in `P1-07b`. Later phases
only add terms to the simulation and to `nextChangeAt` (factories in `P3-02`, mining in `P5-09`).
`P3-08` lets the wake event be due later than the next change when no one outside the station
sees the changes before it (`nextWakeAt`), so that a running factory has no wake per cycle.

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
- **As built:** the package also holds `DomainError`, the pure domain error that `P0-10` announced,
  with a stable code from `DOMAIN_ERROR_CODES`. `registerContractRoute` maps it to an `ApiError`
  through `DOMAIN_ERROR_API_CODES` (`apps/api/src/errors/domain-error.ts`), a table typed over
  every domain code; a code mapped to `null` answers `500`. `evaluateStat` throws its one code,
  `invalid_level`. Placement takes its random source as a required `random01` argument instead of
  defaulting to `Math.random`. `MiningDockRigConfig` keeps the docks' rig slot `level_scaling`
  entry, and the rig capacity is `evaluateStat` of it. `map/asteroid-spawn.ts` stays in the API
  and imports the placement from the package; asteroid generation moves in `P5-04`. Lint also
  forbids `Math.random`, `import()` and every Node and browser global in the package, and its
  build compiles with no ambient types, so Node and browser globals do not compile. A property test found that
  `minedQuantityByElapsedMs` could return one unit short of the target at the exact end of the
  mining phase (floating-point rounding); it now returns the whole target once the mining duration
  has elapsed.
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
- **As built:** the scope is a new enum `domain_event_scope_type` (`station`, `world`) and
  `scope_id`. `station_id` stays, as the foreign key that deletes a station's events with it, and
  the check `domain_events_scope_chk` keeps it equal to `scope_id` for a station and `null` for the
  world. Inserts take the three columns from `stationEventScope` or `WORLD_EVENT_SCOPE`
  (`services/domain-events/event-scope.ts`). Handlers are registered with
  `registerStationDomainEventHandler` or `registerWorldDomainEventHandler`; a world-scoped
  handler's context has no `stationId`, and a row whose handler has the other scope is logged and
  deleted. The claim is `claimDomainEventRow` in `db/row-locks.ts`, beside the other row locks.
  A claim with no station marks its transaction, and `withStationLock` throws in a marked
  transaction, so a world-scoped handler cannot take a station lock through the helper.
  The processor returns `processed`, `not_due`, `superseded` (which replaces `missing`),
  `retry_scheduled` or `failed`. The policy is `DEFAULT_DOMAIN_EVENT_RETRY_POLICY` in
  `services/domain-events/retry-policy.ts`: five attempts, 5 seconds after the first failure,
  doubling, at most 5 minutes. A failure is not recorded if the row was deleted, moved or reset
  between the rolled-back attempt and the bookkeeping. The agent schedules each event at its next
  attempt (`next_attempt_at`, or `due_at` before any failure) and processes every event on its own,
  so one that throws does not stop the others. The `(due_at, processed_at)` index is replaced by a
  partial index on `coalesce(next_attempt_at, due_at)` of pending rows. The deadlock test against a
  recall is the one `P1-05` added in `services/station-lock.test.ts`, which now runs through the
  claim. Migration `0009_event_scheduler_hardening.sql`.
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
- **As built:** `withStationLock`, `lockMiningOperationRow` and `lockAsteroidRow` live in
  `apps/api/src/db/row-locks.ts`, beside `db/advisory-locks.ts`, and a test fails if any other API
  source file contains a locking clause. `withStationLock` returns whether the station exists.
  The processor locks the station before it reads the event row again, and returns `missing` when
  the row is gone by then; the agent lost its lease options and its one-second retry. The upgrade
  command takes the station lock instead of locking its building row. The rig-arrived handler now
  locks the asteroid before it looks for another miner, so two rigs that reach one asteroid
  together are handled one after the other and the second turns around, where before the second
  failed on the active-mining index. The tests are in `db/row-locks.test.ts` and
  `services/station-lock.test.ts`, with helpers in `src/test/rowLocks.ts` that read
  `pg_blocking_pids` instead of sleeping. Migration `0008_drop_simulation_locks.sql`.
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
- **As built:** `StationState` (`packages/domain/src/station/state.ts`) holds the station's id,
  owner, position, `lastSimulatedAt`, its buildings in slot order with their running upgrade
  (`startedAt` and `finishAt`, the timers) and its inventory as a map. Instants are whole
  milliseconds. Mining operations stay outside it until `P5-09`. `assertStationState` checks its
  invariants and throws the new domain code `invalid_station_state`, mapped to `null` (`500`).
  The port is generic over the adapter's transaction handle, `StationRepository<TTx>`, and `save`
  takes the loaded state beside the new one, `save(tx, loaded, next)`, so that it can write only
  the rows that differ without reading them again; it refuses a state that moves the station back
  in time. The port also has `findStationIdOfPlayer`. The table stores only
  `upgrade_started_at`, so the Drizzle adapter, `DrizzleStationRepository`, is built with the
  upgrade duration and derives `finishAt`; `P2-02` removes that setting. The mapper is
  `toStationSnapshot` (`apps/api/src/application/station-snapshot.ts`). The active mining
  operations of the snapshot are read beside the aggregate, and `getStationSnapshotForPlayer` now
  reads in one transaction, still without a lock. Only the snapshot uses the repository: the
  commands keep writing their rows until `P1-07b` and Phase 2. The one repository instance is built by
  `createAppServices` and reached as `AppServices.stationRepository`. A new ESLint block,
  `beltwork/api-application`, keeps Drizzle, `pg`, Fastify, the adapters and the services (all
  but the pure `mining-config.service.ts`) out of `apps/api/src/application`. The byte check is `routes/station-snapshot.test.ts`, recorded before
  the change; the repository tests compare the `xmin` of every row to show which rows a save
  wrote.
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
- **As built:** the simulation runs a list of terms, `STATION_TERMS`
  (`packages/domain/src/station/station-terms.ts`). A term (`StationTerm`, `term.ts`) reports its
  next change (`nextChangeAt`), applies what is due at an instant (`applyAt`) in one of the four
  steps of ADR-0006, section 6 (`STATION_INSTANT_STEPS`), and may have a continuous part
  (`advance`) for the consumption of ADR-0007, which no term has yet. A later term is a new module
  in `station/terms/` and one entry in the list. The one term today is `upgradeCompletionTerm`
  (`terms/upgrade-completion.ts`). `simulateStation` returns the state and the journal entries as
  domain values (`StationJournalEntry`, `journal.ts`, of kind `building_upgrade_completed`, dated
  at the upgrade's `finishAt`); `P1-07b` turns them into journal rows. `from` must equal
  `state.lastSimulatedAt` and `to` must be a whole millisecond not before it, or the new domain code
  `invalid_simulation_interval` is thrown, mapped to `null` (`500`). A change overdue in a stored
  state (an upgrade that finished at or before `lastSimulatedAt`) is applied at its own instant
  without moving the station back, and `nextChangeAt` then returns that past instant.
  Two things were left to the items that first need them. A term received the state and nothing
  else, so no game config reached it: `P3-02` added the config as a last argument of
  `simulateStation`, `nextChangeAt` and every term method (`StationRules`). A term's
  `nextChangeAt` is both the instant the simulation stops at and the instant of the wake event:
  `P3-08`, which wants a wake event later than the next cycle end, has to separate the two. It
  did, with `nextWakeAt` (`wake.ts`).
- **Files:** `packages/domain/src/station/simulate.ts`, `next-change.ts`, `term.ts`, `journal.ts`,
  `station-terms.ts`, `terms/upgrade-completion.ts`, tests (`simulate.test.ts`,
  `simulate.property.test.ts`), `packages/domain/src/errors.ts`,
  `apps/api/src/errors/domain-error.ts` (the mapping of the new code).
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
  `P5-09` closed the gap.
- **As built:** `settleStation(deps, tx, request)` runs the five steps in a caller's transaction
  and `settleStationOfPlayer` opens the transaction, settles, and runs a continuation in it before
  the commit. The use case reaches the database through four ports: the new `StationTransactions`
  (a transaction and `withStationLock`), the repository of `P1-06`, the new `StationJournal` and
  the new `StationWakeSchedule`, with Drizzle adapters in `apps/api/src/infra` built by
  `createStationPorts`. A command is a pure `StationCommand` applied at the settle instant; build
  and upgrade are such commands and still throw their `StationBuildError` (`P2-03` and `P2-04`
  move their rules into the domain). The mining commands and handlers are not commands of the
  settle yet: they settle first (handlers through `settleBeforeHandling`) and then write their
  mining rows directly in the same transaction, which no `nextChangeAt` term reads, so a refused
  launch or recall still rolls the settle back. The routes did not change: the services they call
  settle. The wake upsert skips the update when the row is already pending at the same `due_at`
  with no failure, so a read that does not move the wake writes no event row. The old finalize
  handler settles and deletes its row; its journal entries keep the journal event type
  `station.building.upgrade.finalize.v1`, which the journal filter and the web client use.
  `touchStationSimulationTime` is removed, since every handler settles first. The settle metric
  is `beltwork_station_settle_duration_seconds`, labelled by `trigger` (`read`, `command`,
  `event`) and `result` (`settled`, `rejected`, `missing`, `failed`). The tests are
  `application/settle-station.test.ts` (in-memory ports), `services/settle-station.test.ts` and
  the three wake row cases of `services/station-lock.test.ts`. Tests that seed stations with SQL set
  `last_simulated_at` to the test clock's start, because a settle never moves a station back from
  the database's real time.
- **Files:** `apps/api/src/application/settle-station.ts`, `routes/station.routes.ts`,
  `routes/mining.routes.ts`, handlers, registry.
- **Acceptance:** Integration test with the worker stopped: an upgrade is complete on the first
  `GET /v1/station` after its finish time, and the journal entry carries the finish time. One wake
  row per station after any command; it moves when the next change moves and is deleted when
  there is none. A wake row parked after repeated failures is pending again after the next settle.
  A rejected command leaves the station, the journal and the wake row unchanged. A worker
  processing a station's wake row and a request that settles the same station do not deadlock. Old
  queued finalize events are still handled. The settle duration is a histogram of the metrics of
  `P8-05` (`createAppMetrics`), with a test. `docs/architecture.md` updated, section 4.14 included.
- **Depends on:** P1-07a. **Lane:** A.

### P1-08 Separate worker entry point

- **Scope:** `apps/api/src/worker.ts` runs the agent alone. The API process runs it only when
  `RUN_WORKER_IN_PROCESS=true` (default in development). Graceful shutdown for both. Add a `worker`
  service to Compose.
- **As built:** the switch is `RUN_WORKER_IN_PROCESS` in `env-schema.ts` (where the schema lives;
  `config.ts` only parses it): `true` or `false`, any other value refused, and when unset `true` in
  development and `false` in test and production. A second variable,
  `DOMAIN_EVENTS_POLL_INTERVAL_MS`, sets the agent's poll interval wherever it runs; the
  integration test uses it to make three agents race. The API and the worker share their boot and
  shutdown in `process-lifecycle.ts` (`loadGameConfigOrExit`, `exitOnShutdownSignal`) and their
  service container in `app-services.ts` (`createAppServices`, moved out of `server.ts`). The
  agent's stop function now resolves once the poll and the event in progress have finished, starts
  nothing more, and logs `domain_events_agent_stopped`; the worker's agent keeps the process alive
  (`keepProcessAlive`). Shutdown on SIGTERM or SIGINT closes the server (API), stops the agent,
  closes the pool and exits with code 0; a second signal exits with code 1 at once. The Compose
  `worker` service uses the API image with `node apps/api/dist/worker.js` and has no fixed
  container name, so it scales; `api` sets `RUN_WORKER_IN_PROCESS=false`. `npm run dev:worker`
  starts it locally. `src/worker.test.ts` starts two workers and an API with its agent on one
  database, seeds 40 upgrades due once all three have started, and checks every building rose one
  level, the journal holds one entry each and all three exit with code 0 on SIGTERM.
- **Files:** `apps/api/src/index.ts`, `worker.ts`, `env-schema.ts`, `app-services.ts`,
  `process-lifecycle.ts`, `services/domain-events-agent.service.ts`, `docker-compose.yml`,
  `apps/api/Dockerfile` (comment only), `README.md`, `docs/architecture.md`,
  `docs/adr/0001-tick-less-event-simulation.md` (a dated note: its "What exists today" section
  describes the code on the ADR's date, when the agent ran only in the API process).
- **Acceptance:** Two workers and one API run together in an integration test without double
  processing. README and architecture document describe both modes.
- **Depends on:** P1-04. **Lane:** C.

### P1-09 Integer quantities and data policy

- **Scope:** ADR-0004 for D3 and D16. Migrate `station_inventory.amount` to `bigint` (fractions
  truncated, as section 3.8 allows). Add `consumption_remainder` to the inventory row, in
  millionths of a unit (ADR-0007, section 6) and zero until `P4-03` uses it, so that continuous
  consumption needs no later migration. Add a branded `Quantity` type in the domain and remove
  `Number(row.amount)` conversions.
- **As built:** ADR-0004 records D3 and D16. Migration `0010_integer_quantities` converts each
  amount to `least(trunc(amount), 9007199254740991)` and adds two checks: the amount is at most
  `Number.MAX_SAFE_INTEGER`, so Drizzle reads the `bigint` as an exact `number`, and
  `consumption_remainder` in `[0, 1 000 000)`. `Quantity` is a branded `number` with `toQuantity`,
  `isQuantity`, `addQuantities` and `subtractQuantities` and the new domain code `invalid_quantity`
  (mapped to `500`). `StationInventory` holds `Quantity` values, and `allocateResourceBreakdown`
  returns them. The remainder is not part of `StationState` yet: the repository leaves it untouched
  and `P4-03` adds it. `consumeContinuously` in `quantity.ts` is the exact burn of ADR-0007, section
  6, on which the property test runs, and which `P4-03` will call. The snapshot contract types
  `amount` as a whole number, and the storage panel no longer formats decimals. The migration is
  tested on seeded rows by `apps/api/src/db/migrations.test.ts`, with a reusable `migrateUpTo`
  helper (`apps/api/src/test/migrationTesting.ts`); `db/reset.ts` exports `dropDatabaseSchemas` for
  it. The byte check of `GET /v1/station` now seeds whole amounts.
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
- **As built:** the header is optional: a command without it runs as before, since a required key
  would only make a careless client send a new key with each attempt (`docs/route.md`, section
  1.9). It is applied to all four station commands that exist (build, upgrade, mining launch and
  recall), since each already runs inside the settle of `P1-07b`. The asteroid scan is not one of
  them: it is an upsert of one row, so repeating it only refreshes the scan. A contract marks such a route `idempotent: true`, and the contract then declares
  `422 idempotency_key_reused` (`routes.test.ts` checks both ways). The header is read by
  `registerContractRoute` beside the other inputs, after the session, instead of a Fastify plugin,
  so a missing session still answers `401` first and an invalid key is one more issue of
  `400 invalid_payload`; `http/idempotency.ts` reads it and computes the request fingerprint, the
  SHA-256 of the canonical JSON of the route and the parsed inputs. The use case is
  `settleStationOfPlayerIdempotently` (`application/idempotent-command.ts`) over the new port
  `IdempotencyKeys` (adapter `infra/idempotency-keys.ts`): it takes the station lock, reads the
  key, replays or refuses before any settle, and otherwise stores the response after the command in
  the same transaction. The keys of a player are covered by the station lock, so they take no
  place in the lock order of ADR-0003, which is amended to say so. The table has no status column:
  a refused command rolls back its row, so only `200` responses are stored. The body is a `json`
  column, so a replay sends the same bytes. The cleanup event is `world.idempotency_keys.cleanup.v1`,
  the first world-scoped event type: the world bootstrap creates its one row, and it runs hourly
  and deletes keys older than `IDEMPOTENCY_KEY_RETENTION_HOURS` (24 by default). The web client
  (`contractClient.ts`) sends a new key with each idempotent command and sends it again with the
  same key after a network failure or a `502`, `503` or `504`. Migration `0013_idempotency_keys`.
- **Files:** `db/schema.ts`, migration, `http/idempotency.ts`, `http/contract-route.ts`,
  `application/idempotent-command.ts`, `application/ports/idempotency-keys.ts`,
  `infra/idempotency-keys.ts`, `services/idempotency-keys-cleanup.service.ts`, the cleanup handler,
  `world-bootstrap.service.ts`, `env-schema.ts`, the station and mining routes and services,
  contracts (`idempotency.ts`, route flag, error code), `apps/web/src/api/contractClient.ts`,
  `docs/route.md`, `docs/database.md`, `docs/architecture.md` (section 4.16),
  `docs/web_architecture.md`, ADR-0003.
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
| C    | P2-05, P2-06, P2-08 | After P2-04. API and web in parallel.  |
| D    | P2-07               | Config and scenario test. After P2-03. |

### P2-01 Construction rules in the domain

- **Scope:** Pure functions for cost and duration at a level (`base * multiplier^(level-1)`,
  rounded up), prerequisite parsing (`"life_support:1"`), `max_level`, and the one-job queue (D4).
  Close D5 in ADR-0005 and remove `station_level_min` from config.
- **As built:** `packages/domain/src/construction/` holds `constructionCost` and
  `constructionDurationMs` (whole units and whole seconds, rounded up, given in milliseconds),
  `parsePrerequisite`, `isPrerequisiteMet` and `unmetPrerequisites`, the one-slot queue
  (`CONSTRUCTION_QUEUE_SLOTS`, `isConstructionQueueFull`) and `constructionBlockers`, which lists
  every reason a level may not start with the codes the commands of `P2-03` and `P2-04` answer
  (`max_level_reached`, `prerequisite_not_met`, `construction_queue_full`). ADR-0005 records D4 as
  well as D5. A malformed prerequisite throws the new domain code `invalid_prerequisite`, which the
  API maps to `500`. The config schema now also refuses a cost or time multiplier below 1, so no
  level costs less or builds faster than the one below it. No route charges a cost yet: `P2-03`
  and `P2-04` do.
- **Files:** `packages/domain/src/construction/**`, `gameconfig/buildings.json`,
  `packages/game-config`, GDD section 6.2.
- **Acceptance:** Table tests against hand-computed values for each building. Property tests: cost
  and time grow with level; a met prerequisite stays met after an upgrade.
- **Depends on:** P1-02. **Lane:** A.

### P2-02 Building lifecycle schema

- **Scope:** Give `station_buildings` an explicit `status` (`constructing`, `idle`, `upgrading`)
  and `finish_at`. A building under construction has level 0. Backfill from `upgrade_started_at`.
  The station repository then reads and writes `finish_at`, and loses the `upgradeDurationMs`
  setting from which it derives the finish today (`P1-06`). `assertStationState` must then accept
  level 0 for a building under construction.
- **As built:** migration `0014_building_lifecycle` creates the enum `building_status`
  (`constructing`, `idle`, `upgrading`, the `BUILDING_STATUSES` of the domain) and adds
  `station_buildings.status` (default `idle`) and `finish_at`. It keeps `upgrade_started_at`,
  which now holds the start of a construction as well as of an upgrade. Existing rows with an
  upgrade start become `upgrading` and finish 60 seconds after it; the others stay `idle`. Two
  checks keep the row consistent: `level = 0` exactly when `constructing` (and never below 0), and
  both instants, `finish_at` after the start, exactly when not `idle`. The aggregate keeps one
  timer per building, `upgrade`: a building under construction is a building at level 0 with a
  running `upgrade`, and its status is derived (`stationBuildingStatus`), so the existing upgrade
  completion term raises it to level 1 at its finish with a `building_upgrade_completed` entry
  until `P2-03` gives construction its own entry. `assertStationState` accepts level 0 only for a
  building with a running `upgrade` and no factory job. The repository has no constructor setting
  any more: it reads and writes both instants and writes `status` from the aggregate, and refuses
  to load a row whose `status` does not match. `findBuiltStationBuilding` gives no building while
  it is under construction, so mining docks under construction give no rig (snapshot and mining
  launch). The contract's `status` gains `constructing` and `level` may be 0. No command constructs
  yet, and `BUILDING_UPGRADE_DURATION_MS` stays in the upgrade command until `P2-04`.
- **Files:** `db/schema.ts`, migration, repository, `StationState`, contracts,
  `construction/queue.ts`, `application/station-snapshot.ts`, `services/mining.service.ts`.
- **Acceptance:** Migration test with rows in each legacy state. `docs/database.md` updated.
- **Depends on:** P1-07b. **Lane:** B.

### P2-03 Build with cost, time and prerequisites

- **Scope:** `POST /v1/station/buildings` debits the cost, starts the timer and returns typed
  errors (`insufficient_resources`, `prerequisite_not_met`, `construction_queue_full`). The
  buildable list comes from the catalog (`enabled` flag) and replaces `temporaryBuildableBuildings`.
  Each buildable entry in the snapshot carries cost, duration and unmet prerequisites.
- **As built:** `buildStationBuilding` (`packages/domain/src/station/commands/build.ts`) refuses,
  in this order, an existing type (`building_type_already_exists`), an occupied slot
  (`slot_occupied`), the first blocker of `constructionBlockers` (`prerequisite_not_met`, then
  `construction_queue_full`) and a station that does not hold the cost (`insufficient_resources`,
  with the missing units, through `resourceShortfall`). On success it takes the cost of level 1
  from the inventory and adds the building at level 0 with its construction, which finishes
  `constructionDurationMs(definition, 1)` later. A `max_level_reached` blocker cannot occur for
  level 1 with a valid config, so the command throws `invalid_level` for it. The service keeps
  `invalid_slot_index` and `unsupported_building_type`, which now means a building that is not in
  the catalog or not `enabled`, and throws each refusal as a `StationBuildError`. The three new
  codes answer `409`. The upgrade route is unchanged until `P2-04`: it still ignores cost and
  queue, and refuses a building under construction with `building_already_upgrading`. The column
  `upgrade_started_at` and the aggregate field `upgrade` keep their names and hold the
  construction timer too; renaming them would take a second migration and touch every reader of
  the timer for no change in behaviour (`docs/database.md` says so). A finished construction
  writes its own journal entry: the domain kind `building_construction_completed` and the event
  type `station.building.construction.completed.v1` ("Life Support construction completed!"),
  which the journal filter and the web client's labels know. Each buildable entry carries `cost`
  (`{ resource_key, amount }` lines in config order), `duration_sec` and `unmet_prerequisites`
  (`{ building_type, level, current_level }`); the list holds the enabled buildings of the
  catalog in config order. Route tests are in `routes/station-build.routes.test.ts`. API tests of
  other features no longer build through the route: `test/stationFixtures.ts` places a built
  building with `placeBuilding` or `insertBuilding`, and sets amounts with
  `setStationInventory`; `buildStorage`, `buildReactor` and `buildLaunchSupport` (from `P4-03`)
  place built storage and a built reactor the same way, and the production route tests place
  their refinery and assembler. Until `P2-07` gave new stations their pre-built core, the starting
  resources paid for life support only, so a new player could not reach storage, a reactor,
  mining docks or a refinery, and launched no rig. Since `P2-07` the test server's new station
  still starts bare (`test/testGameConfig.ts`), so these tests keep placing what they need.
- **Files:** `packages/domain/src/station/commands/build.ts`, `routes/station.routes.ts`,
  `station.service.ts`, contracts.
- **Acceptance:** Route tests for each error and the success path, including completion after the
  duration with the worker stopped. A concurrency test shows two parallel builds cannot both spend
  the same resources. `docs/route.md` updated.
- **Depends on:** P2-01, P2-02. **Lane:** B.

### P2-04 Upgrade with cost, time and level cap

- **Scope:** Same treatment for `PATCH /v1/station/buildings/:buildingId`. Remove
  `BUILDING_UPGRADE_DURATION_MS`. Add `max_level_reached`.
- **As built:** `upgradeStationBuilding` (`packages/domain/src/station/commands/upgrade.ts`)
  refuses, in this order, a building the station does not have (`building_not_found`), a building
  that runs a job of its own (`building_under_construction` at level 0, the code the production
  commands already used, and `building_already_upgrading` above, which no longer covers a
  construction), the first blocker of `constructionBlockers` for the next level
  (`max_level_reached`, new, then `prerequisite_not_met`, then `construction_queue_full`) and a
  station that does not hold the cost of the next level (`insufficient_resources`). On success it
  takes that cost and starts the upgrade, which finishes `constructionDurationMs(definition,
level + 1)` later. It reads the definitions of every building of the catalog, so a type that is
  no longer `enabled` can still be upgraded; a building whose type has no definition throws
  `invalid_station_state` (`500`). `resourceShortfall` and the debit (`debitCost`) moved from the
  build command to `station/commands/cost.ts`, shared by both commands. The API constant
  `BUILDING_UPGRADE_DURATION_MS` and the web client's copy of it are gone: each building of the
  snapshot carries `upgrade_started_at` beside `upgrade_finish_at`, from which the canvas draws the
  progress, and `next_level` (the level after `level` with its `cost`, `duration_sec` and
  `unmet_prerequisites`, the fields of a buildable entry; `null` at `max_level`), which the panels
  of `P2-06` can show. The route tests are in `routes/station-upgrade.routes.test.ts`; tests of
  other features that upgrade give the station `TEST_UPGRADE_FUNDS` and read durations with
  `testConstruction` (`test/stationFixtures.ts`), and the settle tests that need a second timed
  change while an upgrade runs store it directly, since the queue refuses a second upgrade.
  `docs/architecture.md` sections 4.3 (snapshot) and 4.4 (build and upgrade rules) were rewritten
  without the word "temporary".
- **Files:** `packages/domain/src/station/commands/upgrade.ts`, `station.service.ts`, routes.
- **Acceptance:** Route tests for cost, duration by level, cap and queue. `docs/route.md` and
  `docs/architecture.md` section 4.3 rewritten without the word "temporary".
- **Depends on:** P2-03. **Lane:** B.

### P2-05 Cancel with refund

- **Scope:** `PATCH ... { "action": "cancel" }` for a running construction or upgrade. Full refund.
  A cancelled new building frees its slot.
- **As built:** `cancelStationConstruction` (`packages/domain/src/station/commands/cancel.ts`)
  refuses a building the station does not have (`building_not_found`) and one that runs neither a
  construction nor an upgrade (`construction_not_running`, a new `409` code). A job that finished
  by the settle instant has completed in the settle's simulation, so cancelling it after its finish
  answers that `409` and refunds nothing; a settled state never holds such a job, so the command
  throws `invalid_station_state` if it is given one. On success it adds `constructionCost` of the
  level the job would have reached back to the inventory through `refundCost`, the inverse of
  `debitCost` in `station/commands/cost.ts`, whatever the storage use. A construction is cancelled
  by removing the building, which the repository deletes, so its slot and type are free; an upgrade
  by clearing its timer, which keeps the level and any factory job. The settle then runs the start
  pass and moves the wake row to the next change, or deletes it. The refund is computed again from
  the config, not stored with the job: it equals the debit unless the config changed that level's
  cost while the job ran, a window ADR-0005 records; storing the cost would need a migration. The
  `PATCH` body is now `updateStationBuildingRequestSchema`, a union on `action` of the upgrade body
  and the new `cancelStationBuildingRequestSchema`, and its contract is renamed from
  `upgradeBuilding` to `updateBuilding`, since it carries both actions (the web client's call was
  renamed with it; the cancel button is `P2-08`). The route handler picks
  `upgradeStationBuildingForPlayer` or `cancelStationConstructionForPlayer` from the action. Route
  tests are in `routes/station-cancel.routes.test.ts`: a cancelled construction restores the
  inventory, deletes the row and the wake row and lets the same type be built in the slot again; a
  cancelled upgrade restores the inventory and moves the wake row back to the reactor's dry
  instant; a cancel after completion answers `409`; a replay with the idempotency key refunds once,
  and of two concurrent cancels only one refunds. Domain property tests show that a cancel right
  after a build or an upgrade gives back the state before it.
- **Files:** domain command, `routes/station.routes.ts`, contracts.
- **Acceptance:** Tests: refund equals debit; cancelling after completion returns `409`; the
  station's wake event (`P1-07b`) moves or is removed. `docs/route.md` updated.
- **Depends on:** P2-04. **Lane:** C.

### P2-06 Construction UI

- **Scope:** `EmptySlotPanel` and `BuildingPanelShell` show cost per resource with owned amounts,
  duration, unmet prerequisites, next-level effect, countdown and cancel. The canvas shows a
  distinct state for buildings under construction.
- **As built:** the web view models carry the snapshot's construction data: each buildable entry
  its `cost`, `durationSec` and `unmetPrerequisites`, each building its `nextLevel`
  (`snapshotMapping.ts`, `types/app.ts`). `pages/station/panels/construction/` holds the pure
  helpers (`constructionOrder.ts`: cost lines with owned amounts, the blockers of one level in the
  order the API checks them, the progress of a running job, duration format) and the components:
  the shared `CostList`, `ConstructionRequirements`, `BuildableBuildingCard` (one per buildable
  entry in `EmptySlotPanel`), `ConstructionProgress` (progress bar and countdown, ticked by the new
  `useNowMs` hook) and `BuildingConstructionSection`, which `BuildingPanelShell` shows in place of
  its old upgrade button. A build or upgrade button is enabled only when no prerequisite is
  unmet, no construction job runs (D4) and the station holds the cost. A refusal (`409`) shows the
  sentence of its code (`constructionErrors.ts`) and reloads the station snapshot, since it
  carries only the code. The canvas draws a building under construction faded inside a dashed
  amber outline with an amber progress bar. `CatalogIcon` (`components/catalog/`) replaces a
  missing icon by its family's fallback. The due-event refresh of `useStationState` also waits for
  constructions, and its known defect is fixed: a past finish time that a reload already ran for
  is retried after one second instead of at once (`dueEventRefreshDelayMs`). Two parts of the
  scope are not built. The cancel button: the cancel command of `P2-05` was built in parallel, so
  the button is the follow-up item `P2-08`. The next-level effect: the snapshot carries no effect
  of a level yet, so the panels name only the level (`Next level: 1 -> 2`); `P4-06` gives the
  snapshot the station's figures and shows the effect of the next level in the panels.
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
  machine of `P5-01`. `P5-02` left the haul as it was (`min(cargo, units left)`) and made the
  mining time depend on the docks level and the asteroid's yield: the scenario times the mining
  phase of a round trip at `miningRateUnitsPerMin` of `packages/domain/src/mining/rate.ts`.
- **As built:** `new-station.json` gains `startup_buildings`, each a `building_id`, a `slot_index`
  and a `level`: the fusion reactor, storage, the scanner and the mining docks, at level 1 in slots
  1 to 4. The schema refuses a building or a slot listed twice, and two reference rules check that
  each startup building exists at a level it can reach (`startup-buildings-exist`) and that the
  startup buildings meet each other's prerequisites (`startup-building-prerequisites-met`). The
  API checks at boot that every slot is one of the `STATION_SLOT_COUNT` slots
  (`assertStartupBuildingSlots` in `apps/api/src/game-config.ts`, which `loadApiGameConfig` runs
  through the new `apiGameConfigFromCatalog`). `createStationForPlayer` inserts the startup
  buildings, built and idle, in the station's creation transaction; it schedules no wake event,
  which the first settle does. No migration: stations created before this item keep their
  buildings (section 3.8). The starting water rises from 100 to 200, so the kit (still 50 metals,
  25 conductors and 15 carbon materials) pays for life support, the prerequisite of the refinery
  that the core lacks, and keeps the reactor and life support burning until the first rig comes
  home; the other values are unchanged and remain working values for `P4-08` and `P7-12` (D33).
  The scenario plays the mining state machine of `P5-01` through `simulateStation`, which did not
  exist when this item was written, instead of computing round trips beside it: the player builds
  the next building of its plan (the missing prerequisites of the refinery, then the refinery) as
  soon as the station pays for it, sends every free rig to an asteroid of the most frequent
  template at the expected distance to the nearest one (559 map units), and lets the station run
  to its next change. The budget is 20 minutes, which `gameconfig/README.md` records as the
  pacing target; with the current config the refinery is built after about 17 minutes, and a run
  with a refinery three times as costly misses the budget. The target is not a config value,
  since nothing in the game reads it: it is the constant `REFINERY_BUDGET_MS` of the scenario
  test, stated in the README. Like the values it guards, it is a working value that the
  balancing pass (`P7-12`) owns and may change with them. An item that retunes values before
  that pass (`P4-08`, `P5-02`, `P3-09`) keeps the scenario within the target and does not move
  it. The scenarios load the config with
  `@beltwork/game-config/loader`, so `packages/domain/test` has its own `tsconfig.json` with the
  Node types, the ESLint block `beltwork/domain-scenarios` allows that import there, and the
  domain's Vitest config resolves the workspace sources as the API's does. The API test server
  keeps a bare new station: `test/testGameConfig.ts` injects the repository config without startup
  buildings, so the tests of other features still place exactly what they need, and
  `routes/starter-station.routes.test.ts` runs on the repository config as it is: a new station
  has its core and its kit, launches a rig at once, pays for life support, and from its first
  read burns the water of its reactor since the creation instant and has its wake event.
- **Files:** `gameconfig/new-station.json`, `packages/game-config`, `station.service.ts`
  (`createStationForPlayer`), `packages/domain/test/scenarios/first-hour.test.ts`.
- **Acceptance:** The scenario test passes and fails if costs are raised beyond the budget. A
  route test shows a new station can launch a rig at once. `gameconfig/README.md` documents the
  file.
- **Depends on:** P2-03, P1-02. **Lane:** D.

### P2-08 Cancel button in the construction panels

- **Scope:** Follow-up of `P2-06`, which was built in parallel with the cancel command of `P2-05`
  and so left the button out. `ConstructionProgress` (the running construction or upgrade in
  `BuildingPanelShell`) gains a cancel button that sends `PATCH ... { "action": "cancel" }` for
  the building and applies the snapshot the API answers. It says that the full cost comes back. A
  cancelled construction frees its slot, so the page then shows the empty slot's panel. A refusal
  (`409`, the job completed in the meantime) shows the sentence of its code and reloads the
  station snapshot, like the build and upgrade refusals (`constructionErrors.ts`).
- **As built:** `cancelStationConstruction` (`features/station/api.ts`) sends the cancel and maps
  the snapshot it answers, and `useStationState` runs it as `cancelConstructionById` through
  `runStationCommand`, which applies that snapshot. The panel context gains
  `onCancelConstruction`. `ConstructionProgress` shows `Cancel construction` or `Cancel upgrade`
  with the line `Cancelling gives the full cost back to the station.`, disabled while a station
  action is pending. It hides the button once the countdown reaches the finish (`Finishing...`),
  since the API then answers `409 construction_not_running`. `StationHomePage` keeps the slot
  selected after a cancel: the answered snapshot no longer holds a cancelled construction, so the
  panel becomes the empty slot's. `constructionErrors.ts` gains the `cancel` command, the sentence
  of `construction_not_running` and that of `404 building_not_found`, which a construction already
  cancelled in another tab answers (`docs/route.md`); both reload the snapshot. It also gains the
  sentence of `life_support_level_too_low`, the one `409` code of the upgrade route that had none. The button asks for
  no confirmation: a cancel gives the whole cost back, so a wrong click loses only the time spent.
- **Files:** `apps/web/src/features/station/api.ts`, `hooks/useStationState.ts`,
  `pages/station/StationHomePage.tsx`, `pages/station/panels/construction/*`.
- **Acceptance:** Component tests: the button shows only while a construction or an upgrade runs,
  a click sends the cancel for that building, a refusal shows its sentence and reloads the
  snapshot, and the panel of a cancelled construction closes or shows the empty slot.
  `docs/web_architecture.md` section 11.2 updated.
- **Depends on:** P2-05, P2-06. **Lane:** C.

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

- **Scope:** Extend `simulateStation` with factory cycles as ADR-0006 specifies: start, complete,
  block on `missing_inputs` or `storage_full` (capacity stubbed until Phase 4), unblock when inputs
  arrive, finish a batch target, and the order of section 6 of the ADR at one instant. Include speed
  and output efficiency by building level, with the remainder in thousandths. Provide the start
  pass as one domain function that every command calls before it saves. In config, delete the
  blueprint `mode` and `global_rules.continuous_blueprint_behavior` and `batch_blueprint_behavior`,
  add `global_rules.efficiency_scaling_stat` with its cross-file check, and rewrite
  `duration_formula` to the formula of the ADR.
- **As built:** the config reaches the terms as an extra input of the simulation, not by building
  the terms from the catalog: `StationRules` (`station/rules.ts`) holds the blueprints and the
  speed and efficiency `level_scaling` entries of each building that runs one, and
  `stationRulesFromCatalog(catalog)` builds it. The API builds it once at boot, in
  `loadApiGameConfig` (`AppServices.stationRules`), and the settle use case of `P1-07b` passes it
  to `simulateStation` and `nextChangeAt`; every station state the API builds has `job: null`
  until `P3-03`.
  `simulateStation(state, from, to, rules)`, `nextChangeAt(state, rules)`,
  `runStartPass(state, rules)` and every method of a term take it as their last argument, so `STATION_TERMS` stays a list of constants and a test passes
  small rules of its own (`test-support/station-rules.ts`). A building of the aggregate carries
  its `job` (`FactoryJob`, `station/factory.ts`): `running` with its cycle, `blocked` with its
  reason, `completed`, or `pending`, the state of a job between the end of its cycle (or its
  placement by a command) and the start pass of the same instant, which `assertStationState`
  refuses in a stored state. Two terms run the factories: `factoryCycleEndTerm`
  (`terms/factory-cycle-end.ts`, step `arrivals`) reports the earliest cycle end and adds the
  outputs there with the remainders, and `factoryStartPassTerm` (`terms/factory-start-pass.ts`,
  step `start_pass`) starts or blocks every pending and blocked job in slot order at every
  instant. The start pass reports `lastSimulatedAt` as an overdue instant when a stored job waits
  for it, so such a state starts the job on the next settle. `runStartPass` runs steps 3 and 4
  of an instant at `lastSimulatedAt`, for the commands. Both terms work on `FactoryFloor`
  (`factory-floor.ts`), a mutable working copy of the jobs and of the inventory as an array
  indexed by resource. A term may have a fast path, `skipAhead`, which the simulation calls when
  the term reports the earliest instant and no other term reports one before the bound it passes:
  the cycle end term replays the run of cycle ends up to that bound on one floor, with the start
  pass at each of them, instead of building a state per instant. The property tests compare it
  with `REPLAY_TERMS` (`test-support/replay-terms.ts`, the terms without fast path), also on
  stations whose two factories run for hours, and unit tests pin the bound of the fast path. A
  remainder of zero is not stored in `outputRemainders`, and a batch that completes drops its
  remainders (ADR-0006, section 3). `removeUnrunnableFactoryJobs` removes a job whose
  blueprint the config no longer runs in its building; the simulation throws
  `invalid_station_state` for such a job. Factory changes wrote no journal entry: `P3-07` added
  them. `nextChangeAt` still reports every cycle end, so the wake event was due at each one until
  `P3-08` separated the wake instant: the wake may be due later than the next change of the state
  when no one outside the station sees the changes before it (ADR-0003, section 3, amended). The
  station repository loads every building with `job: null` and refuses to save a job until
  `P3-03`. The benchmark (`station/simulate.bench.ts`, `npm run bench -w @beltwork/domain`)
  settles 30 days of a refinery feeding an assembler, both running all the time, in about 7 ms
  with both factories at level 1 and 18 ms at level 10 (the replay without fast path takes about
  170 ms and 500 ms), and fails above 50 ms. `apps/api/src/game-config-factory.test.ts` builds the
  rules from the real config and checks worked example 1 of ADR-0006 against it.
- **Files:** `packages/domain/src/station/factory.ts`, `factory-floor.ts`, `rules.ts`,
  `state.ts`, the factory terms in `station/terms/` (`factory-cycle-end.ts`,
  `factory-start-pass.ts`) with their entries in `station-terms.ts`, the config input and the fast
  path in `term.ts`, `simulate.ts` and `next-change.ts` (`P1-07a`), tests and the benchmark,
  `apps/api/src/infra/station.repository.ts`, `gameconfig/blueprints.json`,
  `packages/game-config`, `gameconfig/README.md`.
- **Acceptance:** Unit tests for each transition, including the cases kept from P0-12. Property
  tests: conservation of inputs and outputs, split invariance with two chained factories, and no
  negative inventory. A benchmark shows 30 simulated days settle in well under 50 ms.
- **Depends on:** P3-01, P1-07a. **Lane:** A.

### P3-03 Factory job persistence

- **Scope:** Reshape `factory_jobs` for the model of ADR-0006 (`status`, `blocked_reason`,
  `cycle_started_at`, `cycle_duration_ms`, `cycle_output_permille`, `cycles_completed`,
  `target_cycles`, and `output_remainder` with one remainder in thousandths per output line), at
  most one job per building. Extend the station repository: it loads and saves the `job` of each
  building of the aggregate (`P3-02` left it loading `null` and refusing to save a job), and every
  loaded state goes through `removeUnrunnableFactoryJobs` before it is simulated (ADR-0006, Known
  gaps), so the repository or the settle use case needs the `StationRules`.
- **As built:** migration `0015_factory_job_persistence` deletes the old rows (no code ever wrote
  them), adds the enums `factory_job_status` (`running`, `blocked`, `completed`; a `pending` job is
  never stored) and `factory_blocked_reason`, keeps the names `factory_building_id` and
  `blueprint_key`, and drops `selected_at`, `due_at`, `completed_at` and `idempotency_key`, since
  commands keep their keys in `idempotency_keys` (`P1-10`). `output_remainder` is a `jsonb` object
  from resource key to thousandths, the `outputRemainders` map of the domain. Checks tie the cycle
  columns to `running`, `blocked_reason` to `blocked` and the target to `completed`, and keep every
  remainder a whole number from 0 to 999. The mapping between a job and its columns is
  `infra/factory-job-rows.ts`. A job keeps its row while its building has one: a change of the
  job, or a new job that replaces it, updates the row. The settle use case, not the repository,
  calls `removeUnrunnableFactoryJobs`, since it is a game rule and the use case already holds the
  `StationRules`; it simulates the cleaned state and saves against the state as loaded, so the
  row of a removed job is deleted. The repository refuses to load a job row whose building is not
  one of the station's.
- **Files:** `db/schema.ts`, migration, `infra/station.repository.ts`,
  `infra/factory-job-rows.ts`, `application/settle-station.ts`.
- **Acceptance:** Repository round-trip tests. `docs/database.md` lists every column.
- **Depends on:** P3-02. **Lane:** B.

### P3-04 Production commands and routes

- **Scope:** `PUT /v1/station/buildings/:buildingId/production` (blueprint, mode, optional batch
  count) and `DELETE` (stop and return the inputs of the running cycle), as section 7 of ADR-0006
  specifies: a start replaces the building's job and is never refused for missing inputs. Check
  ownership, building type and `building_level_min`, and set an upper bound on the batch count.
  A start places the new job as `pending`. Every command and every handler that changes the
  inventory, a level or a job calls the start pass of `P3-02` (`runStartPass`) before it saves
  (section 6 of the ADR), the rig-returned handler included until `P5-09`.
- **As built:** the domain commands are `startFactoryJob` and `stopFactoryJob`
  (`packages/domain/src/station/production.ts`). They return the changed state or a refusal whose
  code is the API error code: `building_not_found`, `blueprint_not_found`,
  `blueprint_not_runnable_in_building`, `building_under_construction` (a level 0 building, `P2-02`),
  `building_level_too_low`, `invalid_batch_count`, and `factory_job_not_found` for a stop. The
  upper bound on the batch count is config, `global_rules.max_batch_cycles` of `blueprints.json`
  (1000, `StationRules.maxBatchCycles`), whose schema keeps it within the `integer` range of the
  `factory_jobs` columns; the body schema only asks for a whole number of at least 1. The start
  pass is not called by each command: the settle use case runs `runStartPass` after every
  command (`application/settle-station.ts`), so the build and upgrade commands, and those that
  replace them, get it too, and the entries it returns since `P3-07` reach the journal. The
  rig-returned handler needs nothing more: with `P5-09`, which merged first, a rig's return is a
  term of the simulation that credits the cargo before the start pass of the same instant, so the
  `startPassOnly` settle that the branch first added after the handler was dropped at the merge.
  `services/production.service.ts`
  holds the two use cases. The station snapshot gives each building its `factory_job` (blueprint,
  status, blocked reason, batch target, completed cycles, start and finish of the running cycle),
  which `P3-06` reads. `HttpMethod` of the contracts gained `PUT` and `DELETE`. The composite
  foreign key that would tie `factory_jobs.station_id` to the station of its building was not
  added, since this item has no migration; the repository already refuses a job row of a building
  that is not the station's (`P3-03`). `GET /v1/catalog` does not expose `max_batch_cycles`: a
  field joins the catalog when a client needs it (`P3-05`), and no client orders a batch until
  `P3-06`, which adds it.
- **Files:** domain commands, new `routes/production.routes.ts`, contracts.
- **Acceptance:** Route tests for each error and for offline results: start a job, advance the
  clock 8 hours with the worker stopped, read the station, inventory matches the domain result.
  `docs/route.md` updated.
- **Depends on:** P3-03, P1-07b, P1-10. **Lane:** B.

### P3-05 Catalog endpoint and web catalog provider

- **Scope:** `GET /v1/catalog` returns resources, buildings and blueprints from the validated
  catalog with an `ETag`. A web `CatalogProvider` replaces hard-coded names and the map in
  `features/station/iconPaths.ts`.
- **As built:** `GET /v1/catalog` needs no session. Its body (`catalogResponseSchema`) is a
  projection of the catalog built by `toCatalogResponse` (`services/catalog.service.ts`): names,
  icon ids, descriptions, `max_level` and `enabled` of buildings, and the recipe, building,
  `min_building_level` and `base_duration_sec` of blueprints. The blueprint `mode` is not exposed,
  since `P3-02` deletes it. The body and its strong `ETag` (`http/entity-tag.ts`) are computed
  once at registration; every answer carries `Cache-Control: no-cache`, and `If-None-Match`
  (weak comparison) answers a bodiless `304`, which route contracts may now declare on a `GET`.
  On the web, `CatalogProvider` sits inside `StationLayout`, loads the catalog in parallel with
  the station and renders the page once it is ready, with a retry on failure. `useCatalog` gives
  names and icon paths by id; an unknown id shows as itself with its family's fallback icon.
  `iconPaths.ts` keeps only the folder of each icon family, the fallbacks and the asteroid and
  station icons. The building panels take their title from the catalog through
  `BuildingPanelShell`, and the station canvas draws the catalog icon. The buildable list keeps
  the names of the station snapshot until `P2-03` replaces it.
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
  that stays empty until `P4-06` fills it. The batch count input is bounded by
  `global_rules.max_batch_cycles`, which this item adds to `GET /v1/catalog` so that the panel
  does not repeat the config value (`P3-04`).
- **As built:** `GET /v1/catalog` gains `max_batch_cycles`, which the web catalog keeps as
  `maxBatchCycles`. The `factory_job` of the station snapshot gains `slowdown_reason`, with the
  three reasons of ADR-0007, section 7 (`low_power`, `too_hot` and `no_water`), which the API sends
  as `null` until `P4-06`. `RefineryPanel` and `AssemblerPanel` are deleted: `buildingPanels.tsx`
  maps both building types to `FactoryPanel` (`pages/station/panels/factory/`), built from
  `FactoryJobCard` (job, status, cycle count, progress bar and stop or clear button),
  `FactorySpeedNotice` (the one "not at full speed" area: the blocked reason, with the inputs of
  one cycle the station lacks, then the slowdown reason), `ProductionOrderForm` (blueprint picker
  with locked blueprints disabled, recipe with the units held, mode, batch count and start button)
  and the pure functions of `factoryPanelModel.ts`. `features/station/api.ts` gains
  `startProduction` and `stopProduction`; `useStationState` gains `startProductionInBuilding` and
  `stopProductionInBuilding`, runs every station command through one helper, reloads the station at
  the end of a running cycle, and ticks the live clock while a factory job runs. Two due-event
  reloads now start at least a second apart (`dueEventRefreshDelayMs` reads the start of the last
  reload, replacing the finish-time memory of `P2-06`): with a browser clock ahead of the server,
  a continuous job brings a new, already past cycle end at every reload, which the `P2-06` rule
  would have reloaded at once each time. `FactoryPanel` renders inside `BuildingPanelShell`, so it
  shows the construction section of `P2-06`. The progress bar of
  the mining cards moved to `components/ProgressBar.tsx`, which the factory panel shares.
- **Files:** `apps/web/src/pages/station/panels/*`, `features/station/api.ts`,
  `hooks/useStationState.ts`, contracts.
- **Acceptance:** Component tests for idle, running, blocked, completed, slowed (with a fixture)
  and locked-blueprint states.
- **Depends on:** P3-04, P3-05. **Lane:** D.

### P3-07 Production in the journal

- **Scope:** Replace the hard-coded `JOURNAL_EVENT_TYPES` with a registry. Add entries for
  batch finished and factory blocked, as `StationJournalEntry` kinds that the factory terms of
  `P3-02` return (from the fast path `skipAhead` as well) and that the settle use case turns into
  rows. Entries are written on state change only, so a long absence produces one line per change,
  not one per cycle.
- **As built:** the registry is `JOURNAL_EVENT_TYPE_REGISTRY` (`packages/contracts/src/journal.ts`),
  an object from each journal event type to its definition, today its `label`, in the order of
  the journal page's filter chips. `JournalEventType` is its key type, and `JOURNAL_EVENT_TYPES`
  (the values of the `event_type` filter) its keys, so the filter, the type of the rows the settle
  writes (`StationJournalRecord.eventType`) and the web client's labels all come from it. It holds
  the six earlier types, those of the trade trips of `P6-13` included, and two new ones:
  `station.factory.batch.finished.v1` and `station.factory.blocked.v1`. The web client reads the
  labels through `features/journal/journalEventTypes.ts`, which replaces the filter list of
  `JournalPage` and the label function of the banners; the banners of trade trips now say `Trade
arrival` and `Trade return`, the page's labels, instead of `Trade`. The domain kinds are
  `factory_batch_finished` (dated at the end of the batch's last cycle, with the cycles run) and
  `factory_blocked` (dated at the start pass that blocked the job, with the reason). `FactoryFloor`
  writes them, so the per-instant terms, the fast path `skipAhead` and `runStartPass` return the
  same entries; a blocked entry is written when a job becomes blocked or its reason changes, never
  while it stays blocked, so a job blocked by the command that placed it without inputs gets one
  too. A job that resumes and blocks again writes one entry per block, so a factory that a slower
  one feeds writes one each time it waits: with the test rules, a level 10 assembler fed by a
  level 1 refinery writes 386 entries in 8 hours for 540 cycles, which a test of
  `simulate-factory.test.ts` states as a known gap. The acceptance below holds for a job with
  enough inputs and for factories of the same level, where the refinery is the faster one.
  Nothing summarises the waits yet: that needs a rule for what one line stands for, which is the
  summary of an oscillating condition that `P4-07` builds, so `P4-07` now names this case. No
  player meets it before then, since the web client has no factory panel until `P3-06`. `P4-07`
  built it: the waits of one job continue one condition record and write one summary entry once
  they stop, and the test of 386 entries became the test of that summary. The
  banner of a `warning` entry, such as a blocked job, reads `Needs attention` beside its badge
  instead of `Completion registered` (`journalBannerTagline`). The settle use case
  needed no change beyond its comments: it already wrote the entries of the simulation and of the
  start pass. The API maps the new kinds in `application/factory-journal-records.ts` (a batch is
  `important`, a block a `warning`). `services/journal.service.ts` lost the unused
  `createPlayerJournalEntry`, which wrote any event type string, and `routes/journal.routes.ts`
  needed no change, since its filter is the contract's.
- **Files:** `packages/domain/src/station/journal.ts` and the factory terms, the settle use case,
  `services/journal.service.ts`, `routes/journal.routes.ts`, contracts,
  `apps/web/src/pages/JournalPage.tsx`.
- **Acceptance:** Test: 8 hours of continuous production yields no more than a handful of entries.
  Filters list the new types. `docs/route.md` updated.
- **Depends on:** P3-04. **Lane:** D.

### P3-08 Next change for factories and in the web client

- **Scope:** Give the wake event the factory instants (from `P1-07a`): a batch target reached and
  a factory that will block. A continuous job with enough inputs has no wake per cycle: ADR-0003,
  section 3 (amended by `P3-02`) lets the wake be due later than the next change of the state
  when no one outside the station sees the changes before it. Until this item, the wake is due at
  every cycle end of `factoryCycleEndTerm`, which `nextChangeAt` reports. The wake event itself
  needs no change. Expose `next_change_at` in the snapshot,
  and make the web due-time refresh use it instead of scanning buildings and mining operations.
  The instant that the client refreshes at cannot be the later wake instant: an open panel would
  then show a stale inventory after each cycle end (ADR-0003, section 3). This item decides
  whether the snapshot carries the next change of the state or the client computes the cycles.
  The first text of this item also named a factory that will unblock as a wake instant; see the
  record below for why it is not one.
- **As built:** `nextChangeAt` keeps every cycle end: it is the instant the simulation stops at
  and the one the snapshot sends. The new `nextWakeAt(state, rules)` (`packages/domain/src/station/wake.ts`)
  is the instant of the wake, never before it. `StationTerm` gains a `quiet` flag, set on the two
  factory terms, the station factor term and the water term: their changes are seen by no one
  outside the station. The wake is due at the first instant at which a term that is not quiet
  (upgrade, mining, trade trip) changes the state or the simulation writes a journal entry, which
  for a factory is a batch that finishes or a job that becomes blocked. It is found by simulating
  ahead with the fast path, so the rule needs no closed form for a block that depends on another
  factory or on the water. An unblock is not a wake instant: it writes no entry and no one outside
  the station sees it, and the block that may follow is one through its entry (ADR-0006,
  Consequences, amended). Nor is the instant the water runs dry, for the same reason. The look-ahead
  ends at the end of the window after the one that holds the settle instant, in windows of six
  hours counted from the epoch (`wakeWindowEnd`, `STATION_WAKE_WINDOW_MS`); when nothing of those
  kinds happens before it, the wake is due at the first change at or after it, and the reads of
  one window find the same wake and write no wake row. A station whose jobs never block, and that
  nothing else settles, is thus woken about every twelve hours: its wake falls at the start of a
  window, and the look-ahead from there ends two windows later. On the benchmark station the
  look-ahead costs about 1 ms per settle (`simulate.bench.ts` fails above 5 ms). `SettledStation` carries both instants
  (`nextChangeAt` and `wakeAt`); the settle schedules the wake at `wakeAt`, and the snapshot gains
  `next_change_at`, the next change, which every response that returns the snapshot carries. The
  web hook keeps the snapshot's `nextChangeAt`, schedules one timeout at it and no longer scans the
  buildings and mining operations, and reloads the map after the station (`refreshStationThenMap`
  of `P5-03`) only when a mining phase ends or a construction or an upgrade finishes by that
  instant (`dueEventReloadsMap`): a scanner level changes the scan area of the map, and the client
  does not know which types scan. A factory cycle end, a trade trip or a water instant no longer
  reloads the map. The snapshot sends `next_change_at` after the `status` of `P4-06`, and `null`
  for an instant after the year 9999, as `dry_at` does (`toContractInstant`). The trade trip of
  `P6-05` fits the rule as it is: its arrival and return are stored instants that `nextChangeAt`
  reads, its term is not quiet, and the commit's settle moves the wake row to the arrival
  (`trade.routes.test.ts`).
- **Files:** `packages/domain/src/station/wake.ts`, `term.ts` (the `quiet` flag) and the terms in
  `packages/domain/src/station/terms/`, `next-change.ts` (documentation), the settle use case,
  snapshot mapper, contracts, `apps/web/src/hooks/useStationState.ts`.
- **Acceptance:** Domain tests for each term. Integration test: a job that will run out of inputs
  in one hour has its wake row at that time. The web hook schedules one timer.
  `docs/web_architecture.md` section 8.2 updated.
- **Depends on:** P3-04. **Lane:** B.

### P3-09 Uses for advanced components

- **Scope:** Add optional per-level extra costs to `buildings.json` so that higher levels need
  `station_parts`. Extend the cost function and schema. (Rig kits get their use in `P5-07`.)
- **As built:** A building may give `level_extra_costs`, a list of entries with `from_level` (from
  2 to its `max_level`, which the buildings schema checks), `cost` (at least one resource) and
  `cost_multiplier_per_level` (at least 1). `constructionCost`
  (`packages/domain/src/construction/level-cost.ts`) adds, for level `n` from `from_level` on,
  `cost * cost_multiplier_per_level ^ (n - from_level)` per resource, rounded up like the curve;
  a resource named twice is summed, the base resources come first and the time does not change.
  The build, upgrade and cancel commands and the snapshot's `next_level` read the cost from that
  one function, so they needed no change. The reference rules `building-resources-exist` and
  `building-costs-hold-no-credits` read the extra costs too, and ADR-0005 is amended (section 3).
  The placeholder values, which the balancing pass (`P7-12`) owns, ask every building for 2
  `station_parts` at level 5 (storage at level 6), growing by 1.5 per level. An API test on the
  repository config (`game-config-construction.test.ts`) checks that a station can make every
  resource of an extra cost, and the inputs of its blueprint in turn, before any level on the way
  asks for it (the assembler makes `station_parts` from level 2), and a route test upgrades
  storage to level 6 with them.
  The first-hour scenario builds level 1 only, so it is unchanged and still passes.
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

| Lane | Items               | Notes                                                                                                  |
| ---- | ------------------- | ------------------------------------------------------------------------------------------------------ |
| A    | P4-01               | ADR first.                                                                                             |
| B    | P4-02, P4-03, P4-04 | Pure domain, terms of the station simulation that read each other's results: sequential.               |
| C    | P4-05               | Construction rules and the dry life support rule. After P4-04, whose floor and station factor it uses. |
| D    | P4-06, P4-07        | After lanes B and C. API and web, parallel to each other.                                              |
| E    | P4-08               | Last.                                                                                                  |

### P4-01 ADR: power, heat, water and storage model

- **Scope:** ADR-0007 closing D6, D7 and D17: steady-state balances, one efficiency factor
  `min(power factor, heat factor)` read at cycle start, a configured floor, the reactor baseline
  without water, soft storage cap. It defines storage capacity and use for the `storage_full` check
  of ADR-0006, and decides that the instant at which water consumption brings storage use back to
  capacity is an instant at which a blocked factory retries (section 5 of ADR-0006 left this
  open). It also names the single source for each number, because config has two today (section
  1.3). As decided:
  - Generation comes from the reactor's `level_scaling` stat `power_generation_kw` while it has
    water, and from a new `dry_power_kw` while it is dry. The reactor's duplicate
    `power_rules.active_kw` of `-120` and its scale are deleted.
  - Idle draw and idle heat of every building come from its `power_rules.idle_kw` and
    `heat_rules.idle_hps`.
  - Active draw and heat of a factory come from the running blueprint (`base_power_kw`,
    `base_heat_hps`), scaled by the building's `active_kw_scale_per_level` and
    `active_hps_scale_per_level`. A factory's own `active_kw` and `active_hps` are deleted.
  - Only the mining docks (while a rig is away) and the reactor (its heat, while it has water) have
    an active state besides the factories, and their active values come from `power_rules` and
    `heat_rules` with the same scaling. Storage, life support, scanner and radiators are always
    idle, and their active keys are deleted.
  - Dissipation comes from the radiators' `level_scaling`. Their negative heat keys are deleted,
    and their idle heat becomes 0.

  The record also adds D34 (a mining launch needs power), put to the owner in section 4, and fixes
  the unit of the consumption remainder of `P1-09` as millionths. On 2026-12-15 the owner made D34
  a config rule, and the record was amended (section 4). Update GDD section 6 to match.

- **Files:** `docs/adr/0007-station-constraints.md`, GDD, `gameconfig/README.md` (the authority
  table).
- **Acceptance:** Accepted ADR with formulas, the authority table and one worked example. Every
  power and heat key in config is listed as used by a named rule or marked for deletion in
  `P4-03` or `P4-04`.
- **Depends on:** P3-01. **Lane:** A.

### P4-02 Storage capacity

- **Scope:** Capacity from the storage level (`inventory_capacity_m3`), used volume from
  `base_volume_m3`, both in whole cubic centimetres, as section 8 of ADR-0007 specifies. A station
  without a storage building has no capacity. Above capacity, factories block with `storage_full`
  and new mining launches are refused. Deliveries already under way always arrive. (Purchases at a
  hub get the same check in `P6-05`.) In config, add `station_constraints.storage_capacity_stat`
  to `buildings.json`, check that every volume is a whole number of cubic centimetres, and delete
  `resources.json` `inventory_model`. The `storage_full` check goes into `factoryStartBlocker`
  (`factory.ts`), which both the start pass and its fast path on `FactoryFloor` call, so the floor
  must then know the storage use of its amounts. The capacity and volumes join `StationRules`.
- **As built:** `StationRules.storage` (`StorageRules`, `station/storage.ts`) holds the volume of
  every resource in whole cm3 and the `level_scaling` entry of the capacity stat of each building
  type that scales it; `stationRulesFromCatalog` builds it from `resources.json` and
  `station_constraints.storage_capacity_stat`. The capacity is the sum of that stat over the
  station's buildings at their level, each rounded down to whole cm3 (only storage scales it, so
  this is the storage level of ADR-0007, section 8), and a resource that the config no longer
  defines takes no room. `isStationOverCapacity` compares the use with the capacity exactly, also
  when a product leaves the safe integer range. `factoryStartBlocker` takes whether the station is
  over capacity and returns `storage_full` first. `FactoryFloor` computes the capacity when it
  opens (no factory step changes a level) and keeps the use of its amounts up to date on every
  change, so the check of the start pass and of the fast path is one comparison; it checks once
  per start pass, which gives the answer of a check at each job's turn, since a start only takes
  units and nothing starts over capacity. The start pass term reports a stored `storage_full` job
  that could start as overdue, as it does for `missing_inputs`. Until `P4-03` burns water, a
  `storage_full` job starts at a storage level that completes or at a command that brings the
  station back to capacity; the fits instant comes with `P4-03` (ADR-0007, Consequences). The
  mining launch refusal is in the domain: `launchMiningOperation` takes `stationOverCapacity` and
  refuses with `storage_full` after the rig and asteroid checks, and the mining command
  (`services/mining.service.ts`) passes `isStationOverCapacity` of the settled station. The
  contracts add `storage_full` (`409`) to the launch route. A station without storage has no
  capacity, so until the starter station of `P2-07` a new player had to build storage before the
  first launch. The API tests that launch a rig place it first (`test/stationFixtures.ts`), on a
  test station that still starts bare after `P2-07`. The web client's asteroid panel names the
  cause of a launch refused with `storage_full`; the capacity itself is shown from `P4-06`. The
  property tests use a small storage (3 m3 plus 1 m3 per level) so that about half of the stations
  are over capacity, and check that no cycle starts over capacity and that a delivery is never
  reduced; the benchmark station has a storage of 10 000 m3 and runs about as fast as before.
  `apps/api/src/game-config-storage.test.ts` checks the rules and worked example 3 of ADR-0007
  against the real config, and `routes/mining-storage.routes.test.ts` covers the refused launch, a
  launch at exactly full and a cargo that arrives in full above capacity.
- **Files:** `packages/domain/src/station/storage.ts`, `factory.ts`, `factory-floor.ts`,
  `rules.ts`, `terms/factory-start-pass.ts`, `packages/domain/src/mining/transitions.ts`, the
  mining command (`apps/api/src/services/mining.service.ts`), `packages/contracts`,
  `gameconfig/buildings.json`, `gameconfig/resources.json`, `packages/game-config`,
  `apps/web/src/pages/map/panels/AsteroidPanel.tsx`.
- **Acceptance:** Unit and property tests (a delivery is never reduced). Route test for the refused
  launch.
- **Depends on:** P4-01, P3-02. **Lane:** B.

### P4-03 Power balance and water

- **Scope:** Generation and demand as fixed by `P4-01` (ADR-0007, sections 2 to 4 and 6). The
  reactor and life support burn water continuously, using the `consumption_remainder` of `P1-09` in
  millionths so that fractional rates lose nothing. `simulateStation` treats "water runs out" as an
  internal breakpoint, and so is the instant at which burning brings an over-capacity station back
  to capacity, where a job blocked by `storage_full` retries (ADR-0007, section 8). When dry, the
  reactor gives its configured baseline (D17). Power factor is `min(1, generation / demand)` in
  whole thousandths. While `station_constraints.launch_power_check` is true, a mining launch is
  refused with `insufficient_power` when generation is below the essential demand with the new rig
  away (D34, ADR-0007, section 10); while it is false, power refuses no launch. The owner made this
  a config rule on 2026-12-15, with its value decided by `P7-12`; the working value is true. The
  station state that `simulateStation` reads gains whether a rig is away and the consumption
  remainder of each inventory row (`P1-09` left it out of the aggregate), which the station
  repository then loads and saves. The fast path of the factory cycle end term
  (`StationTerm.skipAhead`, `P3-02`) skips instants only when no other term reports an earlier
  one, and the simulation runs the other terms' `advance` over a skipped span in one piece. Water
  is a factory input (coolant blueprints), so the water term's dry instant moves with factory
  starts: the fast path must stop where it would move, or the water term must account for it. In
  config, add `station_constraints.power_generation_stat`, the boolean
  `station_constraints.launch_power_check` and the reactor's `operational_rules.dry_power_kw`,
  check that every rate is a whole number of thousandths, that the baseline covers the essential
  demand with one rig away (while `launch_power_check` is true) and is not above the generation at
  level 1, and delete the power keys that `P4-01` marked as redundant.
- **As built:** The water burn is generic: every built building with `consumes_per_sec` burns
  each resource at its rate in millionths per millisecond (`station/water.ts`), so life support
  burns already and `P4-05` adds only its dry branch. `StationState` gains
  `consumptionRemainders` (millionths, no zero entries); the rigs away, a number rather than a
  flag, which `P5-07` needs for the rig's draw, are its mining operations that are not completed
  (`stationRigsAway`, since the merge with `P5-09`, which put the operations in the aggregate). `waterConsumptionTerm`
  (`terms/water-consumption.ts`, step `level_changes`) burns in its `advance` with
  `consumeContinuously` (`quantity.ts`; the factory floor burns with its unchecked form,
  `consumeCheckedStock`) and reports the dry instant and, over capacity, the fits
  instant; `fitsAfterMs` searches the general case of several burned resources that ADR-0007,
  section 8, left to a later item, and gives the closed formula for one. Power has no term:
  `station/power.ts` computes roles, draws, generation, `powerPermille` and
  `isLaunchUnderpowered`, which `P4-04` will read at a cycle start. `StationRules` gains
  `consumption` and `power`, and each blueprint its `basePowerKw`. The fast path of the cycle end
  term burns on `FactoryFloor` between two cycle ends and stops before the floor's next dry or
  fits instant, which it recomputes when a cycle takes or adds water; `StationTerm` gains
  `skipAheadAdvances`, and `simulateStation` runs the other terms' `advance` over a skipped span.
  The benchmark station now burns water too and settles 30 days in about 15 ms at level 1 and
  37 ms at level 10. In config, `power_rules.active_kw` and its scale remain only on the docks,
  the factories keep only the scale, and the reference rules `building-power-keys-match-role`,
  `generators-consume-above-baseline` and `launch-baseline-covers-essential-demand` check the
  roles, the baseline at most the level 1 generation, and the 61 045 W bound (64 045 W since the
  Trade Dock of `P6-07`). The repository
  loads and saves each row's `consumption_remainder`. The launch refusal
  `insufficient_power` (`409`) comes after `storage_full`. A station without a reactor generates
  nothing, so until the starter station of `P2-07` a new player had to build a reactor before the
  first launch, as they built storage; the API tests, whose station still starts bare, place one
  (`buildLaunchSupport` and `seedMiningStation`).
  A rig's return credits its cargo inside the simulation (`P5-09`), so the settle that brings it
  home writes the wake row at the dry and fits instants that the cargo moves, with no second
  settle. The web asteroid panel names the cause of the refusal. Tests:
  `station/power.test.ts` (rows a to g of example 1 and the breakpoints), `station/water.test.ts`
  (examples 2 and 3), the property tests (burn split invariance, the closed fits formula,
  conservation with the burn), `apps/api/src/game-config-power.test.ts` against the real config,
  and `routes/mining-power.routes.test.ts`.
- **Files:** `packages/domain/src/station/power.ts`, `water.ts`, their terms in `station/terms/`
  (water with a continuous `advance`) and `station-terms.ts`,
  mining command, `gameconfig/buildings.json`, `packages/game-config`.
- **Acceptance:** Tests: factor changes exactly at breakpoints; water burned over an interval
  equals rate times time to the unit; a dry reactor supplies the baseline and the docks can still
  launch; with `launch_power_check` false no launch is refused for power, and the baseline bound
  is not checked; a `storage_full` job starts at the instant burning brings the station to
  capacity; split invariance still holds. No power key in config is unread.
- **Depends on:** P4-02, P1-09. **Lane:** B.

### P4-04 Heat balance

- **Scope:** Heat produced as fixed by `P4-01` against radiator dissipation. Heat factor is
  `min(1, dissipation / production)` in whole thousandths. Combine with the power factor and apply
  the floor (ADR-0007, section 7). In config, add `station_constraints.heat_dissipation_stat` and
  `efficiency_floor`, set the radiators' idle heat to 0, make every heat value zero or more, and
  delete the heat keys that `P4-01` marked as redundant.
- **As built:** `station/heat.ts` computes the heat of each building in whole mhps
  (`buildingHeatMhps`, `buildingDissipationMhps`), `stationHeatBalance` and `heatPermille`, and
  `station/efficiency.ts` the station factor, `max(floor, min(power, heat))`
  (`stationFactorPermille`), with `stationEfficiency`, the two balances and the three factors of a
  state. `power.ts` gains `isBuildingActive`, the state of ADR-0007, section 2, which now decides
  both the draw and the heat of a building (`buildingDrawW` and `buildingGenerationW` take the
  state instead of the rigs away), and `permille.ts` holds the shared `coveragePermille`.
  `StationRules` gains `heat` (the heat of each building type for its role, and the dissipation
  stat of each type that scales it) and `efficiencyFloorPermille`, and each blueprint its
  `baseHeatHps`. The duration of a cycle is `ceil(base * 1000 * 1000 / (speed * permille))` and
  `FULL_STATION_FACTOR` became `FULL_STATION_PERMILLE` (1000). The start pass still starts a cycle
  at full speed; `stationFactorTerm` (`terms/station-factor.ts`, step `station_factor`) then fixes
  the duration of every cycle that started at the instant from the state after the start pass.
  Since `runStartPass` runs that step, a command fixes the cycles that start at its instant with
  the factor after the command, also a cycle that the settle before it started at the same
  instant. The fast path applies the same step on its floor (`FactoryFloor.applyStationFactor`):
  the floor sums the loads once, a job's building idle or active and each generator supplied or
  dry, and skips the factor while it would be full speed with each job's building at its larger
  load and every generator is supplied, so the benchmark station (now with radiators at level 10, which keep it at full speed)
  settles 30 days in about 15 ms at level 1 and 35 ms at level 10, as before. Below full speed the
  floor keeps the factor of the last combination of running jobs and supplied generators, and each
  job the duration of its last factor; the benchmark also settles the station at level 10 with
  radiators at level 7, a factor of 937 at every start and the most expensive case, in about
  40 ms. The dry life
  support branch of `P4-05` goes into `stationEfficiency` and the floor's `stationPermille`. In
  config, `station_constraints` gains `heat_dissipation_stat` and `efficiency_floor` (0.25; the
  schema refuses a floor that is not a whole number of thousandths in (0, 1]), every heat value is
  zero or more, the radiators' idle heat is 0, the keys that ADR-0007 marked are deleted, and the
  reference rule `building-heat-keys-match-role` checks the heat keys of each role. A station
  without a reactor or without radiators runs its factories at the floor, so the API route tests
  that run a refinery alone expect cycles four times as long, and the domain tests of the factory
  mechanics of ADR-0006, whose stations have no radiators, use `fullSpeedStationRules` (a floor of
  1). Tests: `station/heat.test.ts` (the heat of each building at levels 1, 3 and 10, rows a to e
  and g of example 1 and the heat of row f, the scenario of the second factory and the radiator
  upgrade, a rig that leaves mid-cycle, a command at the instant of a start, the dry instant, and
  the fast path), the property tests (radiators in the arbitrary stations, and every cycle that
  starts has the duration at the factor of its instant), `apps/api/src/game-config-heat.test.ts`
  against the real config, and the schema and reference rule tests.
- **Files:** `packages/domain/src/station/heat.ts`, `efficiency.ts`, `permille.ts`, `power.ts`,
  the station factor term `station/terms/station-factor.ts` (step `station_factor`), which fixes
  the duration of every cycle started at its instant, `factory.ts`, `factory-floor.ts`, `rules.ts`,
  `gameconfig/buildings.json`, `packages/game-config`.
- **Acceptance:** Table tests per building level, including rows a to e and g of example 1 of
  ADR-0007 (row f needs the dry life support rule of `P4-05`). Scenario: adding a second factory
  without radiators slows both; upgrading radiators restores full speed. No heat key in config is
  unread.
- **Depends on:** P4-03. **Lane:** B.

### P4-05 Life support gate

- **Scope:** Apply `max_factory_level_gate`: a factory cannot be upgraded above the level allowed
  by life support. Life support burns water with the same helper as the reactor (`P4-03` already burns it). When it is dry,
  factories run at the efficiency floor of `P4-04` and nothing stops (D17): this item adds the dry
  branch of the station factor (ADR-0007, section 7). The gate depends on the level only, not on
  water. In config, add `station_constraints.factory_gate_stat`.
- **As built:** `construction/factory-gate.ts` computes `allowedFactoryLevel`, the stat that
  `factory_gate_stat` names at the level of each built building that scales it, rounded down, and
  the largest of those (0 without built life support; life support that is upgrading counts at
  the level it has). `constructionBlockers` takes it as the site's optional `factoryLevelGate` and
  answers `life_support_level_too_low` with the allowed level, in the order cap, prerequisites,
  gate, queue, so the contract test still reaches `prerequisite_not_met` on an upgrade. The upgrade
  command takes the station rules (`UpgradeRules`, the factory types and the gate) and gives the
  gate for a factory only; the build command gives none, because level 1 of a factory needs life
  support through its prerequisites. `station/life-support.ts` holds `LifeSupportRules` (the gate
  stat of each type that scales it, which makes a building life support), `isBuiltLifeSupport` and
  `isLifeSupportDry` (a built life support building lacks a resource it consumes, whole units and
  remainder, with the same `isBuildingSupplied` as the reactor). Life support needed no term of
  its own: the water consumption term of `P4-03` already burns its water and reports the dry
  instant, so `stationFactorPermille` takes whether life support is dry and gives the floor while
  it is, `stationEfficiency` reports `lifeSupportDry`, and `FactoryFloor` keeps the built life
  support buildings with its loads, skips the factor only while they are supplied, and gives the
  floor while one is dry. `StationRules` gains `lifeSupport`, built with a shared `scalingOfStat`
  that storage now uses too. The API answers `409 life_support_level_too_low` on
  `PATCH /v1/station/buildings/:buildingId`. In config, `station_constraints` gains
  `factory_gate_stat` (`max_factory_level_gate`), which the reference rule `stat-references-exist`
  checks, and the new rule `factory-levels-within-gate` checks that every factory's `max_level` can
  be reached. Tests: `construction/factory-gate.test.ts`, `blockers.test.ts`,
  `station/commands/upgrade.test.ts` (the gate, dry life support, an upgrading life support, the
  order), `station/life-support.test.ts` (the dry check, the floor after the dry instant with the
  running cycle unchanged, split invariance and the fast path against the replay, and life support
  that runs dry on a resource of its own), row f of example 1 in `station/heat.test.ts` and
  `apps/api/src/game-config-heat.test.ts`, the gate on the real config in
  `apps/api/src/game-config-construction.test.ts`, the route and contract tests, and the schema and
  reference rule tests. The station snapshot does not show the gate in a building's `next_level`:
  a factory at the level of life support still shows the next level and its cost, and the player
  learns of the gate from the refusal. Showing it is part of `P4-06`. The review of this item
  found the benchmark at its limit (about 16 ms at level 1, 40 ms at level 10 and 48 ms with
  radiators at level 7, against 50 ms, on the same machine and day as the figures that follow; the
  figures of `P4-04` were measured on another day) and made the fast path about a fifth cheaper
  without changing what it computes: `FactoryFloor` keeps the consumption remainders in an array
  by resource index instead of a map, tracks the storage use as a plain number (`NaN` once it
  could be inexact), checks the supply of generators and life support in plain loops, and looks
  at the capacity around a change only while a consumption instant is cached. The benchmark now
  settles in about 13 ms, 32 ms and 38 ms, and its limit stays 50 ms.
- **Files:** `packages/domain/src/construction/factory-gate.ts`, `blockers.ts`,
  `station/life-support.ts`, `efficiency.ts`, `factory-floor.ts`, `rules.ts`, the upgrade command,
  `gameconfig/buildings.json`, `packages/game-config`, `packages/contracts`, the station service.
- **Acceptance:** Tests for the gate error, for water consumption and for the dry case, including
  row f of example 1 of ADR-0007. GDD line for life support made precise.
- **Depends on:** P2-04, P4-03 (consumption helper), P4-04 (floor and station factor). **Lane:** C.

### P4-06 Station status in API and UI

- **Scope:** The snapshot gains `status` with power, heat, water and storage figures and the
  efficiency factor. A status bar in `StationLayout` shows the three gauges. Reactor, radiators,
  life support and storage panels show real numbers and the effect of the next level. Each factory
  job now carries its `slowdown_reason` (`low_power`, `too_hot`, `no_water`), chosen as section 7
  of ADR-0007 says, which the factory panel of `P3-06` already displays.
  The snapshot also shows the life support gate, which `P4-05` left out: a factory whose next
  level is above the level that life support allows says so (the allowed level, from
  `allowedFactoryLevel`), so that the factory panel names the gate before the player asks for the
  upgrade and gets `409 life_support_level_too_low`. How the snapshot carries it (a field of
  `next_level` or of the building) is decided in this item.
- **As built:** the domain gains `stationStatus` (`station/status.ts`): the balances and factors of
  `stationEfficiency`, the slowdown reason, the storage use (capped at `Number.MAX_SAFE_INTEGER`,
  which a sum of numbers would not give exactly) and capacity, every burned resource with its rate,
  whether it is dry and its dry instant (`burnedResources` in `water.ts`; the snapshot sends no
  `dry_at` after the year 9999, which its timestamps cannot name), and the factory level
  that life support allows. `stationSlowdownReason` (`efficiency.ts`) is the rule of ADR-0007,
  section 7, with `SLOWDOWN_REASONS`. `buildingLevelEffects` (`station/level-effects.ts`) gives the
  constraint stats that a building type gives at its current and next level (supplied generation,
  dissipation, storage capacity and the factory level gate), computed by the functions the
  station rules use (`buildingGenerationW`, `buildingDissipationMhps`, the new
  `buildingCapacityCm3` and `buildingFactoryGate`). `factoryLevelGate` (`life-support.ts`) is the
  gate of a building type on a station, which the upgrade command now reads too. The snapshot
  gains `status` (`stationStatusSchema`), and each `next_level` gains `effects` and
  `life_support_gate` (`{ allowed_level }` for a factory whose next level is above the level life
  support allows, `null` otherwise). The gate is a field of `next_level`, not of the building,
  because it is a condition of reaching that level, like `unmet_prerequisites`: a building at its
  maximum level has no next level and no gate, and the web client's blocker list reads both from
  the same place. Every `running` or `blocked` factory job carries the station's slowdown reason,
  the reason of the factor that its next cycle starts at; a `completed` job carries none. A running
  cycle keeps the duration of the factor at its start, which the snapshot does not keep, so the
  reason speaks of the next cycle. The web client keeps the status as `stationStatus` in
  `useStationState` and the panel context. `StationLayout` shows `StationStatusBar` (the power,
  heat and storage gauges, the factories' speed with its reason, and alerts for dry life support
  and storage over capacity), whose pure helpers are `components/station/stationStatusModel.ts`.
  The reactor, radiators, life support and storage panels show the balance their building acts on
  (`pages/station/panels/status/`), the reactor and life support panels the water burned and how
  long it lasts, every next level its effects (`LevelEffectList` in the construction section), and
  a factory's next level the gate as a blocker that disables the upgrade. This item found that a
  storage under construction made `storageCapacityCm3` throw `invalid_level`, so a station that
  burns water could not settle while it built storage; `buildingCapacityCm3` gives it no
  capacity, as ADR-0007, section 2, says. Tests: `station/status.test.ts`,
  `station/level-effects.test.ts`, `station/efficiency.test.ts`, the gate helpers, the storage and
  water tests for a storage under construction, `application/station-snapshot.test.ts`,
  `routes/station-status.routes.test.ts` (a running refinery at the level of life support, a dry
  station and a station over capacity), the recorded bytes of `routes/station-snapshot.test.ts`,
  and on the web `stationStatusModel.test.ts`, `StationStatusBar.test.tsx` (normal, throttled, dry
  and over capacity), `statusPanels.test.tsx`, the gate in `constructionOrder.test.ts` and
  `FactoryPanel.test.tsx`, whose slowdown reason test of `P3-06` covers the slowed factory.
- **Files:** contracts, snapshot mapper, `apps/web/src/components/station/StationLayout.tsx`, the
  four panels, `FactoryPanel`.
- **Acceptance:** Route test for the new fields, with a factory at the level of life support.
  Component tests for normal, throttled, dry and
  over-capacity states, and for a factory panel that names the reason it is slow. `docs/route.md` and `docs/web_architecture.md` updated.
- **Depends on:** P4-04, P4-05, P3-06. **Lane:** D.

### P4-07 Constraint warnings in the journal

- **Scope:** `warning` entries when throttling starts, storage goes over capacity or water runs
  out, and `info` entries when the condition clears. Written on transitions only. Summarise an
  oscillating condition, and with the same rule the `factory_blocked` entries of `P3-07`: a
  factory that a slower one feeds blocks and resumes at almost every cycle and writes one entry
  per wait today (386 in 8 hours in the test that `P3-07` left in `simulate-factory.test.ts`,
  which this item replaces). The summary must keep the journal of a settle independent of where
  the settle stops, as the entries of `P3-07` are.
- **As built:** the summary needed state, so the station keeps a record per condition
  (`StationState.conditions`, `station/conditions.ts`) and the API stores the records in the new
  table `station_conditions` (migration `0025`). Four conditions are watched: the station throttled
  (the efficiency factor below full speed while a factory job is not completed), storage over
  capacity, a burned resource dry (one condition per resource) and a factory job blocked (one per
  job, blueprint and reason, which replaces the entries that the start pass of `P3-07` wrote). A
  condition that begins opens a record and writes its `warning` entry (`station_throttled` with
  the reason and the factor, `storage_over_capacity`, `resource_dry`, `factory_blocked`). A
  condition that clears marks the record cleared and writes nothing yet. If it comes back within
  the hold (`STATION_CONDITION_HOLD_MS`, 30 minutes), the record continues and counts one more
  occurrence, silently. Once it has stayed cleared for the whole hold, the record closes and writes
  one `info` entry, `station_condition_cleared`, dated at the end of the hold, with the first
  instant, the last clearing instant and the count. A blocked factory writes that entry only when
  it blocked more than once, since a single wait needs no summary. The hold is a constant of the
  code, like the wake window, because it decides only how the journal groups what happened. It is
  longer than the longest cycle at the efficiency floor (about 22 minutes since `P7-12`), so a wait between two cycles
  always falls within it. The watch is a fifth instant step, `conditions`, after the other four
  (`stationConditionsTerm`), and the fast path of the factory floor observes the conditions at
  every cycle end it replays, after the station factor, and stops at a record's close instant, so
  the entries and their instants are the same however the settle is split, which the property test of `simulate.property.test.ts`
  and the split tests check. Two consequences: the instant a burned resource runs dry now writes a
  warning, so it is a wake instant and a wake row waits for it; and a record's close instant is a
  change of the station, so `nextChangeAt` reports it. The API writes the entries with three new
  event types of the registry, `station.constraint.slowdown.v1`, `station.constraint.over_capacity.v1`
  and `station.constraint.supply.v1`, whose `warning` and `info` entries share the type, and the
  blocked factory keeps `station.factory.blocked.v1` (`condition-journal-records.ts`). The
  migration opens a record for every job already blocked, so it is not warned twice. A station
  already throttled, over capacity or dry when the migration runs writes the warning at its next
  instant. Tests: `conditions.test.ts` (the watch, the observation, the record checks, a throttle
  that comes and goes with the cycles of a level 10 assembler over 8 hours, which writes one
  warning and one summary, storage over capacity, and water that runs out and comes back), the
  test of `simulate-factory.test.ts` that replaces the 386 entries (the 216 waits of the assembler
  in one summary), `condition-journal-records.test.ts`, the repository round trip and the API tests
  whose wakes moved to the dry instant.
- **Files:** `packages/domain/src/station/journal.ts` (new entry kinds), the terms that write
  them, `packages/domain/src/station/factory-floor.ts`, journal registry.
- **Acceptance:** Test: an oscillating condition over a long absence is summarised, not listed
  cycle by cycle, and so are the waits of a factory that a slower one feeds.
- **Depends on:** P4-04, P3-07. **Lane:** D.

### P4-08 Balance pass on constraints

- **Scope:** Fix the scale mismatch between unit volumes (about 0.001 m3) and storage capacity
  (60 m3 at level 1, which holds tens of thousands of units). Tune power and heat numbers so a
  starter station runs one factory comfortably and a second one needs investment. The starter
  station of D14 has no radiators, and without them a factory runs at the efficiency floor
  (ADR-0007, example 1, row e), so the numbers or the first steps must account for it. Retune
  water: today the reactor alone burns 180 water per hour against a 200-water kit and about 90
  water per rig trip, so pick burn rates, the baseline output and the starting water such that
  normal play keeps the reactor fed with a fraction of the mining income. Encode all of this as
  scenario tests, including an offline one: a station left alone for 7 days with a continuous job
  comes back with nothing lost, the reactor on its baseline, and a rig launch that restores full
  power within one trip.
- **As built:** Three groups of values changed and no rule. Every `base_volume_m3` of
  `resources.json` is ten times larger (7 000 to 40 000 cm3 a unit), so storage at level 1 (60 m3,
  unchanged) holds 10.8 full rig loads of the common chondrite instead of 108. The reactor and life
  support burn 0.005 and 0.003 water per second (a tenth of before): 28.8 water an hour, about 7
  percent of the water one rig brings home while it mines, and one load of 90 water lasts 3.1
  hours. The radiators dissipate 7.5 heat units per second at level 1 (3.6 before), still scaled
  by 1.18 per level. The starter station has no radiators (D14 is unchanged), so the first steps
  account for them: the first session of the first-hour scenario (`FIRST_SESSION_TARGETS`) builds
  the refinery, then radiators, then the Trade Dock, which stays within its 25-minute budget (about
  22 minutes), and the refinery's 20-minute budget is unchanged. The generation (120 kW), the
  baseline (80 kW, above the 64 045 W bound of the launch check, 79 393 W since the draw per rig of
  `P5-07`), the floor (0.25), the storage capacity and the starting water (200, which pays life support and the radiators and leaves
  almost three hours of burn) are unchanged, so `new-station.json` did not change. With these
  values the station of the first session runs its refinery at full speed with a rig away at level
  1 or 2 and any blueprint (at most 7.19 heat units against 7.5), a second factory (the assembler,
  with the refinery and life support at level 2) slows it by heat to a factor of 807 to 900 while
  power stays at full, and radiators at level 3 restore full speed. The pacing targets are
  constants of the scenario tests and are recorded in `gameconfig/README.md` ("Pacing targets of
  the station constraints"). Tools: `packages/domain/test/scenarios/constraints.ts` computes the
  figures from any config (rig loads per storage, water burned per hour, a rig trip played to its
  return, the first-session station, and that station with buildings at given levels, factories
  running and a rig away); `first-hour.ts` now exports its rig launch (`launchRig`), its rules
  (`scenarioRules`) and `isStationDry`, and records the first instant the station ran dry. Tests:
  `constraints.test.ts` (storage, one factory, every pair of two factories, water income and
  supply), `offline-week.test.ts` (`offline-week.ts`: the first-session station leaves with a
  continuous Metal Plating job and comes back after 7 days with every unit accounted for, the job
  blocked on missing inputs, the reactor on its baseline and life support dry, and one rig trip of
  13.7 minutes restores the generation of the departure, full power and full speed for at least 3
  hours; with `dry_power_kw` at 0 the launch is refused with `insufficient_power`), and the
  first-hour scenario's new check that the first session never runs dry. Each target also has a
  test that a config which misses it fails: the volumes, the burn rates and the dissipation of
  before the pass miss the storage, water, one-factory, two-factory and offline targets, and
  radiators that dissipate twice as much miss the two-factory target from the other side. The burn
  rates of before the pass do not miss the first-session target (the first rig came home before
  the kit's water was burned), so its failing config is a kit of 80 water, all of which life
  support takes. The API tests that check the worked examples of ADR-0007 against the real
  config (`game-config-power`, `-heat` and `-storage`) and the route tests that depended on the old
  rates or volumes (mining, mining power and storage, station build and status, trade, the
  snapshot mapper) state the new figures, and ADR-0007 has a note on the retuned values. One route
  test (`mining.routes.test.ts`) now expects a wake row at the reactor's dry instant: with the
  slower burn that instant lies beyond the wake look-ahead, so the wake waits for it
  (`nextWakeAt`).
- **Files:** `gameconfig/resources.json`, `gameconfig/buildings.json`, scenario tests and tools
  under `packages/domain/test/scenarios/` (`constraints.ts`, `constraints.test.ts`,
  `offline-week.ts`, `offline-week.test.ts`, `first-hour.ts`, `first-hour.test.ts`).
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
- **As built:** `packages/domain/src/mining/operation.ts` holds the operation value
  (`MiningOperation`, its phases and return reasons, `assertMiningOperation` with the new domain
  code `invalid_mining_operation`, mapped to `500`) and `miningPhaseEndsAt`, the instant at which
  an operation changes by itself. `transitions.ts` holds the five transitions, each a pure function
  of the operation and of what its caller read: `launchMiningOperation` and
  `recallMiningOperation` return a refusal (`no_available_mining_rig`, `asteroid_not_found`,
  `operation_not_recallable`) instead of throwing, and every transition returns one
  `MiningTransition` (the new operation, the units taken from the asteroid, the return reason, the
  cargo and the journal entries of `journal.ts`). The asteroid is still read under its row lock by
  the arrival, completion and recall, and its occupancy is still a query, passed to
  `arriveAtAsteroid` as a flag. On the API side, the row reads and writes moved to
  `apps/api/src/infra/mining-operations.ts` (the event type constants too, re-exported by
  `mining.service.ts`); `applyMiningTransition` saves a transition and its journal entries
  (mapped by `services/mining-journal.ts` and written through the `StationJournal` port), and
  `loadMiningPhaseEventSubject` (`game-domain-event-utils.ts`) is the load step the three mining
  handlers share. To make `P5-09` a term rather than a rewrite: the three phase-ending transitions
  take the instant they apply at, and the journal entry kinds are ready to join
  `StationJournalEntry`. Three details changed without changing an outcome: the launch generates
  the operation id (`randomUUID`) and dates `created_at` and `updated_at` at the launch instant
  instead of the database clock; a recall takes the asteroid's row lock whenever it runs, not only
  when it takes units; and a recall writes the asteroid's and the scan's times as
  `greatest(current, at)`, like the handlers, instead of `at`.
- **Files:** `packages/domain/src/mining/**`, the three mining handlers, `mining.service.ts`,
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
- **Files:** `packages/domain/src/mining`, `mining.service.ts`, `infra/mining-operations.ts`, the
  handlers, `db/schema.ts`, migration, contracts, the web mining card and types,
  `docs/adr/0010-mining-reservation.md`, GDD section 5.
- **As built:** ADR-0010 closes D15. `launchMiningOperation` takes the asteroid as the launch read
  it under its row lock and returns a `MiningTransition` whose `asteroidChange` reserves
  `min(cargo, units left)`; it refuses with the new code `asteroid_exhausted` (`409`) when nothing
  is left, and `asteroid_not_found` now means only a missing asteroid. The refusals run in the
  order rig, asteroid not found, asteroid exhausted, then the capacity check of `P4-02`
  (`storage_full`), so an asteroid that can give no haul is reported as such whatever the station
  holds. The operation stores the
  reservation in `quantity_target`, the one-way flight time in the new column `travel_ms`, and the
  units left after it in `asteroid_remaining_units_at_launch`, which replaces
  `asteroid_remaining_units_at_mining_start` in the schema, the snapshot contract and the web
  types. `arriveAtAsteroid(operation, at, rig)` and `completeMining(operation, at)` read nothing
  else, and the completion's return reason is `asteroid_depleted` when the launch left `0` units.
  A recall gives back `quantity_target - mined` and lowers `quantity_target` to what was mined, so
  it cannot release twice; an asteroid that gets units back is no longer depleted. The launch and
  the recall both refresh the player's scan with the units they saw. The arrival outcome
  `occupied_destination` and `isAsteroidBeingMined` are gone; the return reason
  `destination_occupied` stays in the domain list for return events queued before the change.
  Migration `0016_mining_reservation` drops the index and reserves units for the active operations
  of existing rows (the rig mining first, then the rigs flying out in launch order), so no wipe is
  needed. The web mining card shows the units left after the launch while a rig mines, instead of
  a value interpolated from the mining start. Tests: `transitions.property.test.ts` (conservation
  over random launches, recalls and late, unordered phase ends; same cargo in any order), the
  concurrent launch test in `station-lock.test.ts`, `services/mining-reservation.test.ts` (same
  outcome for an on-time and a late, reversed worker; a recall releases once, retries included),
  route tests in `mining.routes.test.ts`, and the migration test in `db/migrations.test.ts`.
- **Acceptance:** Tests: two stations launching at the last units of one asteroid get shares that
  sum to what was left; processing arrival and completion events in any order and with any delay
  gives the same cargo; a recall returns the unmined part exactly once; total units are conserved
  (property test). `docs/database.md` and `docs/route.md` updated.
- **Depends on:** P5-01, P1-10. **Lane:** A.

### P5-09 Mining settles on request

- **Scope:** Make mining part of `simulateStation`. With the haul fixed at launch, every phase
  time and the cargo are functions of the operation row, so the kernel can advance an operation
  through arrival, mining and return and credit the cargo at the return time. Add the mining terms
  to `nextChangeAt`. The three mining event types are replaced by the station wake event; queued
  old events are still handled. The reason a rig flies home is carried today by the payload of its
  return event and passed to `returnHome` by the handler (`P5-01`), so this item also gives it a
  place that outlives the event, on the operation.
- **Files:** `packages/domain/src/station/state.ts` (operations join the aggregate), a mining term
  in `station/terms/` with its entry in `station-terms.ts`, `packages/domain/src/mining`, `application/settle-station.ts`, the three mining handlers, registry.
- **As built:** `StationState` holds the station's active operations in launch order
  (`miningOperations`, with `withMiningOperation` and `replaceMiningOperation`), each with its
  asteroid's template and its `returnReason`, now a column of `mining_operations` (migration
  `0017_mining_settle`, which copies the reason of each queued return event). The term
  `miningPhaseEndTerm` (step `arrivals`, beside the factory cycle ends) calls
  `endDueMiningPhases` of the new `mining/phase-ends.ts`, which applies every due phase end of an
  operation at its own `phaseFinishAt` and adds the cargo of a rig that comes home; its journal
  entries join `StationJournalEntry`. `StationRules` gains `mining` (the rig and the asteroid
  compositions), so `stationRulesFromCatalog` takes the rig. The station repository loads the
  active operations with the station and saves the changed and new ones. The launch and the recall
  are station commands: `settleStation` takes a `prepareCommand` that reads and locks the asteroid
  after the simulation, and the command writes the asteroid units it moved after the save. The
  three mining handlers are replaced by one handler that settles at the event's `due_at` and
  deletes the row; the launch, the recall and the phase ends insert no event, and the station's
  wake row follows the next phase end. `lockMiningOperationRow` is gone. Two gaps of `P5-08` are
  closed: a recall first settles the station, so a rig whose arrival is overdue is recalled while
  mining with the units it mined; and `GET /v1/map` keeps listing a depleted asteroid while an
  operation that has not completed targets it (new partial index
  `mining_operations_active_asteroid_idx`), so the asteroid and the rig drawn over it no longer
  vanish for the trip that emptied it. The scan follows the same rule (`isOnMap` of
  `map.service.ts`, which now also holds the scan, `scanAsteroidForPlayer`): a depleted asteroid
  that the map lists can be scanned and shows 0 units, where the route answered `404` before.
  Tests: `station/simulate-mining.test.ts`,
  `mining/phase-ends.test.ts`, two new properties in `simulate.property.test.ts` (every rig comes
  home with its whole haul; split invariance with mining and an upgrade in one interval),
  `services/mining-settle.test.ts` (worker stopped and running, overdue recall, old event, map, scan),
  repository tests for the operations, and the migration test.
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
- **As built:** the two multipliers scale the mining rate, not the haul, as the descriptive
  `dock_rate_formula` of the config had it: the haul stays the reservation of ADR-0010, so units
  stay conserved, and better docks or a richer asteroid fill the cargo sooner. The new
  `mining/rate.ts` holds `miningRateMultiplierForLevel` (the docks' stat at a level) and
  `miningRateUnitsPerMin` (rig speed times docks multiplier times yield multiplier, rounded to the
  millionth). `launchMiningOperation` takes `docksRateMultiplier` and the asteroid's
  `yieldMultiplier` (`null` for a template the config no longer has, which counts as 1) and stores
  the rate on the operation (`miningRateUnitsPerMin`). `arriveAtAsteroid` and
  `recallMiningOperation` read it from the operation and no longer take the rig, so
  `MiningRules` and `StationRules.mining` hold no rig and `stationRulesFromCatalog(catalog)` takes
  no rig parameter. `asteroids.json` `mining_rules` keeps `rig_slot_stat` and gains
  `mining_rate_stat` (`mining_rate_multiplier`), checked by the stat reference rule and required on
  the docks by `miningDockRigConfig`, which also refuses at boot a rate stat that is not above 0
  at every level of the docks; the cycle, yield and distance formulas, which no code
  evaluated, are deleted. Migration `0019_mining_rate` adds
  `mining_operations.mining_rate_units_per_min` (`double precision`, above 0 and finite; `60` for
  existing rows, the rate the code applied to them) and drops `rig_power`, `distance_multiplier`
  and `idempotency_key` with its index, which no code wrote (a mining command keeps its key in
  `idempotency_keys`). The station snapshot gains `docks_mining_rate_units_per_min` (rig speed
  times the docks' multiplier, `null` without built docks; `miningDocksCapacity` reads the slots and
  the multiplier for the launch and the snapshot) and each active operation its
  `mining_rate_units_per_min`. The asteroid panel shows the rate a rig sent now would get (the
  docks' rate times the yield multiplier of the map, with the server's rounding), and the operation
  card the rate its launch fixed. The first-hour scenario of `P2-07` launches with the docks'
  multiplier at their level and the template's yield multiplier, so its mining phase runs at the
  stored rate (60 units per minute on common chondrite with level 1 docks, as before: the refinery
  still comes within the 20-minute budget). The `scanner_integration` block and the scanner stats are
  left to `P5-03` (D18). Tests: the table of hauls by template and docks level in
  `mining/rate.test.ts`, rate tests in `transitions.test.ts`, varied rates in the property tests,
  `game-config-mining.test.ts` (the domain copies against the real config),
  `routes/mining-rate.routes.test.ts` (the panel's product equals the stored rate, and an upgrade
  during the trip leaves the mining time unchanged), and the migration test.
- **Files:** `packages/domain/src/mining`, `db/schema.ts`, migration, `gameconfig/asteroids.json`,
  `gameconfig/README.md`, scenario tests.
- **Acceptance:** Table tests for hauls by template and dock level. The asteroid panel shows the
  same multiplier the server applies. No mining column or mining config key is left unused.
  `docs/database.md` updated.
- **Depends on:** P5-09. **Lane:** A.

### P5-05 Map read model

- **Scope:** Query stations with player names in one join, select only needed columns, accept an
  optional bounding box, and stop loading the whole `players` table.
- **As built:** `GET /v1/map` takes an optional `bbox=min_x,min_y,max_x,max_y` query parameter of
  integer map coordinates, bounds included (`mapQuerySchema` in `packages/contracts/src/map.ts`),
  and answers `400 invalid_payload` for a malformed box. The box filters stations and asteroids;
  `world_bounds` stays the whole world. `services/map.service.ts` is the read model:
  `getMapSnapshot(services, scope)` runs one `MapReader` per part of the map, `readMapStations`
  (stations joined to `players`) and `readMapAsteroids` (live asteroids with a left join to the
  reader's own scans), so a read costs two queries. `P7-09` and `P7-11` each add one reader and one
  response field. The single query value schema of the journal moved to `common.ts` to be shared.
  The web `fetchMapSnapshot` takes an optional `MapArea`; the map page still loads the whole
  world. The scale test is in `services/map.service.test.ts`: 500 stations and 2,000 asteroids,
  with and without a box, read in exactly two queries counted by a Drizzle query logger.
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
- **As built:** D18 is closed with option (a). The Scanner and Survey scales the new stat
  `scan_range_units` (working values 1200 map units at level 1, plus 300 per level), which
  `asteroids.json` names in the new block `scan_rules.scan_range_stat`; the `scanner_integration`
  block, its schema, the reference rule `rare-asteroid-profiles-exist` and the scanner stats
  `asteroid_list_size` and `rare_asteroid_chance` are deleted. The new reference rule
  `scan-range-grows` checks that an enabled building scales the stat, with a range above 0 at
  level 1 that never falls with the level. The domain module `scanner/range.ts` holds
  `scannerRulesFromCatalog` (built once at boot into `ApiGameConfig.scannerRules`),
  `scanRangeUnits` (the largest range of the built scanners, `null` without one),
  `stationScanArea`, `isInScanArea` (edge included) and `scanRefusal` (`scanner_required`, then
  `out_of_range`). The scan is the use case `scanAsteroid` (`application/scan-asteroid.ts`) on the
  port `AsteroidScans` (adapter `infra/asteroid-scans.ts`; `isOnMap` moved to
  `infra/map-asteroids.ts`): a station command that settles the station first, so a finished
  scanner upgrade counts at once, then refuses with `404 asteroid_not_found`,
  `409 scanner_required` or `409 out_of_range`, or stores the scan dated at the settle instant; a
  player without a station gets `404 station_not_found`. `launchMiningOperation` refuses with the
  new code `scan_required` (`409`) when the player has no stored scan of the asteroid, after the
  rig and existence checks and before the exhaustion and station checks; a stored scan stays
  valid, however old. `GET /v1/map` gains `scan_area` (`{ x, y, range_units }` or `null`) and
  `in_scan_range` on every asteroid, from a third reader, `readMapScanArea`, which reads the
  scanner level of the station's last settle without settling it. The asteroid panel disables the
  scan without a scan area or out of range and the launch until the asteroid is scanned, says why,
  and names the three new refusals. The first-hour scenario scans before each launch with the
  starter station's scanner. Tests: `scanner/range.test.ts`, the `scan_required` cases of
  `transitions.test.ts`, the `scan-range-grows` tests, `game-config-scanner.test.ts`,
  `routes/scan.routes.test.ts` (each refusal, the range edge, a finished upgrade, the launch),
  the contract test of both routes, the starter station test (scan then launch), and
  `AsteroidPanel.test.tsx` (the disabled states and the refusal messages). Tests that launch a
  rig record a scan first (`recordScan` of `test/miningFixtures.ts`).
- **Acceptance:** Route tests for `scanner_required`, `out_of_range`, `scan_required`. Panel tests
  for the disabled states. No scanner config key is left unused. `docs/route.md`,
  `gameconfig/README.md` and GDD updated.
- **Depends on:** P5-05, P5-08. **Lane:** B.

### P5-04 Belt replenishment

- **Scope:** A world-scoped event (enabled by `P1-04`) tops the belt up to
  `target_non_depleted_asteroids`, using the generator logic moved into the domain with the seeded
  random source that `P6-15` added (`seededRandom01` in `packages/domain/src/random/seeded.ts`).
  It runs when an asteroid depletes and on a slow schedule. The world bootstrap of
  `P0-11` calls the same function.
- **Files:** `packages/domain/src/world/asteroid-generation.ts`, `scripts/generateAsteroids.ts`,
  `scripts/worldBootstrap.ts`, new handler, `gameconfig/map.json` (`spawn_once` removed).
- **Open from `P5-03`:** A launch needs a scan and a scan needs the asteroid within the scanner's
  range (D18), but neither the station placement nor the belt guarantees an asteroid within the
  level 1 range of a station (1200 map units today). The average is about 9, so an empty disk is
  rare away from the edge of the world and more likely in a corner, and it becomes more likely
  as the asteroids near a station deplete. This item decides, with the owner, whether the
  replenishment keeps at least one asteroid that is not depleted within the level 1 scan range
  of every station, or whether the station placement (`packages/domain/src/map/spawn-rules.ts`)
  requires one, or whether a player in that case is expected to upgrade the scanner. The item
  built the first option as a config rule, `asteroid_spawn_rules.station_scan_guarantee`
  (`enabled`, `min_asteroids`), and left it off (`false`, `1`), which keeps the behaviour of the
  scope above: the top-up fills the belt to its target and promises nothing near a station. Turning
  it on is a config change. Whether to turn it on, and with which count, is an open question for
  the owner; the counts are content values for the balancing pass (`P7-12`).
- **As built:** `packages/domain/src/world/asteroid-generation.ts` holds the generator that
  `apps/api/src/map/asteroid-spawn.ts` held, which is deleted: `selectWeightedTemplate` and
  `planAsteroidBeltTopUp`, a pure function of a seed, the config values and the map (stations with
  their ids, every asteroid with its depletion flag). It draws from `seededRandom01(seed)` and
  returns the new asteroids, each with the seed `<seed>:<index>`. While the station scan guarantee
  is on, it first serves the stations in the order of their id, placing asteroids within the level
  1 scan range (`levelOneScanRangeUnits` of `scanner/range.ts`, the smallest range at level 1 of
  the scanner types) until each has `min_asteroids` that are not depleted; then it fills to
  `target_non_depleted_asteroids`. The guarantee's asteroids count towards the target and may leave
  the belt above it. Placement in a disk is the new `within` option of `findConstrainedPoint`,
  measured with `distanceUnits` like the scan. Where the world or a station's range has no room
  left, the plan reports `unplaced` or `stationsShort` instead of throwing, as the API generator
  did, so a crowded world cannot park the event. `gameconfig/map.json` loses `spawn_once` and gains
  `seed`, `top_up_interval_sec` (3600) and `station_scan_guarantee`; the new reference rule
  `station-scan-guarantee-fits` checks, while the guarantee is on, that the level 1 range is above
  `min_station_to_asteroid_distance`. In the API, `services/asteroid-belt.service.ts` runs a top-up
  in a transaction under the existing advisory lock (`topUpAsteroidBeltInTransaction`), seeded with
  `<seed>:<instant>` and dating the new rows at that instant. The world bootstrap tops up at the
  clock time and gains a step, `ensureAsteroidBeltTopUpScheduled`, which inserts the repeating row
  of the new world-scoped event `world.asteroid_belt.top_up.v1`; its handler
  (`handlers/asteroid-belt-top-up.handler.ts`) tops up at the row's `due_at`, then moves the
  repeating row one interval later or deletes a row that runs once. A mining launch whose
  reservation takes the last units of an asteroid (`depletesAsteroid` of the domain) inserts such
  a row due at its instant, and while the guarantee is on the creation of a station inserts one
  (`requestAsteroidBeltTopUp`, keyed by trigger, row and instant). `npm run asteroids:generate`
  tops up at the system clock time and schedules nothing. ADR-0003 records the event's place in
  the lock order: it locks no station and no asteroid row, and the inserts of its rows wait for
  nobody. Tests: `world/asteroid-generation.test.ts` (same seed, same asteroids, in any read
  order; the target; the spacing rules as a property, with and without the guarantee; every
  guarantee case; no room), the disk cases of `placement.test.ts`, `levelOneScanRangeUnits`,
  `depletesAsteroid`, the schema and reference rule tests, `map/config.test.ts`, and
  `services/asteroid-belt.service.test.ts` (same instant, same rows; a second top-up changes
  nothing; the repeating row moves; two rows at one instant create the asteroids once, also when
  two workers run them at the same time; a depleting
  launch asks for a top-up and a launch that leaves units does not; the guarantee on a full belt
  and off; station creation; a crowded world is logged; no station lock and no asteroid lock), with the bootstrap
  tests updated for the new step.
- **Acceptance:** Tests: same seed gives the same asteroids; the handler is idempotent; spacing
  rules from `map.json` hold. `gameconfig/README.md` updated.
- **Depends on:** P1-04, P1-02, P5-08. **Lane:** C.

### P5-06 Mining UX

- **Scope:** The mining docks panel lists rigs with phase, cargo and arrival time. The asteroid
  panel previews the expected haul per resource and the round-trip time, and explains why a launch
  is disabled.
- **Files:** `MiningDocksPanel.tsx`, `AsteroidPanel.tsx`, `MiningOperationCard.tsx`, a web import of
  the domain duration and allocation functions, the station snapshot contract.
- **From `P5-03`:** The map canvas did not draw the scan range: the asteroid panel alone said
  that an asteroid is out of range, after the player selected it. This item draws the
  `scan_area` of `GET /v1/map` around the player's station (a renderer in
  `apps/web/src/pages/map/render/`) and tells the asteroids in range from the others.
- **As built:** The client did not know the rig's cargo and speed, nor a trip's flight time, so
  the item also changes the station snapshot: it gains `mining_rig` (`cargo_units` and
  `move_speed_units_per_min` of the docks' rig, `null` without built docks) and each active
  operation its `travel_ms`, the one-way flight time its launch fixed. The domain gains
  `mining/haul.ts` (`miningHaulUnits`, the reservation rule, which `launchMiningOperation` now
  reads), `mining/trip-preview.ts` (`previewMiningTrip`: the haul, its resources, the flight out,
  the mining and the round trip of a launch now, or `null` when it would reserve nothing) and
  `mining/home-at.ts` (`miningOperationHomeAt`: the instant a rig is home if nothing recalls it).
  `mining/rate.ts` gains `miningRateAtAsteroid`, the docks' rate times a yield multiplier to the
  millionth: `miningRateUnitsPerMin` now rounds the docks' rate first and then applies it, and the
  web's `launchMiningRateUnitsPerMin` calls it on the docks' rate of the snapshot, so the rate of
  a preview is the rate the launch stores. Before, the launch rounded the product of the three
  exact factors, which is another millionth at some docks levels (level 5 at a yield of 1.15:
  97.399131 against the client's 97.399132) and could move the end of the mining by a millisecond.
  The web app depends on `@beltwork/domain` (ADR-0002 allowed it for read-only maths), and its
  `components/mining/miningTrip.ts` maps the snapshot and the map to those two functions. The
  operation card, which the mining docks panel and the asteroid panel share, shows the phase, the
  cargo, when the current phase ends and when the rig is home, each as a countdown and a clock
  time; the docks panel also counts the docked rigs. The asteroid panel previews the trip of a rig
  sent now for a scanned asteroid, from the player's last scan, and disables the launch with a
  label and a reason in this order: no built docks, every rig out, no scan, no units left at the
  last scan; it names the new `asteroid_exhausted` refusal too. The map draws the scan disk under
  the entities and rings every asteroid in range (`pages/map/render/scanArea.ts`), and the
  asteroid tooltip says whether it is in range. Two engineering changes came with the import: the
  web type checker reads the domain sources with `erasableSyntaxOnly`, so `FactoryFloor` and the
  game-config `IdSet` declare their fields instead of using constructor parameter properties, and
  `formatDuration` moved from the factory panel model to `components/formatDuration.ts`, shared by
  both panels. Tests: `haul.test.ts`, `trip-preview.test.ts` and `home-at.test.ts` (each against
  the transitions, with properties), `routes/mining-preview.routes.test.ts` (a preview made from
  the station and map responses equals the launch, and the return instant holds in every phase),
  the snapshot and contract tests for the two new fields, `miningTrip.test.ts`,
  `MiningOperationCard.test.tsx`, `MiningDocksPanel.test.tsx`, the trip preview and launch
  readiness cases of `AsteroidPanel.test.tsx`, `scanArea.test.ts`, the map page drawing test and
  the tooltip test.
- **Acceptance:** Component tests. The preview equals the server result for the same inputs (shared
  domain function).
- **Depends on:** P5-02, P5-03, P4-06. **Lane:** D.

### P5-07 Rig power draw and rig kits

- **Scope:** Each active rig adds power demand (GDD section 6.2). The launch check of D34 and the
  config bound on the reactor's `dry_power_kw` count the rig's draw (ADR-0007, section 10). Both
  still apply only while `station_constraints.launch_power_check` is true. Dock
  levels that add a rig slot cost `rig_kits`, which gives the assembler's first product a purpose.
- **As built:** The mining docks gain `power_rules.active_kw_per_rig`, which the power keys rule
  requires on a rig dock and refuses elsewhere. While `n` rigs are away the docks draw
  `(active_kw + n * active_kw_per_rig) * active_kw_scale_per_level ^ (level - 1)`, rounded to
  whole watts once (`buildingDrawW` in `packages/domain/src/station/power.ts`, which now takes
  the rigs away). The station demand, the factory floor's loads, the essential demand of a launch
  (with the new rig counted) and the config bound on `dry_power_kw` all read it, and ADR-0007 is
  amended (sections 4, 10, 11 and 12). Rig kits are a new optional list of `buildings.json`,
  `stat_increase_costs`: each entry names a stat of the building's own `level_scaling` (the
  buildings schema checks it) and a `cost` with a `cost_multiplier_per_increase`, and only the
  levels at which that stat rises pay it, the `k`-th such level `cost * multiplier ^ (k - 1)`.
  A reference rule refuses a stat that never rises up to `max_level`, and the resource and
  credits rules read these costs too. `constructionCost` applies them, so the build, upgrade and
  cancel commands and the snapshot needed no change, and ADR-0005 is amended (section 3). Unlike
  `level_extra_costs`, such a level may cost less of that resource than the level below. The
  owner made every amount a config value for `P7-12`; the placeholders are 6 kW per rig, which
  keeps the bound at 79 393 W under the 80 kW baseline and refuses a dry station with docks at
  level 10 a second rig, and 4 `rig_kits` at level 3 of the docks, growing by 1.5 per new slot
  (6, 9 and 14 at levels 5, 7 and 9). Tests: the draw with 0, 1 and 2 rigs and the launch check
  with the check on and off (domain), the upgrade costs (domain table and an API test on the
  repository config, which also checks that the assembler makes `rig_kits` before a level needs
  them), and a route test in which a dry station launches a first rig and is refused a second
  with `409 insufficient_power`, and launches both while the check is off. The first-hour
  scenario passes unchanged. The constraint and offline scenarios came with `P4-08`, which was
  merged after this item was built, and pass unchanged with the draw per rig: the station of the
  first session draws at most 62.2 kW with a rig away (56.2 kW without the draw per rig) against
  120 kW, the factors of two factories (807 to 900 at radiators level 1) do not move because heat
  binds them, and the 80 kW baseline still carries the launch of the offline week. The API tests
  on the repository config combine both items: rows b and c of example 1 of ADR-0007 draw
  55 000 W and run at full speed, and row g draws 203 954 W for a station factor of 588, set by
  power alone since its radiators now dissipate 33 266 mhps.
- **Files:** `gameconfig/buildings.json`, `packages/domain/src/station/power.ts`, construction costs.
- **Acceptance:** Tests for demand with 0, 1 and 2 rigs and for the upgrade cost. Tests that a dry
  station is refused a second rig with `insufficient_power` while `launch_power_check` is true and
  is not refused while it is false. The first-hour, constraint and offline scenarios still pass.
- **Depends on:** P4-03, P3-09, P5-09. **Lane:** D.

## 12. Phase 6: Economy Core

**Goal.** Credits exist and are accounted for exactly. Trading hubs exist in the world, each with
its own stock and prices, and a player can send a freighter to a hub to sell and to buy at a price
that is fixed when the freighter leaves. Mars and the Moon open delivery contracts every week that
pay credits for advanced materials and use the goods up. The goods are flown to the Aldrin Cycler,
which crosses the map once a week.

**Rationale.** This is the centre of the vision and the part where a bug creates or destroys
value. It is built as a pure pricing model plus a double-entry ledger, each with invariants that
tests can state, before any screen is added. At the end of this phase the whole market works
through the API: every trade is one player against one NPC hub, so it needs no second player, no
order matching and no delivery into another station. The delivery contracts are built on the same
trips and the same ledger. They are the one renewable source of credits and the one place where
finished goods leave the game, so they carry their own invariants: a contract never takes more
than its demand, and every credit it pays is one tagged ledger entry. The Aldrin Cycler that
collects the deliveries is a closed form of the time, like everything else that moves here.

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
for the delivery contracts, and rewritten the same day for the Aldrin Cycler (D31).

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
different price at each hub. A commodity may also set `hub_buys` to false (default true): the hub
then sells it and never buys it, so its stock only falls from its seed. That is how the config
expresses goods that only hubs sell, which the owner made a config choice on 2026-12-15 and which
`P7-12` decides (section 4).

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
and after and the parameters it replaced, so the price history shows the step and the trades of
every period can be priced again. `hub_buys` (point 1) is one of the stored
parameters: a change of it moves no price and applies from the next trade. The bounds of point 2 (the price range, the
round trip and the total paid out) are stated for one set of parameters: they hold between two
changes, once the stock is inside the new limits. A change of parameters is an operator's act
and is checked with the harness (`P7-06`) before it ships.

**5. Trips (D11, D20).** A station needs a Trade Dock (point 7) and a free freighter. A trip goes
to one hub. Its outbound leg carries the goods sold and its return leg the goods bought, each up
to the freighter's `cargo_units`. A commodity appears at most once in a trip. A trip to a hub
carries no delivery: deliveries to contracts travel on a trip of their own to the Aldrin Cycler,
which uses a freighter like any trip ("Delivery contracts design", point 6). One leg lasts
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
9). There is no entry kind for a building: credits are for trading and no building costs credits
(D8, decided by the owner), so `hub_purchase` and `commission` are the only sinks.

**7. Trade Dock (D22).** The station building that the GDD called "Trading hub" until 2026-12-14 is
named Trade Dock, so that "hub" always means the map entity. It is required to trade. Its config
gives the freighter (`cargo_units`, `move_speed_units_per_min`), and its level raises the number of
freighters and lowers the commission on sales. The rate of a sale is the larger of the level's
`commission_rate` and the floor `min_commission_rate` of `hubs.json`, a config value that `P7-12`
sets (owner, 2026-12-15). It is not part of the pre-built core (D14). Its first level is priced so
that the first-hour scenario reaches it.

**8. Locks.** The commit runs in one transaction, in the lock order of ADR-0003:

1. Lock the own station row (`withStationLock`) and settle it.
2. Check the command against the station: Trade Dock, free freighter, cargo capacity, inventory,
   storage room.
3. Lock the hub row (`withHubLock`: `SELECT ... FOR NO KEY UPDATE` on `hubs`). The lock covers
   the hub's commodity rows and the hub's account. A transaction locks at most one hub. A
   delivery trip locks the row of the contract week at this step instead of a hub ("Delivery
   contracts design", point 10), and no transaction locks both.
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
- _Size._ A line is limited by the freighter's cargo and by the stock limits. Trips are limited by
  the number of freighters and the travel time (ADR-0013).
- _Cornering a commodity._ An empty stock is one way to hurt others that the price curve does not
  stop: a rich player can buy a commodity until the hub has none, and every other buyer then gets
  `hub_stock_limit` until somebody sells. It costs the cornering player the highest price, the
  goods can only be sold back at a loss, and an empty hub pays its best price to the first
  seller. But it breaks the cozy pillar (no loss caused by other players) for anyone who needs
  that commodity. The owner accepted it (ADR-0013, 2026-12-17): the price curve charges the
  cornering player for every unit, and no cap per player refuses a trade. D17 already makes sure
  that no station depends on a purchase to recover.

### Delivery contracts design

This section is the design that `P6-01` records in ADR-0011 and that `P6-14` to `P6-18`, `P7-10` and
`P7-11` build. It applies the owner's three decisions of 2026-12-14 (D8, D23 to D28 and D30 to D32,
quoted in section 4). Where a point says "decided", the owner decided it. Where it says "recommended
default", it is a choice of the roadmap that the owner has not confirmed: the step bound and the
budget of the controller (point 4), D29, and the details of the cycler (D31), of the delivery trip
(D26) and of the daily active players (D32). Section 4 lists the open ones as questions. The words
are used as follows: a **contract** is one request by one hub for one resource during one week, the
**issuer** is the operator of that hub (Mars or the Moon), a **template** is a pair of issuing hub
and resource that opens one contract every week, a **contract week** is one week with its contracts,
the **cycler** is the Aldrin Cycler that collects the deliveries of one contract week, a
**delivery** is a line of a trip to the cycler that carries goods for one contract, and a
**contribution** is the total one player has delivered to one contract.

**1. What a contract is.** Contracts are the renewable source of credits and the place where goods
leave the game (D23): the issuer pays a reward for every unit delivered, and the delivered goods
enter no stock. A contract is public and shared by all players (D24): it is one row with one demand
and one progress number, and everyone can contribute until the demand is reached. A player may
deliver any quantity up to the demand that is left: there is no limit per player (D28, decided). A
contract is large. It is sized so that all players together need most of the week to fill it (D27,
decided), and it is late-game content (D30, decided). The goods are not flown to the issuing hub.
They are flown to the Aldrin Cycler of the week (D26 and D31, decided; point 2). The row stores its
contract week (which gives `opens_at` and `closes_at`), the issuing hub, the resource,
`reward_per_unit`, `demand_units`, the `budget_credits` and the `active_player_days` it was sized
from, `committed_units` (the progress) and `filled_at`. The reward and the demand are fixed when the
row is created and never change during the week, so neither a config change nor anything the players
do alters a running contract. Only `committed_units` and `filled_at` change.

**2. Weeks and the Aldrin Cycler (D31).** Contracts are weekly (D23). Recommended default: a week is
the ISO week in UTC. It opens on Monday at 00:00:00 UTC and closes at the same instant seven days
later, so `closes_at = opens_at + 7 days` and one week's `closes_at` is the next week's `opens_at`.
The interval is half-open: a week is open at time `t` when `opens_at <= t < closes_at`. UTC has no
daylight saving time, so every week has the same length. `weekOf(instant)` is a pure domain
function. Each week has one row in `contract_weeks`, with `opens_at`, `closes_at` and the path of
its cycler.

The owner decided the concept on 2026-12-14: the resources are sent to an Aldrin Cycler that crosses
the map over the week on a random linear trajectory between opposite sides. The rest of this point
is the recommended design. Mars and the Moon stay the issuers: a contract carries the name of its
hub, and that hub's contract account pays the reward. The hubs no longer receive the goods.

_One cycler per week._ Each contract week has exactly one cycler, and it collects the deliveries for
the contracts of both issuers. This is what "a cycler" says, and it is the simplest design that
fits: one freighter trip can carry deliveries for a contract of Mars and one of the Moon, the map
shows one path, and the week has one shared row to lock (point 10). With one cycler per issuer a
station would fly two trips and read two paths, and the week would have two locks for one set of
contracts.

_Path._ The map is the rectangle `world_bounds` of `map.json`, today 10,000 by 10,000 units. The
path is drawn when the contract week is created (point 5):

```text
rng       = seeded generator from (cycler.seed, opens_at)
direction = one of west to east, east to west, south to north, north to south (1/4 each)
m         = edge_margin_permille / 1000
A         = the point of the entry side at the fraction m + rng() * (1 - 2 * m) of its length
B         = the point of the opposite side at the fraction m + rng() * (1 - 2 * m) of its length
```

`A` is the entry point and `B` the exit point. Both are stored on the week's row (`entry_x`,
`entry_y`, `exit_x`, `exit_y`) and never change. The generator is the seeded random source of the
domain (`seededRandom01`, added by `P6-15` and used by `P5-04` for the belt), and it takes `rng()`
in a fixed order (direction, `A`, `B`). The path depends only on the config and on `opens_at`, so
it is the same whoever creates the week and whenever, and a test can name the path of any week.
Everything after the creation reads the stored points, so a later change of the map, of the margin
or of the seed does not move a cycler that is under way. The margin keeps the path away from the
corners, where it would run along an edge of the map.

_Position._ The cycler moves on the straight line from `A` to `B` at constant speed:

```text
T    = closes_at - opens_at                (seven days, in milliseconds)
u    = (B - A) / T                         (the velocity, a constant vector)
p(t) = A + u * (t - opens_at)              for opens_at <= t < closes_at
```

`p(t)` is a closed form of the time. Only `A` and `B` are stored, and nothing ever moves the cycler:
there is no tick, no event and no write. Every reader (the map, the contracts page, a quote, a
commit) computes `p(t)` from the week's row and the clock, with one domain function, and the browser
computes it with the same function between two polls. At `opens_at` the cycler is at `A`, on the
edge of the map. At `closes_at` it is at `B` and gone, and the cycler of the next week enters at its
own `A`, usually on another side. The two are different vessels, and nothing connects their paths.

_Speed._ The speed is derived and not configured: it is the length of the path divided by the week.
A path between opposite sides is at least as long as the map is wide, so no minimum length is
configured either. With the first values a path is between 10,000 and about 12,806 units long, and
the cycler moves at 0.99 to 1.27 units per minute. A freighter moves at the speed the Trade Dock
gives it (`P6-07`), of the order of the 300 units per minute of a rig, so it is some hundreds of
times faster. `P6-14` checks in the config that the freighter is faster than the fastest possible
cycler, which is what makes a meeting always exist (point 6).

_What it changes in play._ A delivery trip is as long as the way to the cycler. A station near the
week's path has a short trip on the days the cycler passes it, and a station far from the path has a
long trip all week. With the first values the outbound leg is between a few seconds and about 47
minutes, the time a freighter needs for the diagonal of the map. So the day of a delivery is a
choice: wait until the cycler is near, and keep the freighter free for the hubs meanwhile, or
deliver now, before others take the demand. The reward per unit is the same for every station and
every day. Only the freighter's time differs. The path is drawn anew every week, with each of the
four directions as likely as the others, so over the weeks no side of the map is favoured. The
centre of the map is: a station there is on average nearer to a path between opposite sides than a
station in a corner (section 4, question 7).

**3. Config.** `gameconfig/contracts.json` lists the templates of each issuing hub (a hub of
`hubs.json`) and holds the values of the cycler. A template is identified by its hub and its
`resource_id`, and it opens one contract every week, so each week's contract has exactly one
predecessor: last week's contract of the same template (the owner's "previous (identical) demand").
The owner decided that contracts request advanced materials, so the resource must carry the tag
`advanced_component` in `resources.json` (today `rig_kits` and `station_parts`, the outputs of the
assembler's advanced blueprints). A hub does not have to trade a resource on its market to request
it. The price range is the owner's (0.5 to 2 times the base value), and so is the target band. The
other values below are recommended first values, and `P8-08` tunes them.

| Value                         | Where    | First value         | Meaning                                                                                                       |
| ----------------------------- | -------- | ------------------- | ------------------------------------------------------------------------------------------------------------- |
| `base_budget_credits`         | template | set by `P6-14`      | The roadmap's reading of the owner's "base value": the credits one contract can pay per daily active player.  |
| `seed_price_credits`          | template | the reference value | The reward per unit of the template's first contract. It must lie in the price range.                         |
| `min_price_permille`          | file     | 500                 | Lowest reward per unit, in thousandths of the reference value. Decided by the owner.                          |
| `max_price_permille`          | file     | 2000                | Highest reward per unit, in thousandths of the reference value. Decided by the owner.                         |
| `target_fill_permille`        | file     | 850                 | The part of the week after which a contract should be full.                                                   |
| `max_step_permille`           | file     | 1250                | The largest factor by which the reward may rise in one week. It falls by at most the reciprocal.              |
| `min_daily_active_players`    | file     | 1                   | The floor under the player count, so that an empty world still gets a contract.                               |
| `min_trade_dock_level`        | file     | 3                   | The Trade Dock level from which a station may deliver (point 11).                                             |
| `cycler.seed`                 | file     | a fixed string      | The seed of the weekly path. With `opens_at` it gives the path of a week (point 2).                           |
| `cycler.edge_margin_permille` | file     | 100                 | The part at each end of a map side where the cycler neither enters nor leaves.                                |
| `sink_faucet_target`          | file     | absent (no target)  | Optional `min_permille` and `max_permille` of the weekly ratio of sinks to faucets (point 9). Set by `P7-12`. |

The **reference value** of a template is the `base_value_credits` of its resource in
`resources.json`, after the rescaling of `P6-10a` (3,000 credits for `station_parts`, 2,400 for
`rig_kits`). The price range in credits is `p_min = ceil(reference * min_price_permille / 1000)` and
`p_max = floor(reference * max_price_permille / 1000)`: 1,500 to 6,000 credits for `station_parts`
and 1,200 to 4,800 for `rig_kits`. The cycler has no speed and no path length in the config: both
follow from the map and the week (point 2). The map itself stays in `map.json`.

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
asked.

_Daily active players (D32, decided)._ The owner decided that the count is taken from each player's
last connection date and that every registered player counts, also one whose station is below the
gate of point 11. A player is active on a UTC day when they connected on that day. A **connection**
is an authenticated request: any request that carries a valid session of the player, a read as much
as a command. What the worker does for a player who is away is not a connection. The time of a
connection is the injected clock's time for that request.

Two things record it. `players.last_seen_at` is the last connection date. The authentication step
sets it to the request's time when the stored value is older than five minutes (an API setting,
`last_seen_throttle_seconds`) or lies in an earlier UTC day, with `greatest`, so it never moves back
and is written at most once every five minutes per player. The table `player_connection_days` holds
one row per player and UTC day. The same step inserts the row of the request's day when
`last_seen_at` shows that this is the player's first connection of that day
(`INSERT ... ON CONFLICT DO NOTHING`). So a row for a player and a day exists exactly when the
player's last connection date lay in that day at some moment.

The rows are needed because the last connection date alone cannot be counted per day. It is one
instant per player and each connection overwrites it: on the Monday on which a contract is sized, a
player who connected on every day of the week before and a player who connected only on Sunday have
the same `last_seen_at`. A count of the players whose `last_seen_at` falls in a given past day would
count each player once, for their latest day only, and its result would depend on when it is run. A
snapshot taken once a day has the same fault in a smaller form: it is right only when it runs at
00:00 UTC exactly, which makes it a tick, and a day whose snapshot ran late or not at all cannot be
recovered. The row per player and day is written at the moment of the connection and never changes,
so the seven days before `opens_at` are complete when the contract is created and the count does not
depend on who creates the contract or when.

Recommended default: guests deliver like anyone (D13) and are not counted. A guest account costs one
click, and every counted player adds `base_budget_credits` to what the week can pay, so counting
guests would let anyone raise the budget for free. The connections of a guest are recorded like any
other, and a guest who registers is counted with all their days from then on. The owner's answer
does not mention guests (section 4, question 2).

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
- A contract filled in the last 15 percent of the week is on target and is repeated unchanged. The
  owner accepted this band on 2026-12-14. Without a result that counts as right, the reward would
  change every week for ever.
- No step changes the reward by more than a factor of 1.25, up or down, so the amount changes by at
  most the same factor. The two bounds are reciprocal, so a rise followed by a fall returns to the
  same reward, within one credit of rounding.
- The rounding always moves: `ceil` for a rise and `floor` for a fall, so a contract that missed the
  target changes the reward by at least one credit. `P6-10a` makes every reference value at least
  100 credits, so every reward is at least 50 credits and a step of 25 percent is at least 10.
- When the number of active players changes, the budget changes with it and the reward does not: the
  demand grows or shrinks in proportion, at the same reward. The step bound applies to the reward
  only, and the demand follows the players without a bound, as the owner asked. The reward moves
  in the weeks after, when the new players deliver more or less per head than the old ones.
- The rule stops at the limits of the price range. The amount is the budget divided by the reward,
  so for one number of players it lies between `budget / p_max` and `budget / p_min`, a factor of 4
  with the owner's range. At `p_min` a contract that is still filled early is not enlarged, and at
  `p_max` one that is still not filled is not reduced. There "most of the week" is not reached: the
  template's `base_budget_credits` is wrong and the final balance pass corrects it (`P8-08`).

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
(D32), so a wave of new players enlarges the demand, the older stations do not
fill it, and the reward rises by the step bound per week until they do or it reaches `p_max`. It
comes down the same way once the new stations deliver. The reward cannot drift either: it
stays in `[p_min, p_max]`. At `p_max` a contract that is still not filled is simply repeated, and
what it pays is the units delivered times `p_max`, less than the budget. At `p_min` a contract that
is still filled early is repeated too, and pays its budget. The cycler adds one thing the rule
does not see: in a week whose path runs far from most stations the trips are longer and a contract
fills somewhat later. A trip costs minutes against a week, so the effect is small, and the fill time
it shifts is the very number the rule corrects. The harness (`P7-06`) runs the rule for several
weeks, with a new path every week, and asserts the bounds and the settling.

_Example._ `station_parts`, reference value 3,000 credits, so the reward stays between 1,500 and
6,000. `seed_price_credits` is 3,000 and `base_budget_credits` is 60,000. The players' supply is
assumed to grow with the square root of the reward and to arrive at an even pace: in a week without
a limit the players of the first world would deliver `342 * sqrt(p / 3000)` units, rounded to the
nearest unit, which is little:

| Week | Daily active players | Budget    | Reward per unit    | Demand | Delivered | Result                         | Credits issued |
| ---- | -------------------- | --------- | ------------------ | ------ | --------- | ------------------------------ | -------------- |
| 1    | 40                   | 2,400,000 | 3,000 (seed)       | 800    | 342       | 43 percent filled              | 1,026,000      |
| 2    | 40                   | 2,400,000 | 3,750 (step bound) | 640    | 382       | 60 percent filled              | 1,432,500      |
| 3    | 40                   | 2,400,000 | 4,687 (step bound) | 512    | 427       | 83 percent filled              | 2,001,349      |
| 4    | 40                   | 2,400,000 | 5,621              | 426    | 426       | full at 91 percent of the week | 2,394,546      |
| 5    | 40                   | 2,400,000 | 5,621              | 426    | 426       | full at 91 percent             | 2,394,546      |
| 6    | 60                   | 3,600,000 | 5,621              | 640    | 640       | full at 91 percent             | 3,597,440      |

In week 6 half as many players again are active: the budget and the demand grow by half and the
reward stays, because the supply is assumed to grow with the players. In a second world with the
same config the players would deliver `1480 * sqrt(p / 3000)` units, about four times as much, and
the rule goes the other way:

| Week | Daily active players | Budget    | Reward per unit    | Demand | Delivered | Result                         | Credits issued |
| ---- | -------------------- | --------- | ------------------ | ------ | --------- | ------------------------------ | -------------- |
| 1    | 40                   | 2,400,000 | 3,000 (seed)       | 800    | 800       | full at 54 percent of the week | 2,400,000      |
| 2    | 40                   | 2,400,000 | 2,400 (step bound) | 1,000  | 1,000     | full at 76 percent             | 2,400,000      |
| 3    | 40                   | 2,400,000 | 2,132              | 1,125  | 1,125     | full at 90 percent             | 2,398,500      |
| 4    | 40                   | 2,400,000 | 2,132              | 1,125  | 1,125     | full at 90 percent             | 2,398,500      |

Both worlds settle inside the owner's range. A world that would settle above 6,000 or below 1,500
stays at that limit, and its `base_budget_credits` is corrected.

**5. Creation without a tick.** One function, `ensureContractWeek(week)`, creates a contract week
when it does not exist yet: the week's row with the path of its cycler, and one contract for every
template of every issuing hub. It runs in a transaction of its own that holds no station lock and no
hub lock:

1. It reads the latest contract week that opened before this one, the predecessor week, and locks
   its row (the cycler lock of point 10).
2. It inserts the row of the new week with its path (point 2), with `ON CONFLICT DO NOTHING` on the
   unique `opens_at`. If no row was inserted, another caller has created the week, and it stops.
3. For each template it reads the predecessor, which is the latest contract of the same hub and
   resource in an earlier week, counts the active player days of the seven days before `opens_at`,
   computes the reward and the demand as in point 4, and inserts the contract. A template with no
   predecessor starts from its seed.

The lock of step 1 is the one every delivery to the predecessor week takes, so the progress that
step 3 reads is final (point 7). The first week of a world has no predecessor: step 1 locks nothing,
and the unique index decides between two callers. Three callers use the function:

- The world bootstrap, for the week that contains the current time, so a new world starts with a
  cycler and with contracts at their seed reward.
- One world-scoped event, `contracts.week.open.v1`, due at the next week boundary. Its handler
  ensures the week that contains the clock's current time and moves its own row to that week's
  `closes_at`. The event has no station: its row is claimed directly, and the handler then locks
  contract week rows and never a station or a hub (ADR-0003). It has a fixed idempotency key, so the
  world has one such row.
- The read routes that show the current week (the contract routes of `P6-18` and the map route of
  `P7-11`), when the current week has no row. So a cycler and its contracts appear without the
  worker, as soon as one player looks. The route first reads without a lock. Only when the week's
  row is missing does it call the function, before it does anything else. So a read locks a contract
  week row at most a few times per week, for one short transaction, and every other read takes no
  lock.

The event exists so that a week opens on time. It is not needed for correctness, and the result does
not depend on the caller: the path follows from the config and `opens_at` (point 2), the predecessor
is final when its week is over (point 7), and the connection days counted are in the past. So a week
created late has the same path, the same rewards and the same demands as one created at the
boundary, and its cycler is where it would have been: `p(t)` does not depend on when the row was
written. There are two small exceptions: a guest who registered in between is then counted, and a
connection in the last instant of Sunday whose row is committed after a creation that ran at the
boundary is missed. A week in which no caller ran has no row, no cycler and no contracts, and nobody
loses anything by it. The next contract of a template then reads the latest one that exists, however
old it is.

**6. A delivery is a trip to the cycler (D26).** The owner decided the destination. The rest of this
point is the recommended default. A delivery trip is a freighter trip (hub design, point 5) whose
destination is the cycler of the current week instead of a hub. It needs a free freighter like any
trip. It carries only delivery lines: each names a contract of the current week and a quantity, for
contracts of either issuer, a resource appears at most once, and the lines together fit in the
freighter's `cargo_units`. It has no sale line and no purchase line, and a trip to a hub has no
delivery line: a request that mixes them is refused with `trip_mixed_destination`. A trip has one
destination, and its commit takes one shared lock (point 10). The return leg of a delivery trip is
empty.

_Meeting the cycler._ The freighter leaves the station `S` at the commit time `t0` and flies in a
straight line, at its speed `v`, to the point where it meets the cycler. The cycler moves on with
the velocity `u` of point 2 while the freighter is on its way, so the meeting time is the solution
of one quadratic equation. With `c = p(t0) - S`, the vector from the station to the cycler at
commit, and all speeds in units per millisecond:

```text
|c + u * tau| = v * tau                    (after tau, freighter and cycler are at one point)
a   = v^2 - |u|^2
b   = c . u                                (dot product)
d   = |c|^2
tau = (b + sqrt(b^2 + a * d)) / a          (the one root that is not negative, because a > 0)

out_ms    = ceil(tau)
arrive_at = t0 + out_ms
M         = p(arrive_at)                   (the meeting point)
back_ms   = travelDurationMs(distance(M, S), freighter speed)
return_at = arrive_at + back_ms
```

The equation is `a * tau^2 - 2 * b * tau - d = 0`. The freighter is faster than the cycler (`P6-14`
checks it), so `a > 0`, the value under the square root is not negative and exactly one root is not
negative: a meeting always exists, and it is the earliest one. When `b < 0` the domain evaluates
the same root as `d / (sqrt(b^2 + a * d) - b)`, which loses no digits to cancellation. The
distance the freighter still lacks falls as `tau` grows, so rounding `tau` up to a whole
millisecond keeps the meeting point within the freighter's reach. The freighter flies back from `M`,
not from where the cycler was at commit. It flew straight from the station to `M`, so the two legs
cover the same distance and their durations differ only by the rounding to whole milliseconds. The
values are computed in double precision from the stored path, the station's position and the commit
time. Addition, multiplication, division and the square root are rounded the same way on every
platform, so the API, the browser and the harness get the same result from the same inputs. A length
is therefore the square root of the sum of the squares, and not `Math.hypot`, whose rounding the
language leaves to the engine. `arrive_at`, `return_at` and `M` are computed once, at commit, and
stored on the trip row. Nothing computes them again.

_Reach._ A trip is refused with `cycler_out_of_reach` when `arrive_at >= closes_at`: the cycler
would have left the map before the freighter met it. A freighter that leaves later never arrives
earlier, so each station has one last instant at which a delivery is still accepted. It is the
week's end less the flight to the exit point,
`closes_at - travelDurationMs(distance(B, S), freighter speed)`, moved back by the millisecond or
two that the rounding takes: the domain function starts from that value, steps back until
`meetCycler` accepts, and then forward while the next millisecond is still accepted. The refusal
carries that instant and `closes_at`, and the read route gives it per station, so the page can say
"deliver before". With the first values it lies at most about 47 minutes before the end of the
week.

| When        | Delivery trip                                                                                                                                                                                                               |
| ----------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Commit      | Goods leave the inventory and are consumed. `committed_units` and the player's contribution rise. The reward goes from the issuer's contract account to transit. `arrive_at`, `return_at` and the meeting point are stored. |
| `arrive_at` | The freighter meets the cycler. The reward moves from transit to the wallet.                                                                                                                                                |
| `return_at` | Nothing. The freighter is free.                                                                                                                                                                                             |

- **Counted at commit.** The contract's progress rises when the freighter is committed, as a hub's
  stock does (D19). `committed_units` therefore always includes cargo in transit, there is no second
  number, and the demand cannot be oversubscribed. If deliveries were counted on arrival, ten
  freighters could aim at the last hundred units and nine would arrive at a filled contract.
- **Checks at commit.** Against the station, under the station lock: the Trade Dock is at least at
  `min_trade_dock_level`, else `contract_locked` (point 11); a freighter is free; the cargo fits;
  the inventory holds the goods; and the freighter meets the cycler before `closes_at`, else
  `cycler_out_of_reach`. The path of a week never changes, so this last check needs no lock on the
  week. Then under the cycler lock (point 10): the week is open at `t0` and has no successor, else
  `contract_closed` (point 7); every contract named belongs to that week, else `contract_not_found`;
  and `committed_units + q <= demand_units`, else `contract_demand_limit` with the largest quantity
  that fits. There is no check per player. A line is refused as a whole and never cut, and the trip
  stays all or nothing, so a trip always moves the quantities the player confirmed.
- **Filled.** The commit that brings `committed_units` to `demand_units` also writes `filled_at`,
  its commit time. The next week's controller reads it (point 4).
- **The reward is fixed and exact.** `reward = q * reward_per_unit`, in whole credits with no
  rounding. Every unit of a contract pays the same to every player for the whole week (point 4), so
  there is no price to move, no limit field on the line, and nothing to gain by delivering in parts.
  No commission is taken on a delivery. A quote can go stale in two ways: other players take the
  remaining demand first, or the cycler moves on. The second changes the trip times by little and
  never the reward.
- **Paid on arrival.** The reward is posted to the player's transit account at commit and moves to
  the wallet at `arrive_at`, when the freighter meets the cycler, by the same settle step as sale
  proceeds. `arrive_at` always lies inside the week. If the owner moves sale proceeds to commit
  (section 4, question 1), rewards move with them.
- **Final.** A committed delivery cannot be recalled (D20). The goods are gone at commit and the
  reward is certain.
- **Station-local.** The trip row stores its times and its meeting point, and each line stores its
  reward. At `arrive_at` the settle reads only the trip rows and the player's two accounts, never
  the contract and never the week's row, so a player who is away is paid at the same time with or
  without the worker.

**7. The end of a week (D29, recommended default).** At `closes_at` the cycler leaves the map and
the week's contracts close. Precisely:

- A delivery counts for a contract if and only if its trip was committed at a time `t` with
  `opens_at <= t < closes_at` and meets the cycler before `closes_at`. Both are checked at commit
  (point 6), so every delivery that counts is also paid inside its week. Only the empty return leg
  of a freighter may end after `closes_at`, and nothing depends on it.
- A commit at or after `closes_at` is refused with `contract_closed`, and one in the last minutes
  before it with `cycler_out_of_reach` when the freighter would come too late. A commit that reaches
  the cycler lock after the week's successor was created is refused with `contract_closed` too,
  whatever its own time: the successor was sized from the final progress, which must not change
  afterwards. This can only happen to a commit that was in flight at the boundary. Goods a player
  made for a contract that closed stay in the station and can be delivered to a later contract or
  sold.
- The demand that was not delivered, `demand_units - committed_units`, lapses. It is not carried
  into the next week and nobody is penalised. It is what makes the next contract of the template
  smaller and better paid (point 4), which is the owner's rule for a partial contract.
- Nothing is written when a week closes: "closed" is `closes_at <= now`, and "filled" is
  `committed_units = demand_units`. Since every counted delivery was committed before `closes_at`,
  the progress and the leaderboard of a contract are final at that instant and never change again.
  The cycler needs no write either: after `closes_at` no reader draws it.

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
way a finished good leaves the game other than being built into a station.

The owner decided on 2026-12-14 that credits are for trading and are not a building cost (D8). So
credits leave the players through the spread, when goods are bought back from a hub for more than
the hub paid, and the commission on sales. Both are paid only by players who trade at hubs. On
2026-12-15 the owner made the further sinks config values: a floor under the commission
(`min_commission_rate`, hub design point 7) and goods that only hubs sell (`hub_buys`, hub design
point 1), whose purchases are a sink that no earlier sale offsets. Both are paid through the entry
kinds `commission` and `hub_purchase`, and nothing else takes credits out. The money supply
therefore grows, week after week, by what the contracts issue less what the hubs take back. This is
the intended result of the owner's decision and not a fault to tune away. A target for the ratio of
sinks to faucets is an optional config value, `sink_faucet_target` in `contracts.json` (a range in
permille, added by `P6-14`): `P7-12` decides whether to set one, and the harness (`P7-06`) and
`P8-08` measure each week's ratio against it. No test asserts it. Three things keep the growth in
bounds that can be stated. A week adds at most its budgets, which is the sum of
`base_budget_credits` per daily active player. A reward is never above twice the base value of the
goods. And hub prices follow the stock and not the money in the game (hub design, point 2), so a
larger money supply does not raise a single price: it lets a rich player buy more of a hub's stock,
and the price curve makes them pay for every unit of the move (ADR-0013). The harness (`P7-06`) reports per week the budgets, what
the contracts issued, what the spread and the commission took back, the money supply in total and
per player, and the units destroyed. It asserts the identities of the ledger and the weekly bound,
and no balance.

**10. Locks.** The row of the contract week is the lock of the week's contracts, as the hub row is
the lock of a hub's stock. `withCyclerLock(tx, contractWeekId)` takes it with
`SELECT ... FOR NO KEY UPDATE` on `contract_weeks`, and it covers the week's contract rows and their
contribution rows. In the lock order of ADR-0003 it stands where the hub row stands: a transaction
that holds a station lock locks one hub row or one contract week row, never both. That is why a trip
does not mix trade lines and delivery lines (point 6). The commit of a delivery trip is the sequence
of the hub design (point 8) with the cycler in the hub's place: station lock and settle, the checks
against the station and the meeting time, the cycler lock, the checks of point 6, then the writes. A
trip with deliveries for both issuers posts from two contract accounts in one ledger transaction and
takes the two account rows in ascending id (`P6-02`). A contribution row is written only by its own
player's commit. The hub lock no longer covers any contract row, so a delivery and a trade at a hub
never wait for each other. All deliveries of a week wait for one another on the week's row, each for
one short transaction. The creation of a week (point 5) locks the row of the predecessor week and
then inserts the row of the new one. It is the one transaction that touches two contract week rows,
it takes them in the order of their `opens_at`, and it holds no station lock and no hub lock. The
path on the week's row never changes, so reading it needs no lock.

The connection rows of point 4 are outside the lock order. The authentication step writes
`last_seen_at` and the connection-day row in a statement of its own, before the request's
transaction starts and while no lock is held, and only for the player who makes the request. The
count for a new contract reads the connection-day rows without a lock. The read routes take no lock,
with the one exception of point 5: the first read of a week that has no row yet creates it. ADR-0003
is amended to name the contract week row beside the hub row, the creation that locks two of them,
the world-scoped event that opens a week, and the connection rows.

**11. Late game (D30).** The owner decided on 2026-12-14 that planetary contracts are late game and
that a new player should focus on upgrading the station. Three things follow. First, contracts ask
only for advanced materials, which need the whole production chain and which a young station needs
for its own upgrades. Second, recommended default: a station may deliver only when its Trade Dock is
at least at `min_trade_dock_level` (first value 3). The commit already reads the Trade Dock level
for the freighters and the commission, so the gate is one more check against the station and needs
no new state. A gate on the mere presence of a Trade Dock would be simpler still, but the Trade Dock
is built in the first session (D22), so it would not keep contracts out of the early game. Third,
the web client does not show contracts to a station below the gate: no navigation entry and no
contract list in the cycler's panel. The cycler itself is drawn on the map for everyone. The read
routes stay public, and the page opened by its address shows the contracts read-only with the level
that opens them. Contracts are not part of the guided
first session (`P8-01`), whose objectives lead to station upgrades, and no MVP criterion expects a
delivery from a new player. A station below the gate is counted as active like any other, which the
owner confirmed (D32, point 4).

**12. Fairness and abuse.**

- _A few players fill the contract._ Accepted. The owner decided against a limit per player (D28):
  contributions are unlimited up to the demand, and the leaderboard shows who delivered. What
  limits the effect is the size of the demand. It is sized so that all active players together need
  most of the week, so one station cannot fill it in its first hours, and when the strongest
  stations do fill it early the next one is larger (point 4). A small station can still find a
  contract full near the end of a week. Nothing it owns is lost by that: the goods stay in the
  station and the next week opens a new contract.
- _Several accounts._ There is no share per account to multiply, so extra accounts give no extra
  room on a contract. An extra registered account that connects once a day raises the budget
  by `base_budget_credits` per contract. A connection is cheaper than the command the earlier
  definition asked for: one request is enough. That enlarges the demand at once. It also raises the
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
  contract, in two trips: one to the hub, which brings the goods to the station, and one to the
  cycler. The purchase raises that hub's price with every unit, it is bounded by the demand, and it
  removes goods from the hub's stock, which nothing else does. It is ordinary play.
- _Where the station lies._ A station near the week's path has shorter delivery trips than one far
  from it. It gains freighter time and nothing else: the reward per unit is the same, and the demand
  is open to everyone from the first instant of the week. The path changes every week and favours no
  side of the map. It does favour the centre on average, and a station cannot move (section 4,
  question 7). The harness reports the trip time by station position.
- _Knowing the path._ The path of the current week is public from the moment the week exists. The
  path of a later week follows from the seed and the week, and the seed is in the config. A player
  who works it out gains nothing: stations do not move, the reward does not depend on the path, and
  the demand does not either. Nothing a player does changes a path.
- _The last minutes._ A station far from the exit point is refused a little earlier than one near it
  (point 6). The page shows each station its own last instant, so nobody learns it from a refusal.
- _Pressure._ A weekly deadline and a ranking add some pressure to a cozy game. Nothing is lost by
  not taking part, the reward per unit is the same for everyone, a rank gives nothing in the MVP,
  and a new player is not shown contracts at all (point 11).

### P6-01 ADRs: currency, ledger, hub markets, delivery contracts

- **Scope:** ADR-0008 currency and ledger (D8): account kinds, which accounts may be negative, the
  entry kinds, the tag of each kind (faucet, sink or transfer) and the rounding rule. It records the
  owner's decision that credits are for trading and that no building costs credits, states that the
  delivery contracts are the renewable source of credits (D23), that the spread and the commission
  are the only sinks, and that the money supply is measured from the tagged entries and has no
  target. (The records were amended on 2026-12-15, when the owner made a floor under the
  commission, goods that only hubs sell and a target ratio config values, section 4.) ADR-0009 hub markets (D9, D10, D11, D13, D19, D20, D21, D22): the whole of "Hub market
  design" above, with the formulas, the stock limits and the price range they give, the argument
  that a round trip cannot gain, the bound on what a hub can pay out, hauling between hubs as two
  ordinary trades, the number types, the rule for changed parameters, the commit sequence and the
  trip timeline. It records the owner's answers of 2026-12-14 and the open question on proceeds
  (section 4). ADR-0009 confirms the place of the hub row and of system account rows in the lock
  order of ADR-0003. ADR-0011 delivery contracts and the Aldrin Cycler (D23 to D32): the whole of
  "Delivery contracts design" above. It quotes the owner's three decisions of 2026-12-14, says which
  parts the owner decided and which are defaults of the roadmap, and records the open questions of
  section 4. It defines the week and the contract week; the cycler with the rule that draws its
  path, its position as a function of time and the meeting formula with its derivation and its
  rounding; the daily active players, with the connection, `last_seen_at`, the connection-day rows
  and the reason one timestamp is not enough; the budget; the controller with its formulas, its
  rounding, its seed, the owner's price range and the argument that it settles; the creation without
  a tick; the delivery trip and its timeline; the end of a week; the ranking rule; the Trade Dock
  gate and the weekly bound on the credits issued. It states that there is no limit per player and
  what follows from that, and it confirms the place of the contract week row in the lock order of
  ADR-0003. This item also owns the GDD changes of the market redesign and of the contracts. The GDD
  already describes most of the design: its sections 7.1 to 7.4 were written on 2026-12-14, and
  `P0-06c` marked with a note each statement that a decision changes or that follows a default the
  owner has not confirmed. This item checks sections 7.1 to 7.4 against the accepted ADRs, corrects
  what differs, and removes each note once its statement is rewritten or its question is answered.
  Section 7.2 must say what a hub is, that each hub has its own prices, that a price falls when
  players sell and rises when they buy, that a hub stops buying when its stock is full and stops
  selling when it is empty, that trading takes a freighter trip and that the price is fixed when
  the freighter leaves. Section 7.4 must say that Mars and the Moon ask every week for advanced
  materials, that all players fill one large shared demand, that the goods are flown to the Aldrin
  Cycler and used up, that the reward per unit is fixed for the week, lies between half and twice
  the base value and is paid when the freighter meets the cycler, that unfilled demand lapses, that
  the next contract is smaller and better paid after a partial one and larger and paid less after
  one that was filled early, and that contracts open late, at a Trade Dock level. It must also
  describe the Aldrin Cycler: one vessel per week that crosses the map in a straight line from one
  side to the opposite side, on a new random path every week, so that the stations near the path
  have the short trips that week. Section 7.1 says that credits are for trading and that buildings
  cost resources, never credits, and section 7.3 is brought in line with D8 once the owner has
  answered the questions its notes carry. Section 3 ("Setting & Fiction") names the cycler as the
  link between the belt and Mars and the Moon. Section 7.5 ("Selling vs Keeping") gains delivering
  as a third use of a finished good. Section 6.2 already names the Trade Dock and what its level
  gives. Section 2.4 ("Shared markets", "NPCs fill the market") and section 8.2 ("shared markets")
  are reworded for hub prices and shared contracts as the ways players affect each other, and
  section 8.2 gains the contract leaderboard. Step 5 of section 4 says "sell at a trading hub or
  deliver to the Aldrin Cycler".
- **Files:** `docs/adr/0008-*.md`, `docs/adr/0009-hub-markets.md`,
  `docs/adr/0011-delivery-contracts.md`, `docs/adr/README.md`, GDD sections 2.4, 3, 4, 6.2, 7 and
  8.2.
- **Acceptance:** Accepted ADRs. ADR-0009 walks through one trip that sells one commodity and buys
  another, naming each lock, each row written and each ledger entry, with numbers, and through two
  players committing at the same hub at the same instant. ADR-0011 walks through one delivery trip
  with numbers (the path of the week, the cycler's position at commit, the meeting time from the
  formula, the meeting point and the return leg), naming each lock, row and ledger entry; through a
  trip that is refused in the last minutes of a week because it cannot reach the cycler; through two
  players committing for the last units of a contract; and through four weeks of one template with
  numbers: a partial week, a week filled early, a week on target and a week in which the number of
  active players changes. It works one week of connections through to the count of active player
  days. ADR-0008 lists every entry kind with its tag. The GDD describes the market, the contracts
  and the cycler a player will see and no longer mentions an open market between players.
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
  `services/world-bootstrap.service.ts`, new `routes/wallet.routes.ts`, contracts,
  `gameconfig/new-station.json`.
- **Acceptance:** Property test: any sequence of posts keeps the global sum at zero, every stored
  balance equal to the sum of its entries, no wallet or transit balance below zero, and the money
  supply equal to the faucet entries minus the sink entries. Test: every entry kind has exactly
  one tag, and a kind without one does not compile. A database
  constraint or trigger rejects an unbalanced transaction. Concurrency test: two transactions that
  post to the same system accounts do not deadlock. Players created before this item have no
  wallet (section 3.8). The money supply and the faucet and sink totals per entry kind are gauges
  of the API's metrics (`P8-05`), read with the query above by a collector like the event
  backlog's, with a test. `docs/database.md`, `docs/route.md` and `docs/architecture.md`
  (section 4.14) updated.
- **As built:** the domain module `packages/domain/src/ledger` holds the account kinds, the entry
  kinds and `LEDGER_ENTRY_KIND_RULES`, a mapped type over the kinds whose rule ties each tag to its
  direction (a faucet from a system account to a player, a sink back, a transfer within one
  player), so a kind without a tag or with a tag against its direction does not compile.
  `ledgerPostings` turns movements into postings and refuses, with the new domain code
  `invalid_ledger_transaction` (mapped to `500`), a direction its kind does not allow or the
  accounts of two players in one transaction. Migration `0011_wallet_ledger` creates `accounts`
  and `ledger_entries` with a deferred constraint trigger that refuses an unbalanced transaction at
  commit and a trigger that makes the entries append-only. `DrizzleLedger` implements the ports
  `Ledger` and `LedgerQueries` (`application/ports/ledger.ts`); it locks the accounts of a
  transaction with `lockLedgerAccountRows`, one row at a time in ascending id. The world bootstrap
  step lives in `services/world-bootstrap.service.ts` (the script `scripts/worldBootstrap.ts` only
  calls it). `starting_credits` (10 000 by default, a placeholder for the balancing pass) is a new
  field of `gameconfig/new-station.json`, and the station, its inventory, the accounts and the
  grant are created in one transaction, whose first row lock is the new station's and whose last
  is the treasury's (step 6 of the lock order of ADR-0003). `GET /v1/wallet` settles the station
  with `settleStationOfPlayer` (trigger `read`) and reads the balances under the station lock;
  `GET /v1/wallet/entries` settles nothing, like the journal route. One point differs from the
  text above: `accounts.player_id` is `ON DELETE SET NULL`. Logout deletes a guest without
  credentials, and their accounts and entries stay so that the ledger still sums to zero (`P8-06`,
  which cleans up abandoned guests, inherits this). That deletion now takes the station lock before
  it deletes the player's row, so it cannot deadlock with a settle that writes a journal entry of
  the player (`services/station-lock.test.ts`). The money supply metrics are
  `beltwork_money_supply_credits` and `beltwork_ledger_entry_kind_credits` (labels `kind` and
  `tag`), read by `addLedgerCollector` from `moneySupplyReport` over all entries up to the clock's
  time. The property test runs on the real database (`infra/ledger.property.test.ts`), so the API
  has `fast-check` as a development dependency.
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
  position (`x` and `y`, whole world units) and commodities, each commodity with `resource_id`,
  `target_stock`, `max_stock`, `base_price`, `elasticity` and `spread` (the last two may come from
  the file-level `defaults`, and `resolveHubCommodityPricing` applies them). At least two hubs
  with different commodity lists and prices (for example, a Mars depot that pays well for
  advanced components and a Moon relay that sells water). Base prices are set around the rescaled
  `base_value_credits` of `P6-10a`. The schema and the typed loader in `packages/game-config`.
- **Files:** `gameconfig/hubs.json`, `packages/game-config`, `gameconfig/README.md`.
- **Acceptance:** Schema and cross-reference tests: positions inside the world bounds, resource
  ids exist, no commodity twice in one hub, `target_stock`, `max_stock` and `base_price` positive
  integers with `target_stock < max_stock`, `elasticity > 0`, `0 <= spread < 2`. The domain
  (`P6-11`) prices any `max_stock` of at least 1, so this file's schema is the only place that
  requires `target_stock < max_stock`. For every commodity, the cost of buying its whole
  `max_stock`, `(1 + spread / 2) * value(0, max_stock)`, is below `1e10` credits: prices are
  evaluated in double precision, and up to that size the error bound of `P6-11` stays near a
  thousandth of a credit. The bound is evaluated with `expm1`, as the domain evaluates `value`, so
  that it also holds for a very small `elasticity`, and a test in `apps/api`, which may import
  both packages, checks that it agrees with the domain's `purchaseValue` and that the domain never
  throws `invalid_hub_parameters` for a commodity the schema accepts. No test compares prices
  between hubs: hauling is ordinary play. The README documents the file and no longer says there
  is no market.
- **Depends on:** P6-10a. **Lane:** C.

### P6-10c Hub distance in placement

- **Scope:** Add `spawn_constraints.min_hub_distance` to `map.json` and apply it in the placement
  rules for stations and asteroids (the placement functions that `P1-02` moved to
  `packages/domain`), so that nothing is placed on top of a hub and no station starts next to one.
  `stationSpawnRules` and `asteroidSpawnRules` in `packages/domain/src/map/spawn-rules.ts` say
  which distances each keeps. The hub distance is a required rule of `findPointWithFallback`: a
  station that cannot meet every distance falls back to a position that still keeps it, and the
  domain throws `no_valid_position` if even that fails. A cross-file check of the config,
  `hub-distance-leaves-room`, requires that the disks of radius `min_hub_distance` around the hubs
  hold at most half of the whole-number positions of the world (an upper bound, added up over the
  hubs), so placement always has room. The
  config does not require a minimum distance between two hubs: close hubs leave more room for
  placement, not less, and the spacing of the hubs is a balancing value (`P7-12`).
- **Files:** `gameconfig/map.json`, `packages/game-config` (schema and reference rule),
  `packages/domain` (placement and spawn rules), the asteroid generation of `apps/api`
  (`map/asteroid-spawn.ts`, used by `npm run asteroids:generate` and the world bootstrap), station
  creation, `gameconfig/README.md`, `docs/architecture.md`.
- **Acceptance:** Property test: every station and asteroid position that the spawn rules produce
  is at least `min_hub_distance` from every hub, the fallback of a station included. A test with
  the real config checks the same for a full asteroid belt. Config test: the hubs of `hubs.json`
  leave room for placement under `min_hub_distance`. Existing development worlds keep their
  positions until `npm run db:reset` regenerates them (section 3.8); no migration is needed.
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
- **As built:** three modules: `hub/parameters.ts` (`HubCommodityParameters` and the input
  checks), `hub/pricing.ts` and `hub/trip.ts`. Beside the functions named above, the package
  exports `bidPrice` and `askPrice` (the estimates that `P6-12` shows), `curveValue` (`value` of the
  design), `saleValue` and `purchaseValue` (the real-valued totals before rounding, for tests and
  the harness), `valueErrorBound` (the evaluation error bound, a function of the parameters, the
  higher stock and the value: about `1e-13` of the total for the example parameters) and
  `saleCommission`. A trade side is `sale` or `purchase`, seen from the player. The commission is
  computed per sale line, `ceil(proceeds * commissionRate)` with `commissionRate` in `[0, 1)`, and
  a product within its rounding error of a whole number counts as that number, so a rate applies
  as the decimal it was written as (100 credits at 0.07 pay 7, not 8). `quoteTrip` prices each line
  on the stock before the trip and checks in the order `commodity_not_traded`, `hub_stock_limit`,
  `price_moved`; each refusal lists every line that fails its check, and `price_moved` carries the
  fresh quote. A line without `limitTotalCredits` is an estimate and is never refused for its
  price. A refusal is a returned value. Input that the API should never pass (parameters or a
  stock out of range, a quantity that is not a whole number of at least 1, a limit that is not a
  whole number of at least zero, a commission rate outside `[0, 1)`, no line, or one commodity
  twice in a trip) throws a `DomainError` with the new codes `invalid_hub_parameters` or
  `invalid_trade_input`, both mapped to `null` (`500`) in `DOMAIN_ERROR_API_CODES`. The rounded
  average price of a larger trade can lie above that of a smaller one by less than one credit
  divided by its quantity, so the average price property is tested on the real-valued totals. The
  splitting test fails when more than one percent of its runs fall within the error bound of a
  whole number. The error bound grows with the total: it is about a thousandth of a credit at
  `1e10` credits and one credit near `1e13`, so `P6-10b` keeps every total below `1e10`. A purchase
  costs at least one credit, also where the evaluation underflows to zero (a stock hundreds of
  times the target stock). The domain accepts a `max_stock` below `target_stock`; the config schema
  of `P6-10b` is what rules it out. The commit route of `P6-05` must require `limit_total_credits`
  on every line, because the domain treats a line without one as an estimate.
- **Files:** `packages/domain/src/hub/**`, `packages/domain/src/errors.ts`, `packages/domain/src/index.ts`,
  `apps/api/src/errors/domain-error.ts` (the two new domain codes).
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
  lock and without a write. This item also adds the optional commodity key `hub_buys` to
  `hubs.json` (default true), which lets the config express goods that only hubs sell (the owner's
  answer of 2026-12-15, section 4; `P7-12` decides whether any exist): the schema and the typed
  loader accept it, it is stored with the other parameters, and in the domain a commodity whose
  `hub_buys` is false has nothing the hub can still buy in `tradableQuantities`, and `quoteTrip`
  refuses a sale line of it with `commodity_not_traded`. The route shows that the hub buys none of
  it. The first values of `hubs.json` keep every commodity bought.
- **As built:** migration `0012_hub_state`. The column of `hub_trades` that the scope calls side is
  `kind` (enum `hub_trade_kind`: `sale`, `purchase`, `retune`), its time is `occurred_at`, and the
  spot price before a `retune` is `spot_price_before`, which a trade row leaves null; a check ties
  each kind to its quantities. A `retune` row also stores the six parameters it replaced
  (`previous_target_stock` to `previous_hub_buys`, null on a trade row), so that the history gives
  the parameters of every period and the seed, which the replay of `P6-09` needs (ADR-0009, section
  4, amended 2026-12-15). A hub's account names its hub in the new column `accounts.hub_id`
  (one account of each kind per hub, so `P6-16` can add the contract accounts the same way), and
  the hub row stores only its config id: the name, the operator and the position stay in the config.
  The bootstrap step lives in `application/hub/bootstrap-hubs.ts`, called by
  `services/world-bootstrap.service.ts`, which now takes the clock to date the `retune` rows. A hub
  or a commodity removed from the config keeps its rows and its stock and is neither listed nor
  traded, and it is traded again from that stock when the config lists it again (ADR-0009, section
  4, amended 2026-12-15); prices
  always use the stored parameters, so a config change takes effect when the bootstrap stores it.
  The ports are `HubRepository` and a generic `Transactions`, and `services/hub.service.ts` builds
  their adapters, so `AppServices` is unchanged. `GET /v1/hubs` answers `distance_units: null` for
  a player without a station, and shows a commodity whose `hub_buys` is false with no bid, no lowest
  bid and `max_sale_units` zero. In the domain, `hubBuys` is an optional field of
  `HubCommodityParameters` (`hubBuysCommodity`); `quoteSale` alone refuses such a sale with
  `hub_stock_limit` and zero, and `quoteTrip` refuses it earlier with `commodity_not_traded`. Until
  `P6-05` writes trades, tests move a stock with `test/hubFixtures.ts`, which commits lines through
  `quoteTrip` under the hub lock.
- **Files:** `db/schema.ts`, migration, `infra/hub.repository.ts`,
  `apps/api/src/application/hub/**`, `scripts/worldBootstrap.ts`, new `routes/hub.routes.ts`,
  contracts, `packages/domain/src/hub/**` and `packages/game-config` (`hub_buys`),
  `gameconfig/README.md`.
- **Acceptance:** Repository tests. Running the bootstrap twice changes nothing, and a hub added
  to the config appears on the next run. Test: after a trade and simulated hours, the route shows
  the same stock and the same prices as right after the trade. Tests for changed parameters:
  after trades moved a stock, a bootstrap run with a changed `target_stock`, `max_stock`,
  `base_price`, `elasticity` or `spread` leaves the stock as it is, writes one `retune` row with
  the spot price before and after, and a second run changes nothing; with a `max_stock` below
  the stock, the route reports that the hub buys nothing and a purchase still works. Concurrency
  tests: two transactions on one hub run one after the other; on two hubs they run in parallel;
  an insert that references a locked hub does not wait. Schema and domain tests for `hub_buys`:
  absent means true; with false, the hub can still buy nothing, a sale line is refused with
  `commodity_not_traded`, and a purchase is priced as usual. `docs/database.md` and `docs/route.md`
  updated. `docs/architecture.md` gains a hub section.
- **Depends on:** P6-10b, P6-11, P6-02. **Lane:** D.

### P6-07 Trade Dock

- **Scope:** Close D22. Add `trade_dock` to `buildings.json`: cost, duration, power and heat like
  any building, `operational_rules.freighter` (`cargo_units`, `move_speed_units_per_min`) and the
  level stats `max_active_freighters` and `commission_rate`. Add the floor under the commission to
  `hubs.json`: the top-level `min_commission_rate`, in `[0, 1)`, working value 0 (no floor), which
  `P7-12` sets (the owner's answer of 2026-12-15, section 4). Domain functions return the
  freighter stats for a level and the commission rate of a sale, the larger of the level's
  `commission_rate` and `min_commission_rate`. Update the first-hour scenario of `P2-07`
  so that a new player can afford level 1 in the first session.
- **As built:** `trade_dock` requires storage level 1, costs 70 metals, 10 conductors and 30
  carbon materials and 150 seconds at level 1, draws 3 kW idle and has a freighter of 500 cargo
  units at 300 units per minute. Its working stats are one freighter, plus one every two levels,
  and a commission of 0.06 at level 1 that falls by 0.004 a level, to 0.024 at level 10.
  `hubs.json` also names the two stats (`freighter_slot_stat`, `commission_rate_stat`), the way
  `asteroids.json` names `rig_slot_stat`, so no building id is written in code. Three reference
  rules check the config at boot: `trade-dock-defined` (exactly one building has a freighter),
  `trade-dock-scales-its-stats` (the dock, and no other building, scales both stats; at least one
  freighter at level 1; a rate in `[0, 1)` at every level that never rises) and
  `building-costs-hold-no-credits` (D8, with the id `CREDITS_ID`). The domain functions are in
  `hub/trade-dock.ts`: `tradeDockRulesFromCatalog`, `stationTradeDockLevel`,
  `maxActiveFreighters`, `saleCommissionRate` and `tradeDockLevelStats`. The scenario takes a list
  of targets and builds the Trade Dock after the refinery, within 25 minutes; it also shows that a
  dock three times as expensive misses that budget. The dock's idle draw raises the bound of the
  launch power check to 64 045 W (ADR-0007, section 10). `TradeDockPanel` was a stub until `P7-05`.
  The icon entry (`bld_trade_dock` and its visual description) is in `buildings.json`, but its
  image is not generated: until `npm run assets:generate` runs with an image provider, the station
  canvas draws a plain tile for the dock and the build list shows the fallback building icon.
- **Files:** `gameconfig/buildings.json`, `gameconfig/hubs.json`, `packages/game-config`,
  `packages/domain/src/hub/**`, a `TradeDockPanel` stub, building icon entry, scenario test.
- **Acceptance:** Schema tests, among them `min_commission_rate` outside `[0, 1)` refused. Table
  tests for freighter count and commission by level (the commission never rises with the level and
  is never below `min_commission_rate`). Config test: no cost of any building or building level
  contains credits (D8, decided by the owner). The scenario passes. GDD section 6.2 and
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
- **As built:** migration `0018_trade_trips` (renumbered from `0017` when `P5-09` took that number). `trade_trips.phase` is the enum `trade_trip_phase`
  (`outbound`, `returning`, `completed`), a check keeps the two legs of one duration, and
  `trade_trip_lines` has the enum `trade_side` and the key `(trip_id, resource_id)`. The domain
  type is `TradeTrip` in `hub/trip.ts`, with `tradeTripTransitCredits` (what a trip leaves in
  transit), `tradeTripCargoHome` and `tradeTripNextChangeAt`. `StationState` gains `tradeTrips`
  (the trips that were not completed when it was loaded), `walletCredits` and `transitCredits`,
  and `assertStationState` checks that the transit balance covers the `outbound` trips. The term is
  `tradeTripTerm` (`station/terms/trade-trip.ts`), in step `arrivals` after the mining phase end
  term of `P5-09` and before the start pass, so a job waiting for bought goods starts at the
  return; water a trip brings home moves the dry and fits instants of the water burn of `P4-03`. An arrival writes its journal entry (`info`)
  also when the trip released nothing, and a return writes an `important` one, like the return of a
  mining rig. A completed trip stays in the state until it is saved, and is not
  loaded again. `DrizzleStationRepository` takes the `Ledger` port in its constructor
  (`createStationPorts` builds both), reads the balances through it (zero for a player without
  accounts), and posts one `transit_release` transaction per arrived trip. Its save refused a trip
  that it did not load, so `P6-05` extended it to insert the trip rows of a commit and post the
  commit's own transaction. The event types `station.trade.trip.arrived.v1`
  and `station.trade.trip.returned.v1` joined `JOURNAL_EVENT_TYPES` in the contracts and the
  journal page's filters, since the journal registry of `P3-07` did not exist yet; `P3-07` moved
  them into it with the other types. Tests insert trips with
  `test/tradeTripFixtures.ts`, which also posts the commit's ledger transaction;
  `services/trade-trip-settle.test.ts` holds the acceptance tests with the API, and
  `station/simulate.property.test.ts` the split invariance with a trip and an upgrade, and with a
  trip that brings water home to a station that burns it.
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
  `limit_total_credits`, which the commit contract requires on every line: `quoteTrip` never
  refuses a line without one for its price) and `GET /v1/trade/trips` (own trips, active and
  recent). The quote and the commit pass `quoteTrip` the commission rate of `P6-07`, which applies
  the floor `min_commission_rate`. The commit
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
  valid. Tests for the configurable sinks of the owner's answer of 2026-12-15: a sale at a Trade
  Dock level whose `commission_rate` is below `min_commission_rate` pays the floor, and a sale of a
  commodity whose `hub_buys` is false returns `commodity_not_traded` and changes no row. Test: a
  player who stays offline has the proceeds and the goods at the fixed times.
  Committed trips and their traded units are counted in the metrics of `P8-05` (trade
  throughput), with a test. `docs/route.md` and `docs/architecture.md` (section 4.14) updated.
- **As built:** the station side of the commit is the domain command `commitTradeTrip`
  (`station/commands/trade-trip.ts`), so the trip is part of the station aggregate when the settle
  saves it and the wake row moves to its arrival. It checks, in this order, the Trade Dock, a free
  freighter, the cargo of each leg (the units sold out, the units bought home), the goods sold,
  and the storage for the goods bought (the inventory left after the sale plus the goods every
  trip still away brings home), then, after the price, the funds. The station repository's save
  inserts a trip that the state adds, when it is `outbound` and launched at the settle instant,
  and posts its commit transaction (`tradeTripCommitMovements`, moved from the test fixtures to
  `infra/trade-trip-rows.ts`) after the releases; the hub stock, the `hub_trades` rows and the
  journal entry are written after the save, still under the hub lock. Beyond the listed errors,
  the routes answer `404 hub_not_found` for a hub the config does not list, the commit also for
  a listed hub that the bootstrap has not created (the quote, which reads no hub row, finds no
  commodity there and answers `409 commodity_not_traded`), and the commit
  `404 wallet_not_found` for a player created before the ledger. The
  quote also answers `409 trade_dock_required`, since the commission rate depends on the dock.
  `hub_stock_limit` and `price_moved` carry `details` with the path of each line
  (`DETAILED_ERROR_CODES`, `apiErrorWithDetailsSchema`): the largest quantity of each refused
  line, and the fresh price of every line with `moved` on those worse than their limit. A commit
  writes the journal event `station.trade.trip.committed.v1` (`Trade launch`). `GET
/v1/trade/trips` settles the station and lists the active trips and the 20 most recent
  completed ones, newest launch first, with the index of migration `0020_trade_trips_station_launched`.
  The metrics are `beltwork_trade_trips_committed_total` (by hub) and `beltwork_trade_units_total`
  (by hub and side), counted once a commit has committed, never for a replayed key.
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
- **As built:** the time range is a preset, the query parameter `range` (`24h` by default, `7d`
  or `30d`, `HUB_PRICE_HISTORY_RANGES` in the contracts), which ends at the time of the request and
  has a bucket width of one hour, six hours or one day. The boundaries are the two ends of the
  range and the multiples of the bucket width since the Unix epoch between them, so they stay on
  the full hours from one poll to the next. A point has `at`, `spot_price_credits` and `source`
  (`sale`, `purchase`, `retune` or `boundary`); the rows at an instant come before its boundary.
  Before the first row of a commodity, the price is its seed price, the base price at target
  stock: the `previous_base_price` of its first `retune`, or its stored `base_price`. The reads are
  the port `HubPriceHistory` (`application/ports/hub-price-history.ts`), which
  `DrizzleHubRepository` implements beside `HubRepository`, and the read model is
  `application/hub/price-history.ts`. The route answers `404 hub_not_found` and, as the quote does,
  `409 commodity_not_traded`. `GET /v1/hubs` gains, per commodity, `spot_price_24h_ago_credits`,
  `spot_price_change_24h_credits` and `traded_units_24h`, over the 24 hours before the request
  (a trade at exactly the start of the window sets the opening price and is not counted). The
  index of `P6-12` on `(hub_id, resource_id, occurred_at, id)` serves the rows of a range and the
  last row at or before an instant; finding the first `retune` needed a partial index on the `retune`
  rows, added by migration `0021_hub_trades_retune`. `infra/hub.repository.history.test.ts` checks
  both with `EXPLAIN`. The history is read in time order, so `appendTrades` now keeps the times of
  a commodity's rows from going back: a commit that read the clock first and took the hub lock
  second stores the time of the commodity's last row, and the last point is the current spot price.
- **Depends on:** P6-05. **Lane:** E.

### P6-14 Contract config

- **Scope:** `gameconfig/contracts.json` as in point 3 of "Delivery contracts design": the
  file-level values of the controller (`min_price_permille` 500 and `max_price_permille` 2000, the
  owner's range; `target_fill_permille`, `max_step_permille`, `min_daily_active_players`), the gate
  (`min_trade_dock_level`), the block `cycler` (`seed`, `edge_margin_permille`), and per issuing hub
  its `hub_id` and its templates (`resource_id`, `base_budget_credits`, `seed_price_credits`). First
  values: the Mars hub asks for `station_parts` and the Moon hub for `rig_kits`, one template each,
  with the controller values of point 3, a seed equal to the reference value, an edge margin of 100,
  and a `base_budget_credits` chosen so that the seed demand per daily active player is about what
  one station with a mid-level assembler makes in a week. The schema and the typed loader in
  `packages/game-config`, with a function that returns the price range of a template in credits and
  one that returns the shortest and the longest path of a cycler on the configured map, and so its
  lowest and highest speed. The cycler has no speed and no path length in the config. The map stays
  in `map.json`. The schema also accepts the optional `sink_faucet_target` (`min_permille` and
  `max_permille`, whole numbers with `min_permille <= max_permille`), the configurable target ratio
  of sinks to faucets of the owner's answer of 2026-12-15 (section 4); the first values leave it
  out, and `P7-12` decides whether to set it. This item closes D27, D29, D30 and D31 as far as they
  are config.
- **As built:** the schema is `packages/game-config/src/schemas/contracts.ts`, and the file is
  registered as `contracts` in the config registry, so the catalog types it and
  `npm run config:validate` counts its templates. The issuing hubs are the list `issuers`, each
  with `hub_id` and `templates`. Mars is the Ares Freight Depot (`ares_depot`), which requests
  `station_parts`, and the Moon is the Tranquility Relay (`tranquility_relay`), which requests
  `rig_kits`. `cycler.seed` is `aldrin-cycler-1`. A mid-level assembler is read as level 5 of 10
  (a speed of 1.4641) at an efficiency factor of 1 with its inputs always at hand, which makes
  9,838 `station_parts` or 11,806 `rig_kits` in a week, so `base_budget_credits` is 29,500,000 and
  28,300,000 credits: 57,800,000 per daily active player and week in all. That is a ceiling of what
  such a station makes, and `P7-12` revisits it. The functions are `templatePriceRange`,
  `cyclerPathExtremes` (shortest and longest path, lowest and highest speed),
  `minUnitsInTargetBand` and `weeklyBudgetPerDailyActivePlayer`, with the constant
  `CONTRACT_WEEK_MS`. The checks that need one file are in the schema; those that need another
  file are six reference rules: `contract-issuers-exist`, `contract-resources-exist`,
  `contract-seed-prices-in-range` (which also reports a price range that holds no whole number of
  credits, since the domain's `contractPriceRange` throws on one), `contract-budgets-fill-target-band`,
  `contract-gate-is-trade-dock-level` and `freighter-outruns-cycler`. The config package may not
  import the domain, so `apps/api/src/game-config-contracts.test.ts` checks that its price range,
  its path extremes and its week agree with the domain, and that the real freighter meets the
  fastest cycler from a corner. No code reads the file yet; `P6-16` does.
- **Files:** `gameconfig/contracts.json`, `packages/game-config`, `gameconfig/README.md`,
  `apps/api/src/game-config-contracts.test.ts`.
- **Acceptance:** Schema and cross-reference tests: every `hub_id` exists in `hubs.json` and appears
  once; every `resource_id` exists and carries the tag `advanced_component`; a hub lists a resource
  at most once; all numbers are whole and, but for the margin, positive;
  `min_price_permille <= max_price_permille`; `500 <= target_fill_permille <= 900`: the lower
  bound is the owner's "most of the week" (D27), and the upper keeps the target band at least a
  tenth of the week wide, so that a whole reward lies on target (`P6-15` found that the reward
  swings around a band that is much narrower); `max_step_permille > 1000`; every
  `seed_price_credits` lies in the price range of its template; every
  `base_budget_credits * min_daily_active_players` is at least
  `ceil(1000 / (1000 - target_fill_permille))` times the highest price of its template (7 times
  with the first values), so that the smallest contract asks for enough units for a whole demand
  to lie in the target band (`P6-15` found that the reward swings when a contract asks for fewer);
  `min_trade_dock_level` is a level the Trade Dock has; `0 <= cycler.edge_margin_permille < 500`;
  `cycler.seed` is not empty; `sink_faucet_target` may be absent, and when present its
  `min_permille` is at most its `max_permille`. A test checks the freighter against the cycler: the
  freighter speed of the Trade Dock (one value for every level, `operational_rules.freighter`) is
  greater than the highest speed a cycler can have on the configured map, so that a meeting always
  exists (point 6). A test computes the budget of one week per daily active
  player from the config (the sum of `base_budget_credits`) and the README states it. The README
  documents the file, the controller and the cycler.
- **Depends on:** P6-10b, P6-07. **Lane:** C.

### P6-15 Contract and cycler rules in the domain

- **Scope:** Pure functions for "Delivery contracts design": `weekOf(instant)` (point 2);
  `cyclerPath(seed, week, bounds, edgeMargin)`, which draws the entry and the exit point with the
  seeded random source, `cyclerPosition(path, week, instant)` and
  `meetCycler(path, week, station, freighterSpeed, at)`, which returns `arrive_at`, the meeting
  point and `return_at`, or the refusal `cycler_out_of_reach` (points 2 and 6),
  `lastDeliveryInstant(path, week, station, freighterSpeed)`, the latest commit time at which that
  station's delivery is still accepted, and `closestApproach(path, week, station)`, the instant at
  which the cycler is nearest to a station;
  `contractBudget(baseBudget, activePlayerDays, minDailyActivePlayers)`,
  `nextReward(previous, priceRange, controller)` and `contractDemand(budget, reward)` (point 4),
  where `previous` is the reward, the demand, the progress and the fill time of the predecessor, or
  nothing for the seed; `quoteDeliveryTrip(week, contracts, lines, station, freighter, at)`, which
  returns the rewards, the new progress and the trip times or a typed refusal (`contract_closed`,
  `cycler_out_of_reach`, or `contract_demand_limit` with the largest quantity that fits);
  `deliveryAllowed(tradeDockLevel, minLevel)` (point 11); and `rankContributions` (point 8).
  Credits, units and times are whole numbers with the rounding of points 4 and 6. Positions and
  distances are double-precision numbers, as in the travel maths of `P1-02`. `quoteTrip` of `P6-11`
  refuses delivery lines: a trip has trade lines or delivery lines (`trip_mixed_destination`). The
  count of active player days, the seed and the config values are arguments, so the item needs
  neither the database nor the config file. The API, the web estimate, the map and the harness of
  `P7-06` all call these functions.
- **As built:** five modules in `contract/`: `week.ts` (`WEEK_MS`, `weekOf`), `cycler.ts`,
  `controller.ts`, `delivery.ts` (`quoteDeliveryTrip`, `deliveryAllowed`) and `leaderboard.ts`
  (`rankContributions`). Instants are whole milliseconds since the Unix epoch. `P5-04` has not
  landed, so this item adds the seeded random source to the domain (`random/seeded.ts`,
  `seededRandom01`: FNV-1a of the seed, then Mulberry32), and `cyclerPath` seeds it with
  `"<cycler.seed>:<opens_at>"`; `cyclerPathFromRandom` draws a path from any source, which the
  tests use for the draws of ADR-0011. The meeting uses `portableDistanceUnits`
  (`geometry/point.ts`), a plain square root, and evaluates the root as
  `d / (sqrt(b^2 + a * d) - b)` when `b < 0`, an equal form without cancellation. `cyclerPosition`
  accepts `[opens_at, closes_at]` and keeps each coordinate between those of the entry and the exit
  point. `lastDeliveryInstant` also steps forward while the next millisecond is accepted, and is
  `null` when no commit of the week reaches the cycler. `closestApproach` returns the instant.
  Beside the functions named above, the package exports `cyclerVelocity`, `contractPriceRange`
  (`p_min` and `p_max` from the reference value), `activePlayerDays`, `targetFillMs` and
  `sizeContract`, which runs the budget, the reward and the demand for a new contract in one call.
  The trip lines moved to `trip/lines.ts`: `TradeLine`, `DeliveryLine` (side `deliver`, a contract
  id and a quantity) and their union `TripLine`. `quoteTrip` and `quoteDeliveryTrip` both take a
  `TripLine[]` and refuse a line of the other kind with `trip_mixed_destination`, before any other
  check. `quoteDeliveryTrip` then checks `contract_closed` (a commit outside the week, or a week
  whose successor exists, which the caller passes as `hasSuccessor`), `cycler_out_of_reach`,
  `contract_not_found` and `contract_demand_limit` (every line over its demand), and returns per
  line the reward, the progress before and after and whether the line fills the contract. A
  refusal is a returned value. Input that the API should never pass throws a `DomainError` with
  the new code `invalid_contract_input`, mapped to `null` (`500`) in `DOMAIN_ERROR_API_CODES`; one
  resource twice in a delivery trip is such input. A request schema cannot see it, because a line
  names a contract and not a resource, so the use case of `P6-18` refuses it before it quotes.
  The settling property is tested for a target between 50 and 90 percent of the week and a base
  budget that buys at least 100 units at the top of the price range. The controller settles only
  when a whole reward and a whole demand lie in the target band. A band much narrower than the
  first value of 15 percent can fall between two whole rewards (98.6 percent with rewards near 60
  credits does), and so can a band of a contract of a few units between two whole demands (a
  budget of four units at the top of the range with a target of 89 percent does). The reward then
  swings around the band. `P6-14` therefore bounds `target_fill_permille` and the smallest budget.
- **Files:** `packages/domain/src/contract/**` (with `cycler.ts`), `packages/domain/src/hub/**`
  (`quoteTrip`), `packages/domain/src/trip/lines.ts`, `packages/domain/src/random/seeded.ts`,
  `packages/domain/src/geometry/point.ts`, `packages/domain/src/errors.ts`,
  `packages/domain/src/index.ts`, `apps/api/src/errors/domain-error.ts` (the new domain code).
- **Acceptance:** Example tests with fixed weeks, including the two instants around a Monday 00:00
  UTC, with the two tables of point 4, week by week, and with one path and three stations (on the
  path, beside it and in a corner) whose meeting times are worked out by hand. Property tests
  (fast-check):
  - the path: for any seed, week and map, the entry and the exit point lie on opposite sides of the
    map and outside the margins at the corners, the same inputs give the same path, and over many
    weeks each of the four directions occurs;
  - the position: `cyclerPosition` is the entry point at `opens_at`, lies inside the map for every
    instant of the week, and moves by the same vector in equal times;
  - the meeting: for any path, any station inside the map, any commit instant in the week and any
    freighter faster than the cycler, `arrive_at` is not before the commit, the stored meeting
    point is `cyclerPosition` at `arrive_at`, the freighter can cover the distance to it in the
    outbound time, and it cannot in one millisecond less (up to the precision of the numbers);
  - a later commit never gives an earlier `arrive_at`, and a station at the cycler's position has
    an outbound time of zero;
  - reach: a trip is refused exactly when `arrive_at >= closes_at`; a commit at the last instant the
    refusal reports is accepted, and one a millisecond later is refused;
  - `closestApproach` lies inside the week, and no other instant of the week has the cycler nearer;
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
  - no delivery is accepted at a time before `opens_at` or at or after `closes_at`, and none whose
    freighter would meet the cycler at or after `closes_at`;
  - a request with trade lines and delivery lines is refused, whatever the lines;
  - the ranking is a total order: more units ranks higher, equal units rank by the earlier
    `reached_at`, and the result does not depend on the input order.
- **Depends on:** P1-02, P6-11. **Lane:** B.

### P6-16 Contract weeks, connections and weekly creation

- **Scope:** Tables `contract_weeks` (`opens_at`, unique; `closes_at`; `entry_x`, `entry_y`,
  `exit_x`, `exit_y`, the path of the week's cycler), `contracts` (contract week, hub, resource,
  `reward_per_unit`, `demand_units`, `budget_credits`, `active_player_days`, `committed_units`,
  `filled_at`; unique on contract week, hub and resource; a check keeps `committed_units` between
  zero and `demand_units`), `contract_contributions` (contract, player, `units`, `reached_at`;
  unique on contract and player) and `player_connection_days` (player, UTC day; unique on both), and
  the column `players.last_seen_at`. A new account kind, the contract account, one per issuing hub
  (`P6-02`), created by the world bootstrap. `withCyclerLock(tx, contractWeekId)`, the only way to
  lock a contract week, with `FOR NO KEY UPDATE`. The connection (D32, point 4 of the design): the
  authentication step of every authenticated route sets `last_seen_at` to the injected clock's time
  when the stored value is older than the throttle or lies in an earlier UTC day, and inserts the
  connection-day row when the day is new, in one statement of its own before the request's
  transaction and for guests too. One query counts the connection-day rows of registered players
  over seven days. `ensureContractWeek(week)` as in point 5 of the design, in a transaction of its
  own: it locks the predecessor week, inserts the week's row with the path from `cyclerPath`, reads
  each template's predecessor and the count, and stores the reward, the demand and the two values
  they were computed from. The bootstrap ensures the current week and schedules
  `contracts.week.open.v1`. The handler of that event is world-scoped (`P1-04`): it is claimed
  directly, locks contract week rows and neither a station nor a hub, ensures the week of the
  clock's current time and moves its row to that week's `closes_at`. A `ContractRepository` with the
  reads for the routes of `P6-18` and `P7-11` (the current week with its path, the contracts of a
  week, one contract with a page of its leaderboard, the predecessor of a template). Rows are never
  deleted.
- **As built:** migration `0022_contract_weeks`. Beyond the scope, the tables check that `opens_at`
  is a Monday at 00:00 UTC and the week lasts seven days, and that `filled_at` is set exactly when
  `committed_units` equals `demand_units`. A contribution keeps its row when its player is
  deleted (`ON DELETE SET NULL`), so the contributions still sum to `committed_units`, and the
  leaderboard lists such rows last among equals. The connection is recorded by `resolveAuth`
  (`services/auth.service.ts`), the session lookup that every authenticated route runs through
  `requireSession`, so `http/contract-route.ts` is unchanged; the write is
  `recordPlayerConnection` (`infra/player-connections.ts`), and the throttle is the environment
  variable `LAST_SEEN_THROTTLE_SECONDS` (default 300). The count is the port `PlayerActivity`
  (`countRegisteredPlayerDays`), beside `ContractRepository`, whose leaderboard read is
  `readLeaderboard` (a page and the size of the board) beside `findContract`. In
  `application/contract/`, `ensureContractWeekInTransaction` is the creation inside a caller's
  transaction (the event handler's), `ensureContractWeek` runs it in a transaction of its own, and
  `currentContractWeek` is the read path for `P6-18` and `P7-11`: it reads the week without a lock
  and creates it only when it has no row. The creation also returns `superseded`, and creates
  nothing, when a later week already has a row, which only a caller whose clock is behind another
  process's can meet: a week is never created after its successor was sized. The bootstrap step is
  `bootstrapContractWeeks` (`services/contract.service.ts`), called by `bootstrapWorld`, so
  `scripts/worldBootstrap.ts` is unchanged. The handler of `contracts.week.open.v1`
  (`handlers/contract-week-open.handler.ts`) is the one event handler that reads the clock, since
  the week it ensures is the one of the current time and not of its `due_at`; the ESLint block
  `beltwork/api-clock-handlers` ignores that file alone. No route reads contracts yet.
- **Files:** `db/schema.ts`, migration, `db/row-locks.ts`, `infra/contract.repository.ts`,
  `infra/player-connections.ts`, `application/ports/contract-repository.ts`,
  `application/ports/player-activity.ts`, `apps/api/src/application/contract/**`,
  `services/contract.service.ts`, the new event handler and its registry,
  `services/world-bootstrap.service.ts`, `env-schema.ts`, `eslint.config.mjs` and the session lookup
  (`services/auth.service.ts`).
- **Acceptance:** Repository tests. Running the bootstrap twice changes nothing. Handler tests with
  the injected clock: at the boundary it creates the new week with its path and its contracts and
  reschedules itself; run twice, or beside a second worker, it creates one week; run three weeks
  late, it creates only the current week, from the latest contracts that exist. Tests for the path:
  the stored points are those of `cyclerPath` for the config seed and the week, they are the same
  when the week is created at the boundary, two days later or by a read route, and a change of the
  seed, the margin or the map afterwards alters no existing row. Tests for the connection: a read
  and a command both set `last_seen_at` and insert the day's row; a settle by the worker does
  neither; two requests within the throttle write once; `last_seen_at` never moves back when the
  clock of a request is behind; requests on one day leave one row; a request just before and one
  just after 00:00 UTC leave two rows, also inside the throttle; a request without a valid session
  writes nothing. Test: the count takes the seven days before `opens_at`, ignores guests, counts a
  guest's earlier days once the guest has registered, counts a station below the Trade Dock gate,
  and applies the floor. Test with a fixed set of connections: a player who connected on all seven
  days counts seven times and one who connected only on the last day once, although both have the
  same `last_seen_at`. Tests for the creation with rows inserted by the test: a first contract takes
  the seed; a partly filled predecessor gives a higher reward and a smaller demand; a predecessor
  filled early gives a lower reward and a larger demand; one filled after the target time is
  repeated; twice the active player days give twice the budget and the same reward; the result is
  the same whether the week is created at the boundary or two days later; a config change alters no
  existing row. Test: the rows of a closed week are unchanged by the creation of the next.
  Concurrency tests: two `ensureContractWeek` calls for one week create one week and one set of
  contracts, also for the first week of a world; the event handler and a delivery commit at the
  boundary run one after the other and do not deadlock; an insert that references a locked contract
  week does not wait. `docs/database.md` and `docs/architecture.md` updated.
- **Depends on:** P6-12, P6-14, P6-15, P6-02, P1-04, P1-07b, P0-10. **Lane:** D.

### P6-17 Delivery trips in the station simulation

- **Scope:** `trade_trips` gains a destination: a trip names a hub or a contract week, exactly one
  of the two (a check constraint), and a trip to the cycler stores its meeting point (`meet_x`,
  `meet_y`). Its `arrive_at` and `return_at` are the values of `meetCycler`, and its return leg
  starts at the meeting point. `trade_trip_lines` gains the side `deliver` and a `contract_id`; the line's final total
  credits is its reward and its commission is zero. The ledger gains the entry kind
  `contract_reward` with the tag faucet. `simulateStation` treats the reward like sale proceeds
  (point 6 of the design): at `arrive_at` everything the trip left in transit moves to the wallet in
  one release, with a journal entry for the reward dated at that time, and at `return_at` the
  freighter is free. The settle reads the trip rows and the player's accounts only, never a contract
  row or a contract week row, and it computes no position: the times are stored. This item delivers
  the columns, the repository functions, the settle step and the journal entry kinds (delivery
  committed, reward received). `P6-18` writes the rows.
- **As built:** migration `0023_delivery_trips` (the next free number when this item was built; a
  migration merged in parallel may renumber it). The entry kind `contract_reward` (faucet, from a
  `contract` account to transit) already existed since `P6-02`, so `packages/domain/src/ledger/**`
  is unchanged. `trade_side` gains `deliver` (`TRIP_LINE_SIDES` in `trip/lines.ts`), and
  `trade_trips_legs_chk` keeps two legs of one duration only for a trip to a hub. The check that
  ties `contract_id` to `deliver` is written with the two older values, because PostgreSQL refuses
  a literal of an enum value added in the same transaction. In the domain, `TradeTrip` is the union
  of `HubTradeTrip` (destination `hub`) and `DeliveryTrip` (destination `cycler`, with
  `contractWeekId` and `meetingPoint`), with `HubTradeTripLine` and `DeliveryTripLine`
  (`contractId`); `isDeliveryTrip` and `isDeliveryTripLine` tell them apart, and
  `tradeTripCommitCredits` gains `rewardCredits`, which stays in transit whole. The settle step is
  the existing `tradeTripTerm`: a delivery trip writes the journal entries `delivery_trip_arrived`
  (with the reward released) and `delivery_trip_returned`. The journal registry gains
  `station.contract.delivery.committed.v1` (its record is `deliveryTripCommittedJournalRecord` in
  `application/contract/delivery-journal.ts`, for `P6-18` to write),
  `station.contract.reward.received.v1` and `station.contract.delivery.returned.v1`: the empty
  return writes an entry too, as every step of a trip to a hub does. The station repository loads,
  saves and inserts both kinds through `infra/trade-trip-rows.ts`, and posts the commit of an added
  delivery trip as one `contract_reward` per line from the contract account of the contract's
  issuer, which the new `Ledger.findContractAccountIds` finds, so `P6-18` only adds the trip to the
  state. No domain command adds a delivery trip to a station yet: that is the station side of the
  commit of `P6-18`. `GET /v1/trade/trips` kept listing trips to hubs only (`listTrips` filtered
  on `hub_id`) until `P6-18`, which lists both kinds. Tests insert delivery trips with `test/deliveryTripFixtures.ts`;
  `services/delivery-trip-settle.test.ts` holds the acceptance tests with the API,
  `infra/station.repository.delivery-trips.test.ts` the repository and table checks, and
  `station/simulate.property.test.ts` the split invariance with a delivery trip, a sale trip and an
  upgrade, its other trip properties now drawing trips to both destinations.
- **Files:** `db/schema.ts`, migration, station repository, `packages/domain/src/station/**`,
  `packages/domain/src/hub/trip.ts`, `packages/domain/src/ledger/**`, journal registry.
- **Acceptance:** Tests with rows inserted by the test: the reward is in the wallet on the first
  read after `arrive_at`, with a ledger entry dated `arrive_at`; the freighter is free on the first
  read after `return_at` and not before, with a return leg computed from the stored meeting point;
  neither step can be applied twice; the result is the same with the worker stopped and running, and
  the same after the contract row and the contract week row were changed by the test (the settle
  reads neither). A trip row with both a hub and a contract week, or with neither, is refused by the
  database. Split invariance property test with a delivery trip, a sale trip and an upgrade in one
  interval. The ledger stays balanced and its faucet and sink totals match the money supply.
  `docs/database.md` updated.
- **Depends on:** P6-13, P6-16. **Lane:** D.

### P6-18 Contract use cases and routes

- **Scope:** `GET /v1/contracts` (the contract week of the current time, or a past week with
  `?week=`: its times and the path of its cycler; for the current week also the caller's last
  instant for a delivery and the instant of the cycler's closest approach to the caller's station;
  per contract the hub, the resource, the reward per unit, the demand, the progress, `filled_at`,
  the caller's contribution, whether the caller's station may deliver and the Trade Dock level that
  allows it, and the top of its leaderboard with the caller's rank; for the current week also the
  reward and the demand of the predecessor, so that a client can show how the contract changed) and
  `GET /v1/contracts/:contractId/leaderboard` (paged, with cursor). Both read without a lock and are
  open to every player. When the current week has no row, they first call `ensureContractWeek`
  (point 5); a past week is only read. `POST /v1/contracts/quotes` (an estimate for delivery lines:
  the reward per line, the largest quantity each contract can still take, `arrive_at`, the meeting
  point and `return_at` for a commit now; it locks and writes nothing). `POST /v1/trade/trips`
  accepts a trip to the cycler: the destination `cycler` and delivery lines (`contract_id`,
  `quantity`), with no trade line. The request schema refuses a contract that is named twice. Two
  lines whose contracts ask for the same resource, which is possible when both issuers have a
  template for it, are refused with `400 invalid_payload` by the use case, for a quote and for a
  commit, after it has read the contracts and before it calls `quoteDeliveryTrip`, which throws
  for such input (`P6-15`). The commit follows point 10 of the contract design with the
  checks and writes of point 6: in one transaction it computes the meeting from the week's path and
  the commit time, takes the cycler lock, lowers the inventory, raises `committed_units` and the
  contribution, writes `filled_at` when the contract becomes full, posts the reward to transit and
  writes the trip with its times and its meeting point, its lines and the journal entry. It refuses
  a delivery to a week whose successor exists (point 7). New errors: `contract_not_found`,
  `contract_closed`, `contract_demand_limit`, `contract_locked`, `cycler_out_of_reach` (with the
  caller's last instant) and `trip_mixed_destination`. Schemas in `packages/contracts`.
- **Files:** `apps/api/src/application/contract/**`, `apps/api/src/application/trade/**`, new
  `routes/contract.routes.ts`, `routes/trade.routes.ts`, `routes/hub.routes.ts`, contracts.
- **Acceptance:** Route tests for a delivery trip, for a trip with deliveries to a contract of each
  issuer (two contract accounts, one ledger transaction), for each error, and for a replayed
  idempotency key (one trip, one contribution). Tests for the cycler with the injected clock and a
  path inserted by the test: the stored `arrive_at`, meeting point and `return_at` are those of
  `meetCycler` for the commit time; the same station gets a shorter trip on the day the cycler
  passes it than on the first day; a quote and a commit at the same clock time give the same times;
  a commit whose freighter would meet the cycler after `closes_at` is refused with
  `cycler_out_of_reach` and the caller's last instant, changes no row, and a commit at that last
  instant is accepted; a request with a sale line and a delivery line is refused with
  `trip_mixed_destination`; a request with two lines for contracts of the same resource (two
  issuers with a template for one resource, inserted by the test) is refused with
  `invalid_payload` and changes no row. Tests for the shared demand: a second player sees the
  progress as soon as the first has committed, long before the freighter meets the cycler; two
  players commit for the
  last units at the same instant, one succeeds and the other gets `contract_demand_limit` with the
  quantity left, and no row of the refused trip is written; one player delivers the whole demand in
  several trips and no limit stops them; the commit that fills the contract writes `filled_at` once,
  and later refused commits do not change it. Tests for the gate: a station below
  `min_trade_dock_level` reads the contracts and is refused a delivery with `contract_locked`, and
  the same station delivers after the upgrade. Tests for the week boundary: every accepted trip has
  its `arrive_at` before `closes_at` and is paid then, also when its return leg ends in the next
  week; a commit at `closes_at` is refused with `contract_closed`; a commit with a time before
  `closes_at` that runs after the next week was created is refused; the closed contract and its
  leaderboard never change afterwards. Test: a delivery changes no hub stock and locks no hub row,
  and the delivered units are in no inventory. Test: a hub trade and a delivery committed at the
  same instant do not wait for each other. Test: a guest delivers. Test: the leaderboard order with
  equal units follows `reached_at`. Test: with the worker stopped, the first read of a new week
  creates its cycler and its contracts from the week before. `docs/route.md` updated.
- **As built:** the station side of the commit is the domain command `commitDeliveryTrip` with its
  checks `deliveryTripStationRefusal` (`station/commands/delivery-trip.ts`), which share
  `noFreeFreighterRefusal` with the trade command. The use cases are in `application/contract/`
  (`listContracts`, `readContractLeaderboard`, `quoteDelivery`, `commitDeliveryTripForPlayer`),
  the routes in `routes/contract.routes.ts`, and `services/trade.service.ts` sends a body with the
  destination `cycler` to the delivery commit; `routes/hub.routes.ts` is unchanged. The commit
  quotes once before the cycler lock, so a late trip (`cycler_out_of_reach`) is refused before
  any shared lock, and once under it on the progress read again. Migration
  `0024_delivery_line_contract_week` (the next free number when this item was built; a migration
  merged in parallel may renumber it) adds `trade_trip_lines.contract_week_id` and two composite
  foreign keys, `(trip_id, contract_week_id)` to `trade_trips` and
  `(contract_id, contract_week_id)` to `contracts`, so the database refuses a delivery line whose
  contract is not of its trip's week. Choices left open by the scope: whether the station may deliver and the
  gate's level are one `delivery_gate` object of the answer, not repeated per contract; a week
  after the current one, or a past week without a row, answers the new
  `404 contract_week_not_found`; the leaderboard cursor is an offset, so a page of an open
  contract can shift by a row; the quote checks the gate (`contract_locked`) but, like the hub
  quote, not the freighters, the cargo or the inventory. `GET /v1/trade/trips` now lists the
  delivery trips too (`freighterTripSchema`, told apart by `destination`), because each one takes a
  freighter, and the market page's trip list, which the Trade Dock panel of `P7-05` reuses, shows
  them with the Aldrin Cycler as destination; the panel counts them among the freighters away. The
  return of a delivery trip writes an `important` journal entry, like the return of a trip to a
  hub. Tests: `routes/contract.routes.test.ts` (every acceptance case above, two
  deliveries that both fit committed to one contract at the same instant, and the lock order of
  the commit: station, cycler, contract account; the two players for the last units moved to the
  suite of `P6-09`),
  `routes/contracts.test.ts` (every declared response), `station/commands/delivery-trip.test.ts`,
  and the migration and table checks in `db/migrations.test.ts` and
  `infra/station.repository.delivery-trips.test.ts`. The per-contract board is the participation
  leaderboard of ADR-0011, section 9, not the net worth leaderboard of `P7-08` (ADR-0012).
  `docs/route.md` (section 1.12, after the net worth leaderboard's section 1.11) and
  `docs/architecture.md` (section 4.18) describe it.
- **Depends on:** P6-17, P6-05. **Lane:** E.

### P6-09 Concurrency and invariant suite

- **Scope:** An integration test that fires several hundred random quotes and trip commits from
  parallel clients, across several hubs and commodities, with station reads and clock advances in
  between, against real Postgres. It then checks all invariants from section 3.2, and that each
  hub's stock equals exactly its seeded stock plus the units sold minus the units bought in its
  `hub_trades` rows, and that replaying those rows through the domain functions in commit order
  gives the stored totals. The replay takes the seed and the parameters of each period from the
  history: a `retune` row keeps the parameters it replaced, and the commodity row holds the last
  ones (`P6-12`). The random trips include delivery trips to the cycler, and the clock
  advances cross a week boundary: the suite checks that every delivery trip has its `arrive_at`
  before the `closes_at` of its week and its meeting point at the cycler's position at that time,
  that no trip has both trade lines and delivery lines, that every contract's `committed_units`
  equals the sum of its contributions and of its delivery lines and never exceeds its demand, that
  its reward and its demand are the values it was created with, that `filled_at` is set exactly when
  it is full, that nothing counted after `closes_at`, that the second week's contracts follow from
  the first week's by the controller of the design (point 4), and that the money supply equals the
  faucet entries minus the sink entries. It also holds the split-invariance property test of the
  station settle with a trade trip, a delivery, a mining operation and an upgrade in one interval.
- **Files:** `apps/api/src/routes/trade.concurrency.test.ts`, test helpers.
- **Acceptance:** The suite passes repeatedly in CI within a fixed time budget with no deadlock
  error from Postgres. A targeted test commits two trips at one hub at the same instant: both
  succeed, and the second is priced on the stock the first left. A second targeted test commits
  two deliveries for the last units of one contract at the same instant: one succeeds and the
  other is refused. A third runs the creation of the next week beside delivery commits at the
  boundary: no deadlock, and the new contracts are sized from a progress that no later commit
  changes. The seed is printed on failure so a run can be reproduced.
- **As built:** the suite is `routes/trade.concurrency.test.ts` and not a file of
  `application/trade/`: it drives the routes, the worker and the station repository, and the lint
  rule of the application layer keeps Fastify, the database and the services out of that folder.
  The random run creates the first week (`DELIVERY_TEST_WEEK`) with one contract per issuer at its
  template's seed price and a demand of 150 units, so that contracts fill, and eight guest
  traders with a Trade Dock at the delivery gate. It draws 360 operations in 30 rounds of 12 at
  one clock instant each from `seededRandom01`: quotes, trips to both hubs with one to three lines,
  deliveries that often take what a contract still needs so that clients race for the last units,
  and station, wallet and contract reads. The worker runs beside about a third of the rounds, and
  the world bootstrap retunes one commodity beside one of them. The clock starts seven hours
  before the boundary and moves 20 to 50 minutes after each round. Every operation must answer
  `200` or `409`, and no domain event may record a failure, so a deadlock fails the run either in a
  request or in a handler. The checks run after every round and once more when every freighter is
  home. They read the rows: `test/invariants.ts` holds them, each
  returning its violations as sentences, and `expectLedgerConsistent` of `trade.routes.test.ts`
  moved there. Beyond the list of the scope, they check that every contract's reward lies in its
  template's price range, that each contract account paid what its contracts' delivery lines say,
  that every week's path is the one the config draws, that each delivery trip's freighter can
  reach its meeting point by `arrive_at`, that the trip lines to each hub equal its trade rows,
  that each hub account's `hub_sale`, `commission` and `hub_purchase` entries equal the credits of
  those lines, that every transit balance is what the player's trips on their outbound leg will
  release (so the ledger moved the amounts the trades were priced at, which a balanced ledger
  alone does not show), and that the units in inventories, hub stocks, purchases on their way home and deliveries do not
  change (`trackedUnits`): a trade creates and removes no unit, and a delivery removes exactly what
  it delivered. The second week's contracts must equal `sizeContract` of the first week's final
  rows, with the connection days of two registered players. The seed is in the message of a
  failure, and `BELTWORK_INVARIANT_SEED` draws the same operations again; Postgres may still grant
  the locks in another order. The first two targeted tests moved here from
  `trade.routes.test.ts` and `contract.routes.test.ts`, where they were written with `P6-05` and
  `P6-18`; both now hold the lock their commits wait for (`holdHubLock`, `holdCyclerLock`) until
  both wait, and the first checks the two totals against `quoteSale` at the seed and at the stock
  the first sale left. The third holds the cycler lock while six deliveries, committed at the last
  instant at which every station still meets the cycler, and `ensureContractWeek` of the next week
  queue behind it; it then checks that each delivery was accepted or refused with
  `contract_closed` or `contract_demand_limit`, that a later commit is refused, and that the new
  contracts follow from the final progress. `services/contract-week-open.test.ts` keeps its test
  of the event behind one held delivery. The split-invariance test is a property test with six
  runs: a station commits a sale trip, a delivery, a mining launch and an upgrade of its docks
  through the routes at one instant, is settled by one to six reads at drawn instants and one at
  the end, and its stored state and journal must equal one run of `simulateStation` from the
  state stored at the commit; a second read at the end changes nothing. The invariants of
  section 3.2 that need factories (the conservation of recipe inputs), several trades by one
  player at one hub (the split and round-trip bounds) or the bounds of the controller's steps
  stay with the property tests of the domain, which state them for every input; the suite checks
  the rows the API wrote. The request helpers shared with the route tests are in
  `test/tradeRequests.ts`, and the loop that runs the due events in `test/dueEvents.ts`. The suite
  takes about ten seconds. The random run and the property test each have a time budget of two
  minutes; the targeted tests keep Vitest's default of five seconds, and release their held lock
  when the commits do not come to wait for it in three (`releaseOnceBlocked`). The review of the
  item broke the code on purpose to see the suite fail: without the hub lock, without the cycler
  lock, with a second hub locked out of order (a deadlock), without the ledger transaction of a
  commit, and with a wrong `hub_sale` or `commission` amount. The last two passed at first, which
  is why the checks of the hub accounts and of the transit balances were added. No bug was found.
- **Depends on:** P6-08, P6-18, P5-09. **Lane:** F.

## 13. Phase 7: Trade UI and Economy Tuning

**Goal.** Players see the hubs and the Aldrin Cycler on the map, read prices, plan and send trips
from the browser, follow the weekly contracts and their leaderboards, and the economy is measured
and guarded.

**Rationale.** After Phase 6 the market works through the API only. A market that players cannot
read is not a game: prices that differ by hub and move with every freighter need a map and a page
that make those movements visible. A shared contract needs a page that shows its progress and who
contributed. Every credit a player earns or spends in play passes through a hub or a contract, so
the harness in this phase measures prices, stocks, the money supply, and what the contracts issue
against what the spread takes back. It runs the weekly controller of the contracts for several
weeks and shows that it settles. It makes balancing a measured activity. Before the harness runs,
one balancing pass sets the first iteration of all content values and a second agent reviews it
(D33). The owner decided that
credits are for trading and are not a building cost (D8), so their only sinks are at the hubs, and
the harness also reports how fast the money supply grows.

**Lanes.** `P7-01`, `P7-02` and `P7-03` are retired (see Phase 6). `P7-12` and `P7-13` were added on
2026-12-14 for the balancing pass (D33).

| Lane | Items                    | Notes                                                                                                                                                                                                                                                |
| ---- | ------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A    | P7-04, P7-05, then P7-10 | Web. P7-04 after P6-08, P7-05 after P6-05. Parallel to each other. P7-10 after P6-18 and P7-04.                                                                                                                                                      |
| B    | P7-09, then P7-11        | Map. P7-09 after P6-12, P5-05 and P7-04: it changes the map route and links to the trip builder. P7-11 after P6-18, P7-09 and P7-10.                                                                                                                 |
| C    | P7-12, P7-13, then P7-06 | Balancing. P7-12 after P6-14, P6-10c, P6-12, P4-08 and the Phase 5 config items (P5-02, P5-03, P5-04, P5-07), P7-13 after P7-12. The harness uses only the domain code of P6-11, P6-13, P6-15, P6-17 and P6-07, and starts from the reviewed values. |
| D    | P7-07                    | After P6-05.                                                                                                                                                                                                                                         |
| E    | P7-08                    | Read model. After P6-13.                                                                                                                                                                                                                             |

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
- **As built:** pricing in the browser needed data the API did not serve, so the item also
  changes the API. `GET /v1/hubs` gains, per commodity, `base_price_credits`, `elasticity` and
  `spread` (with the two stocks and `hub_buys`, the parameters `quoteTrip` takes), per hub
  `leg_duration_ms` (one leg of a trip from the player's station), and the player's `trade_dock`
  (level, commission rate, cargo units and freighters, `null` without a built Trade Dock). The
  default tolerance is `default_price_tolerance_permille` of `hubs.json` (10, a whole number of
  thousandths), served by `GET /v1/catalog`. The web app now depends on `@beltwork/domain`, so the
  two constructor parameter properties of `packages/domain` and `packages/game-config` became
  plain fields (the web type check sets `erasableSyntaxOnly`), and `ApiRequestError` keeps the
  parsed error body, from which the page reads the `details` of `price_moved` and
  `hub_stock_limit`. `useMarketFeed` polls the hubs, the trips and the wallet every 10 seconds
  while the page is visible. A quote confirms the browser estimate before the confirmation step,
  and the limits sent are the quote's totals adjusted by the tolerance. Each confirmation has its
  own idempotency key. The page also shows the wallet balance, the freighters away and the units
  of a sold commodity the station holds. The files are `pages/MarketPage.tsx`, `pages/market/**`,
  `features/market/*`, `App.tsx` and `StationLayout.tsx`, and `docs/web_architecture.md`
  (sections 6.4, 7.6 and 9.6), `docs/route.md` and `docs/architecture.md` describe them.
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
- **As built:** `GET /v1/map` gains `hubs`, the id, name, operator and position of every hub of
  `gameconfig/hubs.json` in the order of the file (`mapHubSchema`), cut by the `bbox` like the
  stations and asteroids. The reader `readMapHubs` takes them from the game config, so the map
  still costs three queries; stocks and prices stay in `GET /v1/hubs`. The contracts package also
  exports the `HubOperator` type. On the web, the map snapshot and the map elements gain the hubs
  (`features/station/mapElements.ts` derives the elements and keeps a selection across reloads for
  every element type), the hub renderer draws a hub with the icon of its operator
  (`hubs/hub_mars.png`, `hubs/hub_moon.png`, two new entries of `game_assets.json` whose PNGs are
  not generated yet, so the map draws a disk in the operator's colour), and `HubPanel.tsx` shows
  the operator, the distance, the round trip of a freighter (two legs), the commodities with their
  bid and ask estimates and a link to `/market?hub=<id>`, or, without a built Trade Dock, a line
  that says a trip needs one and a link that only opens the hub's market. The map page reads
  `useMarketFeed` once and gives it to the panels through `MapPanelContext.market`. Freighters on
  a trip to a hub are drawn like rigs, as a violet dot on a dashed line, positioned from the trip's
  times with a clock that runs while a trip to a hub is not completed
  (`pages/map/render/freighterTrips.ts`; the rigs and the freighters share `drawCraftOnRoute`). A
  delivery trip to the Aldrin Cycler is left to `P7-11`. `docs/route.md`, `docs/architecture.md`,
  `docs/web_architecture.md` and `gameconfig/README.md` describe it.
- **Depends on:** P6-12, P5-05, P7-04 (the trip builder the panel links to). **Lane:** B.

### P7-10 Contracts page

- **Scope:** Route `/contracts`: the contracts of the current week, grouped by issuer, each with its
  resource, reward per unit, a progress bar of delivered against demand, the time left, the player's
  own contribution, and its leaderboard (the top ranks and the player's own row, with a link to the
  full board). Above them the cycler of the week: how long a delivery trip from the player's station
  takes now (out and back), when the cycler is closest to the station and how long the trip takes
  then, and the last instant at which the station can still send a delivery. These are computed in
  the browser with the domain functions of `P6-15` from the week's path and the clock, and they
  change without a request. Each contract shows how it changed from the week before (reward and
  demand, each with its direction) and one sentence on the rule: a contract that is not filled comes
  back smaller and better paid, one filled early larger and paid less. A selector shows past weeks
  with their final boards. "Deliver" opens the trip builder of `P7-04` with the cycler as the
  destination and a delivery line filled in (`/market?destination=cycler&contract=<id>`). The trip
  builder gains that destination: it takes delivery lines only, for contracts of either issuer, with
  one cargo bar, shows the fixed reward, the time at which the freighter meets the cycler and the
  time at which it is back, offers the largest quantity that fits on `contract_demand_limit`, and on
  `cycler_out_of_reach` says that the cycler leaves before the freighter can reach it. A trip to a
  hub offers no delivery line. Contracts are late game (point 11 of the design): the navigation
  entry appears only when the station's Trade Dock has reached the level the API reports. Below it,
  the page opened by its address is read-only, names that level and offers no delivery. Data comes
  through the polling hook of `P7-04` (D12).
- **Files:** `apps/web/src/pages/ContractsPage.tsx`, `pages/contracts/**`, `features/contracts/*`,
  `pages/market/**` (trip builder), `App.tsx`, `StationLayout.tsx` navigation.
- **Acceptance:** Component and hook tests: progress and time left; a filled contract and a closed
  contract offer no delivery; the demand limit flow; the out-of-reach flow, and no delivery control
  after the station's last instant; the trip times shown equal those of the quote route for the same
  clock time; the change from the week before in both directions and for a first contract, which has
  none; the board marks the player's own row and orders equal units as the API does; a past week is
  read-only; a station below the gate sees no navigation entry and no delivery control, and a
  station at the gate sees both; the trip builder never holds trade lines and delivery lines at
  once. The page says that a delivery counts when the freighter leaves and is paid when it meets the
  cycler. Empty, loading and error states exist. `docs/route.md` and `docs/web_architecture.md`
  updated.
- **As built:** computing the trip times in the browser needed data the API did not serve, so the
  item also changes the API, as `P7-04` did: the `station` object of `GET /v1/contracts` gains the
  station's `position` and `freighter_speed_units_per_min`, and a route test checks that
  `meetCycler` on them gives the times of the quote route at the same clock time. The web files are
  `pages/ContractsPage.tsx`, `pages/contracts/**`, `features/contracts/*`, and in the market page
  `pages/MarketPage.tsx`, `pages/market/CyclerTrip.tsx` and `pages/market/DeliveryBuilder.tsx`.
  The trip builder for the cycler is a second builder of the market page, opened by
  `/market?destination=cycler&contract=<id>`, with its own reducer whose lines are delivery lines
  only (`features/contracts/deliveryBuilder.ts`), so no builder can hold both kinds of line. It
  reuses the market feed (Trade Dock, trips and wallet), the trip list, the error messages and the
  cargo bar, which moved to `pages/market/CargoBar.tsx`. The polling of `useMarketFeed` moved to a
  generic `hooks/usePollingFeed.ts`, which the contracts feed (`useContractsFeed`) also uses; a
  past week is loaded once. The live estimate uses `quoteDeliveryTrip` and the cycler summary
  `meetCycler`, `closestApproach` and `lastDeliveryInstant` of `@beltwork/domain`. The navigation
  entry comes from `useContractsUnlocked`, which loads the gate's level from `GET /v1/contracts`
  once the station has a built Trade Dock and compares it with the Trade Dock level of the station
  snapshot; the page counts the gate with the higher of that level and the stored level of the
  API's answer. The full board is `/contracts?board=<id>`, and a past week `/contracts?week=<date>`;
  the selector offers the eight weeks before the current one. A board row did not say which row is
  the caller's, so the item also adds `is_own` to `leaderboardEntrySchema`, as the net worth board
  has it: the routes set it and the page marks that row.
  `docs/web_architecture.md` (sections 6.4, 6.7, 7.9, 8.3, 9.6 and 9.8), `docs/route.md`,
  `docs/architecture.md` and `AGENT.md` describe them.
- **Depends on:** P6-18, P7-04. **Lane:** A.

### P7-11 The Aldrin Cycler on the map

- **Scope:** The map read model returns the cycler of the current contract week: its entry point,
  its exit point, `opens_at` and `closes_at`. It returns no position: the position is
  `cyclerPosition` of `P6-15` at the reader's time. When the current week has no row yet, the route
  first calls `ensureContractWeek` (point 5 of the design), in a transaction of its own; otherwise
  the read takes no lock and writes nothing. The map scene draws the path as a line from side to
  side, with the part already flown told apart from the part ahead, and the cycler with its own icon
  at its current position, moved on a timer in the browser with no request. A `CyclerPanel` shows
  the time left in the week, the distance and the trip time from the player's station now, when the
  cycler is closest to the station, the last instant for a delivery, and, for a station at the Trade
  Dock gate, the week's contracts with a link that opens the trip builder for the cycler (`P7-10`).
  Below the gate the panel names the level that opens contracts and lists none. Freighters on a
  delivery trip are drawn on their way to the stored meeting point and back. Everyone sees the
  cycler, also a guest and a station without a Trade Dock.
- **Files:** map read model and `routes/map.routes.ts`, contracts, `apps/web/src/pages/map/**`,
  `CyclerPanel.tsx`, `gameconfig/game_assets.json`.
- **Acceptance:** Route tests with the injected clock: the map contains the cycler of the current
  week with the stored path; a second read changes no row; with the worker stopped, the first read
  of a new week creates the week and returns its cycler; after `closes_at` the old cycler is not
  returned. Component tests: the icon is at `cyclerPosition` for the mocked clock, at the entry
  point at `opens_at` and near the exit point just before `closes_at`; it moves when the clock
  advances with no request sent; the panel with and without a Trade Dock, below and at the gate; a
  freighter on a delivery trip is drawn towards its meeting point. `docs/route.md` and
  `docs/web_architecture.md` updated.
- **As built:** `GET /v1/map` gains `cycler` (`mapCyclerSchema`): the `week_id`, `opens_at`,
  `closes_at` and stored `path` (`cyclerPathSchema`, shared with `GET /v1/contracts`) of the week
  that contains the request's clock time, with no position, and `null` only for a server whose
  clock is behind another's. The `bbox` does not cut it. The reader `readMapCycler` of
  `services/map.service.ts` calls `currentContractWeek`, the read path of the contract routes, so a
  read is one short transaction that reads the week's row without a lock and creates the week only
  when it has no row; `MapReadScope` gains the clock time `at`. A map read of a week that has its
  row is six statements, which the scale test counts. Since the first read of a week now inserts
  contracts that name the issuing hubs, the API tests that read the map create the hub rows first
  (`clearTestDatabaseWithIssuingHubs` of `test/contractFixtures.ts`), as the world bootstrap does.
  On the web, the map snapshot gains `cycler` (`MapCycler`), the map page places it with
  `placeCycler` (`cyclerPosition` at its own clock, every 5 seconds, with no request), draws its
  path split at its position (`pages/map/render/cyclerPath.ts`) and draws it with its own icon
  (`aldrin_cycler`, a new entry of `game_assets.json` whose PNG is not generated yet, so the map
  draws an amber disk) as a selectable element, and loads the map again at `closes_at`, and every
  10 seconds after it until the load brings the next week's cycler (a browser clock ahead of the
  API's, or a failed load). The selected and hovered elements are resolved by the page among the
  elements with the placed cycler (`findMapElement`), and the station state no longer resolves a
  selected element. `CyclerPanel.tsx` reads the contracts feed while it is open, and reuses the
  `CyclerReachFigures` of the contracts page, split out of `CyclerSummary`. A delivery trip's
  `MarketTrip` gains its `meetingPoint`, and the freighters of delivery trips are drawn in amber
  toward it and back (`tripDestination`; `hasActiveHubTrip` became `hasActiveFreighterTrip`).
  `docs/route.md`, `docs/architecture.md`, `docs/web_architecture.md`, `gameconfig/README.md` and
  `AGENT.md` describe it.
- **Depends on:** P6-18, P7-09, P7-10. **Lane:** B.

### P7-05 Wallet and Trade Dock in the station UI

- **Scope:** Credit balance and credits in transit in the shell header, ledger list on the account
  or wallet view, a real `TradeDockPanel` (freighters and their trips, commission, link to the
  market) and a "sell" shortcut from the storage panel.
- **Files:** `StationLayout.tsx`, `StoragePanel.tsx`, `TradeDockPanel.tsx`, `features/wallet/*`.
- **Acceptance:** Component tests. The balance updates when a freighter arrives, without a full
  reload (the arrival is a term of `next_change_at`).
- **As built:** the item needed no API change. The shell header (`WalletBalance` in
  `components/station`, rendered by `StationLayout`) shows the balance and the credits in transit
  from a `WalletProvider` (`features/wallet`), mounted inside `StationProvider`. It loads
  `GET /v1/wallet` at once and again at each change of `snapshotRefreshRevision`, which the
  due-event refresh at `next_change_at` raises, so a freighter's arrival shows without a reload; a
  test drives the real `StationProvider` to the arrival with fake timers. The market page also
  refreshes it after a commit. The ledger list is the wallet section of the account page
  (`pages/account/WalletLedger.tsx`), which pages through `GET /v1/wallet/entries` and loads its
  first page again when the balances change. The wallet fetch and its `Wallet` model moved from
  `features/market` to `features/wallet`, which the market feed now uses. `TradeDockPanel` reads
  `useMarketFeed` for the freighters away, the cargo of a leg, the commission and the trips (the
  `TripList` of the market page) and links to `/market`. The storage panel's "Sell" link opens
  `/market?sell=<resourceId>`, which opens the hub that bids the most for the resource with a sale
  line filled in (`features/market/sellShortcut.ts`) and writes that hub to the URL, so a later
  poll that moves the highest bid does not change the hub; a hub that does not buy the resource
  says so, and a direct load of the address waits for the station's inventory, which fills the
  line. Following D22 and the API, the link shows only
  with a built Trade Dock (`features/station/tradeDock.ts`). Guests see all of it like any player.
  No construction panel shows credits (D8). `docs/web_architecture.md` (sections 3, 4.3, 5, 6.4, 6.6, 7.2,
  7.6, 7.7, 9.2, 9.6, 10, 11.2, 14 and 15), `docs/route.md`, `docs/architecture.md` and `AGENT.md`
  describe it.
- **Depends on:** P6-05. **Lane:** A.

### P7-12 Balancing pass: first iteration of all content values

- **Scope:** A balancing agent (a Fable subagent, D33) decides the first iteration of every content
  value in one pass, so that the numbers are designed together rather than item by item: resources
  and their base values and volumes, quantities in the starter kit, building costs, build times,
  level caps, prerequisites and upgrade curves, refinery and assembler recipes and cycle times,
  power, heat, water and storage figures, asteroid composition, size, yield and replenishment, hub
  placement, commodity lists, `target_stock`, `max_stock`, `base_price`, elasticity and spread, and
  the contract templates (`base_budget_credits`, the seeds, the Trade Dock gate). It also decides
  the four values that the owner left to it on 2026-12-15 (section 4): whether a mining launch needs
  power (`station_constraints.launch_power_check`), whether any goods are sold only by hubs
  (commodities with `hub_buys` false, and what needs them), the floor under the commission
  (`min_commission_rate`), and whether there is a target ratio of sinks to faucets and its range
  (`sink_faucet_target`). The README states the reason for each. Its brief is the owner's: make the
  game interesting without making it too complex. As a recommended reading of that brief, a
  resource, recipe or building that creates no decision for the player is removed or merged rather
  than tuned. It keeps the owner's decisions fixed: credits are never a building cost (D8), contract
  rewards stay within 0.5 to 2 times the base value and the target band (D27), and contracts stay
  late game (D30). It writes its values into `gameconfig/*.json`, which stay the reference (no
  separate content document), and states the intent of each file's values in `gameconfig/README.md`,
  next to the pacing targets they serve. Hub parameters change while stocks exist, so the rule of
  `P6-12` applies: no stock is reset by hand. Values set earlier by `P2-07`, `P4-03`, `P4-08` and
  `P6-07` are working values and may be replaced; their scenario tests are updated in this item's
  PR. Values added later by `P7-07` (purchase caps) are tuned in `P8-08`.
- **Input from `P4-08`:** the constraint pass set working values and the pacing targets they serve
  (`gameconfig/README.md`, "Pacing targets of the station constraints"), and left these choices to
  this item. The pre-built core of D14 has no radiators, so radiators became a first step built
  right after the refinery; putting them in the core instead changes D14, the owner's decision. A
  second factory needs investment in cooling, not power: the reactor at level 1 (120 kW) carries
  two factories at levels 1 and 2 with a rig away (78 to 86 kW with the draw per rig of `P5-07`),
  and power binds only at high factory levels (ADR-0007, example 1, row g). Making power the investment would need a lower
  generation, but the baseline must lie between the 79 393 W bound of the launch check (64 045 W
  before `P5-07` counted the rig's draw) and the generation at level 1. The efficiency floor (0.25)
  and the starting water (200) are unchanged. The reactor's water is now a small upkeep, and the
  coolant blueprints (10 to 14 water a cycle) are what makes water scarce. Storage at level 1 holds
  about ten rig loads; a freighter of 500 `station_parts` takes 20 m3 of it, and a seed contract
  demand of 9 833 `station_parts` would take 393 m3 if a station held it at once. The targets
  themselves (constants of `constraints.test.ts` and `offline-week.test.ts`) are this item's to
  move together with the values.
- **Input from `P6-14`:** the first `base_budget_credits` follow the formula of `P6-14` (one
  level 5 assembler running the whole week for each template), and the review of `P6-14` found the
  result large next to the rest of the economy. The two contracts can pay 57,800,000 credits per
  daily active player and week, 5,780 times the `starting_credits` of 10,000. Each seed demand
  (9,833 `station_parts`, 11,791 `rig_kits`) is about 20 times the `target_stock` of 500 that a
  hub holds of that resource, and the two together need two assemblers per player that never stop.
  The budget does not shrink when a contract is not filled: the reward rises to `p_max`, the
  demand falls to half the seed demand at most, and there it stays (ADR-0011, section 5). This item
  decides the budgets together with the recipes, the cycle times and the hub prices.
- **Files:** `gameconfig/*.json`, `gameconfig/README.md`, scenario tests under
  `packages/domain/test/scenarios/`.
- **Acceptance:** `npm run config:validate` and every scenario pass. The README states, for each
  file, the intent of its values and the pacing target each serves. The PR lists every value that
  changed, with its old and new value.
- **Depends on:** P6-14, P6-10c, P6-12, P4-08, P5-02, P5-03, P5-04, P5-07. **Lane:** C.
- **As built:** the pass changed values only, no rule and no schema. In short: every cycle time is
  doubled and the asteroids hold five times as much, so two rig loads last from one session to the
  next; build times grow by 1.7 per level (the first three levels fit in a session, the longest
  level takes about 11 hours); the water burn fell to 0.003 per second for the two buildings, so
  one rig load lasts a night; the reactor grows by 1.1 per level, so each of its levels pays; the
  radiators cost carbon and water, the kit pays for them and the refinery requires them, which
  removes the refinery at the efficiency floor without changing D14; the advanced materials are
  worth three times as much (`rig_kits` 7,200, `station_parts` 9,000) and the upper levels and the
  rig slots cost twice as many of them. The contract budgets fell from 57,800,000 to 8,100,000
  credits per daily active player and week (about two weeks of mining of one rig), with seed
  demands of 500 units each, and the gate rose to Trade Dock level 5. The four delegated choices:
  `launch_power_check` stays true, no good is sold only by hubs, `min_commission_rate` is 0.03 (the
  Trade Dock runs from 7.5 percent at level 1 to 3 percent at level 10), and `sink_faucet_target`
  is 400 to 1000 permille. Nothing was removed or merged: Emergency Coolant Pack, the one recipe
  without a decision, became the second way to coolant cells (3 polymer and 8 water for 6 cells).
  The starting kit, the grant, the map, the rig, the freighter, the storage and the compositions of
  the asteroids are unchanged. The economy targets are a new scenario,
  `packages/domain/test/scenarios/balance.test.ts` with its tools in `balance.ts`: each target is a
  named constant with a test that the values meet it and a test that a config which misses it
  fails, most of them with the values of before the pass. The first-hour budget of the Trade Dock moved from 25 to 22 minutes, and the water
  targets of `constraints.test.ts` and `offline-week.test.ts` from 3 to 8 hours per rig load.
  Beyond the files listed, the config tests of `packages/game-config` and the API tests that pin
  values of the config (the worked examples of ADR-0006, ADR-0007 and ADR-0009 on the real config,
  and the route tests of the station, the production and mining) were updated to the new values,
  and ADR-0006 to ADR-0009 and ADR-0011 got a dated note each. `gameconfig/README.md` ("Balancing
  pass: the first iteration") holds the reasons and six recommendations for the owner: keep the
  core of D14, turn the scan guarantee of `P5-04` on with one asteroid (it stays off here), keep
  one budget per template, add a credit sink that renews (it needs a rule for a hub stock that
  comes back), size the hub stocks from the player count in `P8-08`, and treat mining as the limit
  of a casual player. Merged with `master` after `P4-07`, `P6-18`, `P7-05` and `P7-08`: the
  doubled cycles keep the longest cycle at the efficiency floor (Station Part Assembly, about 22
  minutes) under the 30-minute condition hold of `P4-07`, so that rule and its test on the real
  config stand unchanged; the dry instants of the API tests that `P4-07` made wakes moved to the
  new burn; and the `P6-18` route test of a new week's reward now expects the floor of the new
  price range (4,500 credits for `station_parts`), which lies above one step from the fixture's
  3,000 credits.

### P7-13 Review of the balancing pass against game design references

- **Scope:** A second agent, which did not write `P7-12`, reviews its values against published game
  design resources and references: talks, articles and books on economy and progression design,
  and how comparable games (trading, crafting and real-time management games) shape their
  production chains, price curves, upgrade costs and session pacing. It checks the iteration for
  dominant strategies, dead resources or buildings, chains that are longer than their reward
  justifies, early-game walls, price parameters that let one trip empty or fill a hub, and
  complexity that adds no decision. Each finding cites its source. Findings are applied to the
  config in this item's PR when they keep the owner's decisions, and a finding that would change one
  of them goes to the owner as a question.
- **Files:** `gameconfig/*.json`, `gameconfig/README.md` (a "Review" section that lists the
  sources, the findings and what was done with each), scenario tests.
- **Acceptance:** Every finding is either applied, rejected with a reason, or listed as an owner
  question. `npm run config:validate` and every scenario pass.
- **Depends on:** P7-12. **Lane:** C.
- **As built:** the review changed one recipe and no rule or schema. Carbon materials were 27
  percent of an average haul and 9 percent of the raw units that the contract resources take, so
  the Carbonaceous Body, one asteroid in four, was never the right one to mine. Rig Kit Assembly
  now takes 4 plates, 6 wire spools and 10 polymer parts (8, 6 and 4 before), which makes rig kits
  the product of carbon and conductors and station parts the product of metals, conductors and
  water. A new target of `balance.test.ts`, `RAW_SUPPLY_TO_DEMAND` (0.4 to 1.5), holds the share
  of every raw resource in the belt against its share in the contract recipes, with the tool
  `rawResourceBalance` in `balance.ts` and a test that the recipe of before the review misses it.
  The other checks found nothing to change: no blueprint dominates, no chain is longer than its
  reward justifies, the upgrade curves have the usual shape, the first session and the way to the
  second rig have no wall, and no trip empties or fills a hub. Two findings are left to later
  items with their figures: the last level of the mining docks and of the Trade Dock buys little
  (`P8-08`), and the factories are rarely the limit at the seed demand of the contracts (`P7-06`).
  Two are rejected: life support stays although its level is never a choice, and the starting
  grant stays small. `gameconfig/README.md` ("Review of the balancing pass") lists the fifteen
  sources with their addresses, the twelve findings and three questions for the owner: whether a
  hub's stock should return towards its target over time (D21), because the raw markets fill and
  stay full; whether the station scan guarantee should be on, as the pass recommended; and whether
  a session of 5 to 15 minutes should hold two rig trips, since a trip takes 13.7 to 18 minutes.

### P7-06 Economy simulation harness

- **Scope:** A headless program that runs scripted bot players through the domain for simulated
  days: a miner, a refiner, a hauler that buys at one hub and sells at another in two trips, a
  dumper that sells everything at the nearest hub, several contractors of different size that
  assemble advanced materials and deliver them to the cycler for the weekly contracts (one of them
  large enough to lead every board), and a latecomer that starts in a later week and upgrades its
  station first. Every bot has a station position. The contractors stand at the centre of the map,
  at the middle of an edge and in a corner, and two of equal size differ only in position. The
  cycler gets a new path every week from the seed of the run. Half of the contractors deliver as
  soon as they have a full freighter, and the others wait for the cycler's closest approach. A
  second run repeats the first with the contractors acting as a group that holds back: it stops
  delivering before a contract is full for as long as the reward can still rise, and afterwards
  fills each contract just after the target time. The number of daily active players is an input of
  the run, given as connection days, and changes once during it. It uses `simulateStation`, the hub
  pricing and trip functions of `P6-11` and `P6-13` and the contract functions of `P6-15` and
  `P6-17` directly, so it exercises the rules that production runs and needs no database. It reports
  prices and stock per hub and commodity, how long each commodity spent full or empty, the net
  credits each hub commodity paid out against the bound of the design (point 2), the income of each
  bot in credits per hour and per unit, and the wealth distribution. Per simulated week it reports
  the money supply in total and per player, the faucet totals and the sink totals per entry kind (so
  the contract rewards stand beside what the spread and the commission took back), their ratio and
  the units the contracts destroyed. The ratio counts the hubs net (`hub_sale` less `hub_purchase`
  and `commission`), so that goods sold to a hub and bought back do not count as a faucet and a sink
  of the same credits. When `contracts.json` sets `sink_faucet_target`, the report states each
  week's ratio against that range and the weeks outside it (the owner's answer of 2026-12-15,
  section 4). Per week and contract it reports the daily active players, the budget, the reward per
  unit, the demand, the units delivered, the fill ratio, the time at which it was filled, the step
  of the reward from the week before, whether the reward is at a limit of the price range and the
  share of its top contributor. The credits the contracts can issue in a week are reported as the
  sum of that week's budgets, beside what they did issue. Per week it also reports the cycler's path
  and, per contractor, the number of delivery trips, their mean outbound time and their mean total
  time, so that the effect of a station's position is a number: per position over the whole run, and
  for the two contractors that differ only in position. A short run is a CI test; a long run is a
  script. The report format is documented. The harness asserts the rules of the design. It asserts
  no target for the ratio of sinks to faucets and none for the growth of the money supply: credits
  are for trading and leave the players only at the hubs (D8, decided by the owner), so they can
  accumulate, and the harness reports how fast. The target of `sink_faucet_target` is a
  balancing target that the harness measures, not a rule it asserts. It asserts no target for what
  hauling earns either, which is ordinary play.
- **Files:** `packages/domain/test/harness/**`, `package.json` script `economy:simulate`, the
  ESLint block of the harness command line, and `nearestAsteroidOf` in
  `packages/domain/test/scenarios/first-hour.ts`.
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
  - no contract takes more than its demand; every delivery trip meets the cycler before the end
    of its week and is paid then, and a commit that would come too late is refused with
    `cycler_out_of_reach`;
  - the path of every week runs between opposite sides of the map, differs from week to week and
    is the same when the run is repeated with the same seed; for every delivery trip the meeting
    point is the cycler's position at `arrive_at` and within the freighter's reach;
  - position changes freighter time and nothing else: the two contractors that differ only in
    position are paid the same reward per unit in every week, and the report states their trip
    times;
  - the reward and the demand of a contract do not change during its week, and every reward lies
    in the price range of its template, between half and twice the reference value;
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
    faucet entries minus its sink entries, the only sink entries are `hub_purchase` and
    `commission`, and the report states the money supply in total and per player for each day
    and its growth per daily active player and week;
  - a run whose config sets `sink_faucet_target` reports each week's ratio against the range and
    names the weeks outside it, and a run without one reports the ratio alone. Neither run fails
    because of the ratio.
- **Depends on:** P6-13, P6-15, P6-17, P6-07, P4-08, P7-13. **Lane:** C.
- **As built:** the harness lives in `packages/domain/test/harness/`, whose `README.md` documents
  the bots, the options and the report format. `economy.test.ts` plays the main run (10 daily
  active players, 14 from the fifth week) with both delivery policies and asserts every point
  above. Two points are shown in runs of their own, because the main run cannot show them: the
  controller settles from a seed at 70 percent of the reference value with 40 players and from one
  at 150 percent with 2 players, and in both the reward reaches a limit of its range and stays
  there; and the large contractor takes more than half of a contract in a run with 3 players,
  where the demand is small, while in the main run the demand is large enough that no contractor
  delivers half of it. The large contractor delivers the most units over the main run and leads 11
  of its 16 boards, not every one: the corner contractor leads the other 5, because it delivers a
  whole week of its production at once when the cycler is nearest, and two weeks of it after a
  week in which it delivered nothing. `npm run economy:simulate` prints the long run (26 weeks by
  default). A run
  option that the game does not have, a return of every hub stock towards its target with a given
  half-life, measures owner question Q1 of `gameconfig/README.md`; it is never applied outside the
  harness and a run with it reports the units it moved. The first measures, on the reviewed values
  and eight weeks: the ratio of sinks to faucets, with the hubs counted net, is about 0 in every
  week, below the 400 to 1000 of `sink_faucet_target`, because the bots sell to the hubs far more
  than they buy; the money supply grows by about 7.9 million credits per daily active player and
  week; three raw markets (metals, carbon materials, conductors) and two component markets (metal
  plates, wire spools) fill within the first weeks and stay full, while with a half-life of 3 days
  only metals is full for long, for 187 of the 1,344 hours (polymer parts is for one); a contractor in a corner needs 22 minutes to
  the cycler on average against 9 at the centre, for the same reward per unit; and the group that
  holds back is paid 13,810 credits per unit against 8,381 when the contractors compete, for about
  the same credits in total and 41 percent fewer units. Two measures qualify the points above.
  Inside its price range the reward does not settle in these runs: in the main run both contracts
  are filled on target in the fourth and fifth weeks, and the reward of station parts then moves
  again (7,823, 9,778 and 9,909 credits in the last three weeks); ten weeks with 10 players
  throughout end the same way (7,109, 8,886, 7,109 and 5,688 credits from the seventh week on).
  The acceptance point on settling is therefore shown only where the reward reaches a limit. And
  the corner contractor, which waits for the closest approach, delivers nothing in two of the
  eight weeks: in the fourth the contracts are full before the cycler is nearest to it, and in the
  seventh the closest approach comes after the last instant at which its freighter can still reach
  the cycler. Over the run it delivers 17,569 units against 20,985 for its twin at the centre, so
  waiting far from the path costs a contractor more than freighter time, and it makes the supply
  of a week uneven. These figures are for `P8-08` and the owner, and no test asserts them.

### P7-07 Market abuse guards

- **Scope:** A guest trades like any player (D13, decided by the owner), so no guard depends on the
  kind of account. Add what the price curve does not already give: a cap on one line relative to the
  commodity's target stock (`max_trade_ratio`, refusal `trade_size_limit`), a refusal of a sale whose
  proceeds after commission would be zero credits (`zero_proceeds`), and rate limits on the quote
  and commit routes (a `trade` budget of its own, apart from the budget of the sign-in routes). The
  three caps are one block, `market_guards`, of `hubs.json`, with placeholder values that `P8-08`
  tunes. An ADR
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
  names what the controller allows: registered accounts that are kept connected only to raise the
  budget, for which one authenticated request a day is enough (D32), which enlarges the demand and,
  because they deliver nothing, raises the reward up to the top of the price range, and players
  who hold back deliveries or fill a contract late to keep the reward high, which costs them the
  budget they leave unclaimed and which the price range limits. Guests are not counted as active.
  The ADR covers the cycler: its path is fixed when the week is created, follows from the seed and
  the week, and can be changed by no player; knowing a later path in advance gains nothing, because
  stations do not move and the reward does not depend on the path; a station near the path saves
  freighter time and nothing else; and the meeting time and the reach check are computed by the
  server at commit, never taken from the client. The rate limit on the commit route covers delivery
  trips, and the quote route for deliveries has the limit of the hub quote route.
- **Files:** trade use cases, `gameconfig/hubs.json`, `packages/game-config`, the hub pricing of
  `packages/domain` (`quoteTrip` takes the guards), the route contracts and the rate limit of the
  API, the trip builder of the web client (it shows the new refusals), ADR-0013.
- **Acceptance:** Tests for each refusal. Test: a guest completes a sale trip and a purchase
  trip. Test: one player cannot buy more than the cap of one hub commodity within a window,
  whatever the number of trips, and a second player can still buy in the same window. Test: the
  largest single line moves the spot price by at most `e^(elasticity * max_trade_ratio)`.
  Accepted ADR.
- **Amended 2026-12-17:** in the review of ADR-0013 the owner removed the line cap and the buy cap
  (`max_trade_ratio`, `max_player_buy_ratio`, `buy_window_hours`, the refusals `trade_size_limit`
  and `player_buy_limit`, and the `market_guards` block): the limits of the market come from the
  price curve and the freighters' cargo, number and travel time. `zero_proceeds`, the rate limits
  and the threat model stay, and the ADR is accepted in its amended form.
- **Depends on:** P6-05. **Lane:** D.

### P7-08 Leaderboard

- **Scope:** `GET /v1/leaderboard` ranks players by net worth: credits in the wallet and in
  transit, plus inventory and goods on freighters at `base_value_credits`, plus building costs.
  Hub prices are not used, so a player cannot move a rank by moving a price. A simple page shows
  it. This is the indirect competition of GDD section 8.2.
- **Files:** new `routes/leaderboard.routes.ts`, a read-model query, a web page.
- **Acceptance:** Tests with a fixed data set. Result is cached for a short, configured time.
  Revised on 2026-12-17 with the owner: the net worth is stored per station and the board is read
  through an index, so a read is cheap and needs no cache (see "As built").
- **As built:** recorded in ADR-0012. This is one board of all players by net worth; the
  participation leaderboard of each contract stays with `P6-18` and `P7-10`, and nothing here
  changes it. The domain gains `netWorthCalculator`, `paidBuildingLevel`, `stationNetWorthHoldings`
  and `rankNetWorths` (`packages/domain/src/net-worth/net-worth.ts`). "Building costs" is the
  construction cost of every level a building has paid, the level under construction included,
  with each resource at its `base_value_credits`; "goods on freighters" is the `purchase` lines of
  the trips that are not `completed`. Players with the same net worth share a rank ("1, 2, 2, 4").
  `GET /v1/leaderboard` needs a session and answers the top 50 rows by display name and the
  caller's own row with the four parts of their net worth (`packages/contracts/src/leaderboard.ts`).
  The web page is `/leaderboard` (`pages/LeaderboardPage.tsx`, `features/leaderboard/`), linked
  from the shell's navigation.

  The first build computed the board on read: a read model loaded every station in four statements
  and each API process kept the whole board for `LEADERBOARD_CACHE_SECONDS` (60 seconds). On
  2026-12-17 the owner judged that this does not scale and approved a stored design, which replaced
  it (ADR-0012, revised, sections 4 to 6). Migration `0027_station_net_worth` adds
  `station_net_worth`, one row per station with its net worth and its four parts, and the index
  `station_net_worth_board_idx` on `(net_worth DESC, player_id)`. The settle writes the row last in
  step 5 from the state it saved (`recordStationNetWorth`,
  `application/leaderboard/station-net-worth.ts`), so every settle and every command that changes
  holdings keeps it current under the station lock, and the creation of a station writes its first
  row. The board reads the top through the index, the caller's row and rank (one more than the
  number of larger net worths) and the player count from one snapshot (`infra/net-worth-board.ts`),
  settles nothing and keeps no cache; `LEADERBOARD_CACHE_SECONDS` and `expiring-value.ts` are
  removed. The world bootstrap ends with `recountStationNetWorths`, which counts every row again
  from the stored rows in batches at the config of the release, without settling, and creates the
  missing rows; it locks the rows of `station_net_worth`, not the stations
  (`infra/station-net-worth-recount.ts`, `keyShareStationBatch` and `lockStationNetWorthRows` of
  `db/row-locks.ts`), and the deletion of a player takes the station row `FOR UPDATE` first
  (`lockStationRowForDeletion`) so that it cannot deadlock with a batch. This answers the open point of the `P3-08` review on readers that do not
  settle: the board counts each station as its last settle stored it, so factory output reaches it
  at the next settle, which the wake bounds to about twelve hours while the worker runs; credits in
  transit and goods on freighters are counted at commit, so arrivals change nothing (ADR-0012,
  section 4, and amendments of ADR-0003, sections 3 and 4). Tests: `net-worth.test.ts` (with
  property tests), `station-net-worth.test.ts` and `net-worth-leaderboard.test.ts` of the
  application, `settle-station.test.ts`, `services/station-net-worth.test.ts` (the creation, a
  read, a wake and every holdings-changing command write the row), `services/net-worth-recount.test.ts`
  (a fixed data set on Postgres, stale and missing rows, another valuation, a settle before and
  after the recount's lock, the deletion of a player beside a batch), `routes/leaderboard.routes.test.ts` (ranks from the table, ties, the caller below the
  top, no settle), the migration test, the invariant `netWorthViolations` in the concurrency suite
  and `LeaderboardPage.test.tsx`. GDD section 8.2, `gameconfig/README.md`, `docs/route.md`
  (section 1.11), `docs/database.md`, `docs/architecture.md` (section 4.19) and
  `docs/web_architecture.md` (sections 6.5, 7.8 and 9.7) describe it.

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
- **Input from `P4-08`:** the starter station has no radiators, and a factory without them runs
  at the efficiency floor, so the first session of the scenarios builds radiators right after the
  refinery (`FIRST_SESSION_TARGETS`). An objective list that has the player refine plates before
  building radiators shows a factory at a quarter of its speed.
- **Files:** `gameconfig/objectives.json`, `packages/game-config`, a small objectives read model,
  a web component.
- **Acceptance:** Tests for completion detection. A test of the config: no objective refers to a
  contract or a delivery. A new player can finish the list using only what
  the UI shows.
- **As built:** nine objectives in `gameconfig/objectives.json`: send a mining rig, build life
  support, build the radiators, build the refinery, refine metal plates, upgrade a building to level
  2, build a Trade Dock, sell goods at a hub, and bring a building to level 3. Life support is in
  the list because the refinery requires it as well as the radiators (`P7-12`), and the hint of the
  rig asks for both while it flies, as the first-hour scenario plays it. Each objective has a goal
  of one of five kinds (`rig_reaches_asteroid`, `building_built`, `building_upgraded`,
  `factory_batch_finished`, `hub_sale`), and each kind names one journal event type and the
  metadata the settle sequence already writes, so the item adds no journal entry, no table and no
  migration. A launch writes no journal entry, so the rig counts when it reaches its asteroid; a
  continuous factory job writes none either, so the plates count when a batch finishes, and the
  hint asks for one; a sale counts when the freighter reaches the hub with proceeds. The read model
  is `GET /v1/objectives` (`DrizzleObjectiveJournal`, one statement with one subquery per
  objective), which gives each objective the instant of its first matching entry, in any order. The
  web component is the sidebar list of the shell (`FirstSessionObjectives`), which reloads after
  every refresh of the station snapshots and can be folded away. Beyond the acceptance, the schema
  refuses a title or a hint that names a contract, a delivery or the cycler and has no goal kind
  for them, and four reference rules check the config: the buildings and blueprints exist, every
  goal can be reached (no startup building to build, no level above `max_level`), the list follows
  the prerequisites from the startup buildings, and no upgrade goal that the Trade Dock can complete
  reaches `min_trade_dock_level`. The hints name the pages, panels and buttons of the web client
  (Map, Scan, Deploy mining rig, an empty slot, Batch, Start production, Upgrade to level 2, Market,
  Sell, Review trip, Confirm trip). `gameconfig/README.md`, `docs/route.md` (section 1.13),
  `docs/architecture.md` (section 4.20), `docs/web_architecture.md` (sections 6.6, 7.10 and 10),
  the GDD (section 9.2) and `AGENT.md` describe them.
- **Depends on:** P7-04. **Lane:** A.

### P8-02 "While you were away" summary

- **Scope:** On the first load after an absence, summarise journal entries since the last visit:
  resources gained, items produced, freighter trips (proceeds and contract rewards received, goods
  delivered), warnings. It also shows the final result of the contracts the player contributed to
  and that closed since the last visit, read from the contract rows: a contract's close writes
  nothing to a station's journal, because that would be a write from outside the station.
- **As built:** a return is recorded by the authentication step, in the statement that already
  moves `players.last_seen_at` (`recordPlayerConnection`): a request that comes more than
  `AWAY_SUMMARY_MIN_ABSENCE_SECONDS` (default 1800, and the environment refuses a value that is not
  greater than `LAST_SEEN_THROTTLE_SECONDS`) after the stored `last_seen_at` sets the new column
  `players.away_since` (migration `0026`) to that last connection, and keeps an earlier value while a
  summary still waits, so one summary covers two absences in a row. `GET /v1/journal/away-summary`
  answers `{ "summary": null }` while `away_since` is unset. Otherwise it settles the station up to
  the clock's time, so the entries of changes that came due and that no wake wrote yet are in the
  journal, then adds up the entries dated after `away_since` and at or before that time with SQL
  aggregates over their metadata (`summariseJournalPeriod` in `services/journal.service.ts`): the
  resources of the rigs that came home, the highest level each building type reached, the batches
  and cycles per blueprint, the hub arrivals with their `released_credits` and the goods of the hub
  returns, the cycler meetings with their `reward_credits` and the lines of the commits of those
  trips (the goods delivered), and the number of `warning` entries with the newest five
  (`AWAY_SUMMARY_WARNING_LIMIT`). The contracts are read from the contract rows
  (`readClosedContractResults`, with the new repository read `listDeliveredContractsClosedIn`):
  each contract the player delivered to whose week closed in the period, with its final progress,
  the player's units, reward and rank. Reading changes nothing. `POST /v1/journal/away-summary/seen`
  with the summary's `since` clears `away_since` only when it still holds that value, so a late
  request cannot clear a newer absence; it needs no idempotency key. The web shell's
  `AwaySummaryDialog` (inside `CatalogProvider`) reads the summary when it mounts, marks it seen at
  once, which makes it shown once per return even across a reload, and shows a dialog with one
  section per kind, in the catalog's names, unless the absence left no journal entry and no closed
  contract. Continuous factory production writes no journal entry (ADR-0006), so "items produced"
  counts the batches that finished and their cycles, not units. A tab that keeps
  sending requests (a visible market or contracts page polls) keeps `last_seen_at` fresh and
  records no absence. A tab left open that sends nothing for longer than the minimum (a hidden
  tab, or a station with no change due) records one at its next request, and the dialog, which
  reads only when the shell mounts, shows that summary at the next load of the page. Since `P8-10`
  the market page sends no poll while its live update stream is open, and the stream's heartbeat
  records no connection, so a visible market page with an open stream keeps `last_seen_at` fresh
  only when an event makes it load. Tests: the fixed journal set of
  `routes/away-summary.routes.test.ts` (every kind, both edges of the period, another player's
  entries, a closed and an open contract, shown once, a second absence, a stale seen mark, and the
  settle on read), `infra/player-connections.test.ts` (when a return is recorded),
  `infra/contract.repository.test.ts`, `env-schema.test.ts`, and the web model and dialog tests.
- **Files:** `services/journal.service.ts` (aggregate query), `routes/journal.routes.ts`,
  `infra/player-connections.ts`, `infra/contract.repository.ts`, migration `0026`,
  `packages/contracts/src/journal.ts`, `components/station/AwaySummaryDialog.tsx` in the web shell.
- **Acceptance:** Tests with a fixed journal set. Shown once per return.
- **Depends on:** P6-05, P5-09. **Lane:** A.

### P8-03 Web resilience and accessibility

- **Scope:** Error boundaries per route, consistent loading and empty states, keyboard access to
  panels and forms, readable contrast, and a layout that works on a laptop and a tablet.
- **Files:** `apps/web/src/App.tsx`, `components/*`, panels.
- **Acceptance:** Automated axe checks on each page in component tests. Manual checklist recorded
  in the PR.
- **As built:** every shell page is an entry of `SHELL_PAGES` in `App.tsx` and renders inside its
  own `RouteErrorBoundary`, which shows a fallback with "Try again" and a link to the station while
  the shell keeps working, and clears the error when the path changes; `AppErrorBoundary` around
  the app offers a reload. Requests show `LoadingState` (a status), `ErrorState` (an alert with a
  retry) or `EmptyState` (`components/feedback/StateMessages.tsx`) on every page and panel, and the
  session bootstrap shows a status line instead of a blank page. Keyboard access: `useDialogFocus`
  gives a dialog the focus when it opens, keeps Tab inside, closes it on Escape and gives the focus
  back, also after the focused control left the page and the focus fell on the body. It serves the "While you were away" dialog (the Escape and focus trap that the review of
  `P8-02` asked for), the menu drawer of the shell below `lg`, and `SidePanel`, the details panel
  that the map and the station now share, with a Close button. Since a canvas cannot take the
  keyboard, each canvas page has a folded list of its elements as buttons
  (`CanvasElementList`) that opens their panels. Contrast: a test reads the Tailwind colour classes
  of the sources and checks WCAG AA (4.5:1) for every text colour on the lightest surface and for
  every text on the background set with it; the primary button failed at 2.3:1 and became
  teal-700 to cyan-800, the `slate-500` and `slate-600` texts became `slate-400`, and a sky focus
  ring replaces the browser default. Layout: the market keeps two columns only from `2xl`, since
  its table scrolled sideways at 1280 pixels, and the chips of the canvas pages start under the
  Menu button below `lg`. The axe checks run through `src/test/axe.ts` (`axe-core`, with the
  `color-contrast` and `region` rules off in jsdom) in at least one test of each page: login,
  account, station, map, journal, market, contracts and leaderboard. No pull request was opened by
  the item, so the manual checklist is recorded in `docs/web_architecture.md`, section 15.2, with
  the part that was run in headless Chrome at 1366x768, 1280x800, 1024x768 and 768x1024.
  `docs/web_architecture.md` (sections 2, 3, 4.2, 5, 6.1, 6.6, 9.3, 9.4, 10, 10.1, 11, 15.2 and 16),
  `docs/architecture.md` (section 3.1) and `AGENT.md` describe it.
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
- **As built:** the offset is `createOffsetClock` of `apps/api/src/clock.ts`, a clock over the
  system clock whose offset only grows. With `TEST_CLOCK_ENABLED=true`, `createAppServices` gives
  it to the services as `clock` and as `testClock`, and `registerApiRoutes` registers
  `POST /v1/test/clock/advance` (`routes/test-clock.routes.ts`, body `{ "seconds": n }`, one
  second to one week). Its contract is `testRoutes` of `@beltwork/contracts`, outside `apiRoutes`,
  since no other API serves it. The environment schema refuses the flag in production and unless
  `RUN_WORKER_IN_PROCESS` resolves to `true`, and the worker refuses to start with it. The `e2e`
  profile of `docker-compose.yml` runs as its own Compose project (`beltwork-e2e`, started by
  `npm run e2e:stack`), beside the local stack: `e2e-postgres` keeps its data in memory, so every
  stack starts from an empty database; `e2e-migrate` and `e2e-bootstrap` are the `migrate` and
  `bootstrap` one-shots of `P0-11` on that database; `e2e-api` runs with `NODE_ENV=development`
  (the flag is refused in production), the test clock, the agent in its process and a poll every
  second, and no worker; `e2e-web` is the web app built against it. The suite is the `e2e`
  workspace (`@playwright/test`): one spec, `e2e/tests/golden-path.spec.ts`, which starts as a
  guest, scans the nearest asteroid and sends a rig from the map, builds life support and the
  radiators while it flies, mines until the station can pay for the refinery, the Trade Dock and
  one cycle of metal plates, builds both, refines one batch, sells the plates at a hub from the
  market page, and checks the credits in the header and the objectives of the guided first
  session (`P8-01`) that the path completes. It clicks the canvases where the pages draw, with
  the pages' own camera functions, which moved to import-free modules for it
  (`pages/map/render/mapCamera.ts`, `getCoveringView` in `pages/station/slotLayout.ts`). It
  reads the API only to choose (the nearest asteroid, whether the station can pay, a hub that
  buys the plates) and to move the
  clock, in steps until the awaited change is there. The CI job `End-to-end` installs Chromium,
  starts the stack, runs the suite, and on a failure prints the logs and uploads the Playwright
  report. Locally the golden path takes about ten seconds against a running stack and passed
  every one of repeated runs; building the images takes most of the job's time. `P8-07` later
  replaced the `e2e` profile with the production stack of `deploy/` and the changes of
  `deploy/compose.e2e.yml`, with the same test clock, agent and empty database (see its
  "As built").
- **Depends on:** P7-04, P0-11. **Lane:** C.

### P8-05 Observability

- **Scope:** Request ids in logs, structured event logs, and a metrics endpoint with event lag,
  failed events, settle duration, trade throughput, the money supply and the faucet and sink
  totals per entry kind (the query of `P6-02`). `/ready` also checks the migration version.
- **Files:** `server.ts`, `routes/health.routes.ts`, worker, `README.md`.
- **Acceptance:** Tests for the readiness cases. Metrics are documented.
- **Depends on:** P1-08. **Lane:** D.
- **As built:** it landed before Phases 1 to 6 were complete, so it measures what exists. Every
  request gets an id (`http/request-observability.ts`): the `X-Request-Id` it sent when that is
  safe (1 to 128 letters, digits, `-`, `_`, `.` or `:`), a new UUID otherwise, logged as `reqId`
  and sent back as `X-Request-Id`. `GET /metrics` serves a small dependency-free registry
  (`observability/`) in the Prometheus text format, behind `METRICS_TOKEN` (required in
  production, at least 32 characters; network isolation is added by the deployment, not chosen
  instead); the worker serves its own on `WORKER_METRICS_PORT`. No label holds a value a client
  chose. The
  metrics are HTTP requests and durations, domain event runs by type and result with their
  duration and start lag, the event backlog read from the database by the API only (due events,
  the age of the oldest one, which is the event lag, and parked events, which are the failed
  events), pool connections and process memory. The processor logs `domain_event_processed` with
  its lag and duration. `/ready` compares the latest migration of the journal with
  `drizzle.__drizzle_migrations` and its `503` body names the reason (`database_unreachable`,
  `migrations_pending`, `check_failed`). The settle duration, the money supply, the faucet and
  sink totals and the trade throughput were not measured then: `P1-07b`, `P6-02` and `P6-05` add
  them, since the code they measure did not exist. `P6-02` has added the money supply and the
  credits per entry kind, and `P6-05` the trade throughput. A review finding is fixed with it: a database
  connection lost outside a query (a PostgreSQL restart) crashed the API and the worker, and
  `handlePoolErrors` (`db/client.ts`) now logs it and lets the pool reconnect. The metrics are
  listed in `docs/architecture.md`, section 4.14.

### P8-06 Security pass

- **Scope:** Security headers, origin check on state-changing routes, session rotation on login
  and upgrade, cleanup of abandoned guests, password rules, rate limits on all write routes, and
  `npm audit` in CI.
- **Files:** `server.ts`, `services/auth.service.ts`, `services/session.service.ts`, CI workflow.
- **Acceptance:** Tests for each control. A short `docs/security.md` lists threats and controls.
- **Depends on:** P0-11. **Lane:** D.
- **As built:** the controls live in other files than the list above. The security headers and the
  origin check are an `onRequest` hook of `http/security.ts`, registered by `registerHttpPlugins`
  (`http/plugins.ts`); a refused origin answers the new request-level code `403 origin_not_allowed`.
  The nginx image sends headers of its own (`apps/web/security-headers.conf`), with a
  Content-Security-Policy that leaves scripts, styles and connections to `P8-07`. Session rotation
  is in `routes/auth.routes.ts` and `services/session.service.ts` (`replaceSession`,
  `revokeSessionByToken`). The password rules are `newPasswordSchema` of `packages/contracts`
  (8 to 128 characters), and a sign-in without an account still hashes the password
  (`verifySignInPassword`). Every state-changing route now names a rate-limit budget: a third
  budget, `write` (`WRITE_RATE_LIMIT_MAX`, default 300 per minute), covers the commands that had
  none. Abandoned guests are deleted by the world-scoped event `world.guests.cleanup.v1`
  (`services/guest-cleanup.service.ts`), scheduled by the world bootstrap. CI runs
  `npm run audit:deps`. The pass also fixed a `500` on a cookie with an invalid percent-encoding.
  `docs/security.md` lists the threats, the controls and the risks left open for the owner.

### P8-07 Deployment

- **Scope:** A documented production setup (API, worker, static web, Postgres), migrations and the
  idempotent world bootstrap on every release, a release workflow that builds images from a tag,
  and a backup note. From this item on, migrations preserve player data (section 3.8).
- **Files:** `.github/workflows/release.yml`, deployment files, `docs/deployment.md`.
- **Acceptance:** A tagged release produces images. The deployed stack passes the end-to-end spec.
- **Depends on:** P8-05, P8-04. **Lane:** E.
- **As built:** the owner has not chosen a host or a domain, so the setup needs only a Linux host
  with Docker. `deploy/compose.yml` runs the images of a release (`BELTWORK_VERSION`): `postgres`
  in a named volume, the one-shot `migrate` and `bootstrap`, `api`, `worker`, `web`, and `proxy`,
  a Caddy that obtains the TLS certificate of `BELTWORK_DOMAIN`, routes `/v1/*` to the API and the
  rest to the web app (`deploy/Caddyfile`), and is the only service that publishes ports. The web
  app and the API therefore share one origin: the release builds the web image with an empty
  `VITE_API_URL`, which the client now reads as its own origin (`src/api/apiUrl.ts`), so one image
  runs on any domain. `/health`, `/ready` and `/metrics` are not routed outside. The API trusts the
  private addresses of the Compose network (`TRUST_PROXY=uniquelocal`), since Caddy replaces any
  `X-Forwarded-For` a client sends. The Content-Security-Policy that `P8-06` left open is a Vite
  plugin (`apps/web/build/contentSecurityPolicy.ts`) that writes a `<meta>` policy into
  `index.html` from the build's own `VITE_*` values: the page's origin, the API's origin when it is
  another one, and Google Identity Services only with a client id; the nginx header keeps
  `frame-ancestors`. `.github/workflows/release.yml` builds both images on a
  `v<major>.<minor>.<patch>` tag (no other shape of tag starts it), runs the golden path against
  the end-to-end stack on those exact images, and only then pushes them to
  `ghcr.io/<owner>/beltwork-api` and `beltwork-web` (tags `1.2.3`, `1.2`, `sha-<commit>`, no
  `latest`); "Run workflow" and pull requests that change the images or `deploy/` run it as a dry
  run that pushes nothing. The end-to-end stack is now this production stack with the changes of
  `deploy/compose.e2e.yml` (the test clock with `NODE_ENV=development`, the agent in the API process
  and no worker, plain HTTP on port 5174, the database in memory), which replaces the `e2e` profile
  of `docker-compose.yml` that `P8-04` added; the CI job `End-to-end` builds and runs it, and the
  golden path now also fails on any Content-Security-Policy violation. A release runs
  `docker compose run --rm bootstrap` before `up`, because `up` replaces the API and worker
  containers before the migration has run, and a failed migration would otherwise leave no API.
  `docs/deployment.md` describes the setup, the variables, the release steps, the rollback, the
  backups with `pg_dump` and `pg_restore`, and the rule that migrations preserve player data
  from now on (section 3.8).

### P8-08 Final balance pass and config freeze

- **Scope:** Starting from the reviewed first iteration of `P7-12` and `P7-13`, use the harness and scenarios to tune costs, cycle times, hub parameters and contract
  parameters (`base_budget_credits`, the seeds, the step bound, the Trade Dock gate and the edge
  margin of the cycler) toward the pacing targets: sessions of 5 to 15 minutes, a first upgrade and
  a first sale within the first session, the first weeks spent on station upgrades, and contracts
  that all active players together fill in most of a week. The price range (0.5 to 2 times the base
  value) and the target band are the owner's decisions and are not tuned here. No target expects a
  delivery from a new player. The seeds are set close to where the harness settles, so that a new
  world does not spend its first weeks correcting them. Hub parameters are changed while stocks
  exist, so every such change follows the rule of `P6-12`: the stocks stay as they are, and no stock
  is reset by hand. A contract that is open keeps the values it was created with, and a cycler under
  way keeps its path; new contract values apply from the next week, and the controller then
  continues from the last reward, moved into the new price range if needed. A template whose reward
  stays at a limit of its price range in the harness gets a new `base_budget_credits`. The owner
  decided that credits are for trading and are not a building cost (D8), and on 2026-12-15 that the
  target ratio of sinks to faucets, the floor under the commission and goods that only hubs sell
  are config values that the balancing pass decides (section 4). This item sets no target of its
  own: if `P7-12` set `sink_faucet_target`, it measures the ratio against it and tunes the existing
  values toward it (among them `min_commission_rate`, the spreads and the commodities with
  `hub_buys` false); if not, the ratio is a reported number. It writes down what the harness
  reports: the ratio with the hubs counted net as in `P7-06`, the growth of the money supply per
  daily active player and week, and the weekly budgets that bound it. If that growth proves to be a
  problem in play, it is a question for the owner and not a tuning step. This item tunes what
  exists and adds no new kind of sink.
- **Files:** `gameconfig/*.json`, scenario tests, `gameconfig/README.md`.
- **Acceptance:** All scenarios and the harness test pass. Targets and results are written down,
  among them the budget and the credits issued by contracts per daily active player and week, the
  reward and the fill time at which each template settled in the harness, the ratio of sinks to
  faucets (against `sink_faucet_target` when `P7-12` set one, and whether it was met) and the
  growth of the money supply as reported numbers, and the delivery trip time by station position.
  After the final config is deployed to a world with trades, every hub stock holds the same
  number of units as before and the price history before the change is unchanged.
- **Depends on:** P7-06, P8-01. **Lane:** F.
- **As built:** the pass changed two values and no rule or schema. `base_budget_credits` is now
  5,000,000 for `station_parts` and 3,100,000 for `rig_kits` (4,500,000 and 3,600,000 before), the
  same sum: with 500 units of each, the bots of the harness were paid 0.97 times the reference
  value for a rig kit and 0.79 times for a station part, and now 0.92 and 0.91 times with 10 daily
  active players and 1.19 and 1.18 times with 14. The target is a test on runs of the harness,
  `packages/domain/test/harness/tuning.test.ts`, which the budgets of before the pass miss.
  Every other value was measured and kept, each with its figures in `gameconfig/README.md`
  ("Final balance pass"). The seeds stay at the reference values, because where a reward settles
  is the budget divided by what the players deliver and so moves with the number of daily active
  players (0.63, 0.91 and 1.18 times the reference value with 7, 10 and 14 for the same bots); the
  scope's "close to where the harness settles" is met between the two player counts of the main
  run and not at one number. No reward stays at a limit of its range with 10 or 14 players, so no
  template needed another sum. A step bound of 1100 or 1150 does not make the reward settle
  sooner, and no edge margin from 0 to 450 brings a corner nearer to the cycler. The purchase caps
  of `P7-07` keep their values, frozen with two targets of `balance.test.ts`, because no bot of the
  harness reaches a cap. No hub parameter changed, so the last acceptance point holds without a
  `retune` row: the deployed stocks and the price history are untouched, and the tests of `P6-12`
  and `P6-16` already cover a changed config (`bootstrap-hubs.test.ts`, `contract-week.test.ts`).
  The reported numbers of the acceptance are in that section, before and after: per daily active
  player and week the budgets are 8,100,000 credits, the contracts issue 7,526,194 and the money
  supply grows by 7,737,520 in the main run; the ratio of sinks to faucets is 0 in every week
  against the 400 to 1000 of `sink_faucet_target`, which is not met; the reward does not settle
  inside its range, and a contract is filled on target in about 7 weeks of 26; and a delivery
  trip takes 9.3 minutes from the centre, 19.4 from the middle of an edge and 22.2 from a corner.
  Nine findings follow from rules and not from values, and the section lists each as a question
  for the owner (Q1 and Q3 of the review again, and Q4 to Q10): the hub markets fill and stay
  full, and the bots that sell stop mining in their second to fourth week because their storage
  is full of goods no hub buys; rigs at a mining speed of 100 would fit two trips in a session,
  but make that stop come sooner; the ratio of sinks to faucets cannot move while credits leave
  only at hubs that do not renew; the money supply grows with the budgets, which the price range
  ties to what is delivered; a group that holds back is paid 14,004 credits per unit against
  8,345; a station cannot discard goods; the weekly supply moves by more than the target band is
  wide; a corner's trip takes 2.2 to 2.4 times the centre's; and the shortest way to the gate
  takes 7.3 days. One of them is a limit of the harness as well: no bot buys inputs at a full
  hub, so the ratio and the full markets are measured without the buyers a real world would have.

### P8-09 Final documentation

- **Scope:** README with screenshots, an architecture diagram and a five-minute tour; an ADR
  index; `CONTRIBUTING.md`; final review of every file in `docs/` against the code; GDD marked
  with what the MVP implements.
- **Files:** `README.md`, `docs/**`, `AGENT.md`, `CONTRIBUTING.md`.
- **Acceptance:** A reader new to the project can run it, play the loop and find the reason for
  each major decision.
- **As built:** the root `README.md` is now the front door: what Beltwork is, screenshots, a
  five-minute tour of the play loop, a Mermaid diagram of the processes and packages, a table of the
  major decisions with their ADRs, and the quick start, followed by the reference sections it held
  before. The screenshots in `docs/images/` were taken from the local stack with the test clock of
  `P8-04`, after a guest had played the first session; the game's art is stored in Git LFS and the
  LFS server answered 404 for every object, so the canvas scenes and the icons show without their
  images (a question in section 16). The screenshots themselves are plain Git files, not LFS
  objects: the environment that took them could not reach the LFS server to upload them, and plain
  files render on GitHub whatever the state of that server. `CONTRIBUTING.md` gathers the setup, the
  checks, the database tests, the commit and pull request conventions and the migration rules of
  section 3.8. The ADR index (`docs/adr/README.md`) gains a table from each decision of section 4 to
  the record that holds its reason. The GDD marks, section by section, what the MVP implements.
  Every file of `docs/` was checked against the code (the paths, routes, tables, enums, environment
  variables, scripts and domain modules it names, and every sentence about work still to come) and
  corrected where it was no longer true, `AGENT.md` with it. `HANDOFF.md`, a note between two agents
  from the middle of the project, was removed: its open questions that still hold are in section 16
  below, and the rest is either done or already in this roadmap. Section 16 also points to the open
  risks of `docs/security.md` and the open questions of `docs/deployment.md`. Taking the screenshots
  showed one defect: the station and map canvases covered the credits and the status bar of the
  shell. It was fixed in a pull request of its own before this item merged.
- **Depends on:** all other items. **Lane:** F.

### P8-10 Optional: push updates with Server-Sent Events

- **Scope:** One SSE stream per session for journal entries and hub prices, fed by Postgres
  `LISTEN/NOTIFY`. The existing polling stays as the fallback. Cut this item if time is short.
- **Files:** new `routes/stream.routes.ts`, `useMarketFeed`, `JournalNotificationsProvider.tsx`.
- **Acceptance:** Tests for reconnect and fallback. An ADR records the choice (D12).
- **As built:** ADR-0014 records the choice and closes D12. The stream is one per visible tab of a
  session rather than one per session, since a session can have several tabs: `GET /v1/stream`
  (`apiRoutes.stream.open`, a route whose contract is the new `stream` kind), served by
  `routes/stream.routes.ts`. Its events say what changed and carry no game state: `journal` (rows
  were added to the player's journal) and `hub_prices` (with the ids of the hubs whose prices
  moved), with schemas in `packages/contracts/src/stream.ts`; the browser then loads through the
  routes it polled. `DrizzleStationJournal.append` and the three price-moving writes of
  `DrizzleHubRepository` send `pg_notify` on `beltwork_live_updates` in their transaction, so only
  committed writes are announced, whichever process wrote. Each API process listens on one
  dedicated connection, opened with the first stream (`infra/live-update-listener.ts`), and
  `LiveUpdateStreams` (`http/live-update-streams.ts`) pushes `journal` to the player's streams and
  `hub_prices` to all, merged over `STREAM_HUB_PRICES_INTERVAL_MS`. The controls of `P8-06` apply:
  the session cookie is authenticated at the opening and checked again at every heartbeat
  (`STREAM_HEARTBEAT_MS`), which closes a stream whose session ended or was replaced and records
  no connection of the player, so an open stream alone keeps nobody present for `P8-02` or active
  for D32 (ADR-0014, section 5); the origin
  check of state-changing requests also covers stream routes; a fourth rate-limit budget, `stream`
  (`STREAM_RATE_LIMIT_MAX`), counts the openings; `STREAM_MAX_PER_PLAYER` and `STREAM_MAX_TOTAL`
  bound the open streams, and a further one answers the new `429 stream_limit_reached`; the
  response carries the security headers. A lost listening connection closes every stream, and the
  server ends them before it closes; the listener probes its connection every 30 seconds
  (`LIVE_UPDATE_LISTENER_PROBE_MS`), so that one that died without a word is lost too. In the web app, `LiveUpdatesProvider` (`features/liveUpdates`)
  holds one `EventSource` while the page is visible and opens a refused stream again after a
  back-off (`LIVE_UPDATES_RETRY_DELAYS_MS`); the new hook `useLiveFeed` stops the polls of
  `useMarketFeed` while the stream is open, loads once when it opens and at each `hub_prices` or
  `journal` event, and polls again whenever it is not open; `JournalNotificationsProvider` loads the
  new entries at each `journal` event. The contracts page still polls. Tests: reconnect and fallback
  in `LiveUpdatesProvider.test.tsx` and `useMarketFeed.test.tsx`, and on the server in
  `routes/stream.routes.test.ts` (a lost `LISTEN` connection, a stream opened again, logout,
  limits, shutdown) and `infra/live-update-listener.test.ts`; the unit tests of
  `live-update-streams.test.ts`, `security.test.ts`, `rate-limit.test.ts` and the contract tests
  cover the rest. `docs/route.md` (sections 1.2, 1.15 and 3), `docs/architecture.md` (sections 1,
  2, 3.5, 4.1, 4.7 and 4.21), `docs/web_architecture.md` (sections 3, 5, 7.3, 7.6, 7.11, 8.3 and
  15.1), `docs/security.md`, `AGENT.md` and a note in ADR-0001 describe it.
- **Depends on:** P7-04. **Lane:** G.

## 15. Post-MVP and Out of Scope

Not in the MVP. Listed so that scope questions have a written answer.

| Topic                                          | Why it waits                                                                                                                                                                                                                      |
| ---------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Combat, sabotage, theft, any PvP loss          | Excluded by the GDD for good, not only for the MVP.                                                                                                                                                                               |
| Accumulating heat with factory shutdown        | Option (b) of D6. Possible later on the same kernel.                                                                                                                                                                              |
| Rig wear and rig tiers                         | GDD section 5.1. Needs a maintenance loop that the MVP does not have.                                                                                                                                                             |
| Crew mood                                      | Named in GDD section 6.1 with no rules yet.                                                                                                                                                                                       |
| Automation rules and priorities                | GDD pillar 2.2 and progression track. The MVP has one blueprint per factory and no rule editor.                                                                                                                                   |
| Trade between players                          | D9: all MVP trade is with NPC hubs. An order book, contracts between players or direct deals need escrow, delivery into another station and abuse guards that the hub design avoids.                                              |
| Alliances and shared freight                   | Needs trade between players first.                                                                                                                                                                                                |
| Standing orders and trade automation           | Recurring trips, price alerts, multi-hub routes and trade bots. GDD pillar 2.2.                                                                                                                                                   |
| Recalling a freighter                          | D20, decided by the owner: a committed trip is final.                                                                                                                                                                             |
| Hubs that open, close or move; price events    | Hubs are fixed config in the MVP. World events on prices need a season of data.                                                                                                                                                   |
| Perks for top contract contributors            | D25, decided by the owner: beyond the MVP. The MVP keeps the final leaderboard of every contract, the data perks need. Standings over several weeks wait with them.                                                               |
| Limits, tiers or thresholds on a contract      | D28, decided by the owner: the MVP has only the leaderboard. A cap per player or reward tiers can be added with the perks, once the boards of several weeks show whether a few stations dominate.                                 |
| Further credit sinks                           | D8: credits are for trading, and no building costs credits. A commission floor, goods that only hubs sell and a target ratio of sinks to faucets are config values that the balancing pass (`P7-12`) decides (owner, 2026-12-15). |
| More cyclers, other paths, trade at the cycler | D31: one cycler per week on a straight path, which takes deliveries only. A cycler per issuer, a curved or orbital path, a cycler that stops, and selling or buying at the cycler wait for what play shows.                       |
| Reputation and station identity                | GDD section 9. Needs a season of market data to mean anything.                                                                                                                                                                    |
| Multiple stations per player, expansion        | Changes the one-station assumption in schema and UI.                                                                                                                                                                              |
| Research or technology tree                    | GDD section 7.6 lists it as a post-MVP purpose for resources.                                                                                                                                                                     |
| Seasons, universe resets, several universes    | Operations features for a live game.                                                                                                                                                                                              |
| Premium currency or any monetisation           | Excluded by D8.                                                                                                                                                                                                                   |
| Chat and social features                       | Moderation cost.                                                                                                                                                                                                                  |
| Email or browser push notifications            | Polling, the live update stream and the away summary cover the MVP.                                                                                                                                                               |
| Mobile-first layout or native apps             | The canvas scenes target desktop and tablet.                                                                                                                                                                                      |
| Localisation                                   | English only.                                                                                                                                                                                                                     |
| Redis, message brokers, read replicas          | Postgres is enough at MVP scale.                                                                                                                                                                                                  |
| Admin console and live balancing tools         | Config changes ship through pull requests.                                                                                                                                                                                        |
| Animated or generated art beyond icons         | The asset scripts stay as they are.                                                                                                                                                                                               |

## 16. Open Questions for the Owner

The MVP is built with a recommended answer for each of these, so none of them blocks play. They
are gathered here so that the owner can answer them in one place. Each names where its detail
lives.

### 16.1 Records that await acceptance

1. **ADR-0012, net worth leaderboard (`P7-08`), status Proposed.** Accept it, and say whether a
   net worth board belongs in the MVP at all: MVP criterion 21 names only the contract
   leaderboards. Two consequences of the record need the owner's view. Net worth counts goods at
   their base value, so buying below it raises a player's net worth (water at Tranquility Relay was
   asked about 84 against a base value of 100 when the board was built). And the board counts each
   station as it was last settled, so a station whose owner is away can show factory output up to
   about twelve hours late; the alternative, simulating every station at each refresh, is rejected
   in the record for its cost. On 2026-12-17 the owner approved storing the net worth of each
   station, written by the settle, in place of the computation on read; the record was revised to
   that design and stays Proposed.
2. **ADR-0013, market abuse guards (`P7-07`).** Decided on 2026-12-17: the owner removed the caps
   per line and per player (`max_trade_ratio`, `max_player_buy_ratio`, `buy_window_hours`) and
   accepted the amended record. The limits of the market come from the price curve and the
   freighters' cargo, number and travel time.
3. **ADR-0014, live updates over Server-Sent Events (`P8-10`), status Proposed.** Accept the stream
   as the transport of D12, with polling kept as its fallback.

### 16.2 Balance

1. **The ten questions of the balancing passes.** `gameconfig/README.md` lists them as Q1 to Q10
   ("Questions for the owner" of the review of `P7-12`, and "Findings that no value can fix" of
   `P8-08`): whether hub stock should return towards its target (D21), whether the station scan
   guarantee should be on (`map.json`, `station_scan_guarantee`, off today), whether a session
   should hold two rig trips, the ratio of sinks to faucets that stays at 0 against
   `sink_faucet_target`, the growth of the money supply, contractors that hold back as a group, a
   storage full of goods that no hub buys, a reward that does not settle in its price range, the
   corner stations' longer trips to the cycler, and the week it takes to reach the contract gate.
2. **Contract budgets per template or together.** Each template has its own
   `base_budget_credits` (`contracts.json`), so the station parts and the rig kits are sized and
   paid apart; the two together pay 8,100,000 credits per daily active player and week. The
   balancing pass recommends keeping a budget per template; the alternative is one budget shared
   by both contracts.
3. **The hold of a station condition.** A blocked factory job that clears and comes back within
   30 minutes continues the same condition record and its journal warning (`P4-07`). The 30 minutes
   are `STATION_CONDITION_HOLD_MS` in `packages/domain/src/station/conditions.ts`, a constant in
   code. Should it move to the config, as the rule "no game number lives in code" asks?

### 16.3 Player experience

1. **The slowdown of a running factory cycle.** The factory panel and the snapshot describe the
   station's efficiency now, which is the speed of the next cycle (`slowdown_reason`, ADR-0007,
   section 7). A cycle that started at full speed keeps its duration, so the panel can say "not at
   full speed" while the running cycle is at full speed. Showing the speed of the running cycle
   means storing its factor or reason with the cycle.
2. **Smaller points raised in reviews.** Cancelling a construction or an upgrade asks for no
   confirmation (the refund is full). The "Sell" shortcut of the storage panel picks the hub with
   the highest bid and ignores the distance. The shell reloads the wallet at every reload of the
   station snapshot, one small request per factory cycle; carrying the balances in the snapshot
   would remove it. The contract leaderboard pages with an offset cursor, which can shift by a row
   while the contract is open. The delivery quote does not check the freighters, the cargo or the
   inventory; the commit does (`docs/route.md`, "Delivery Quote"). On a short window (a phone in
   landscape) the station and map canvases get only the height left under the credits and the
   status bar, about 130 pixels; a minimum height would make the window scroll instead. The wheel
   handler of the canvases calls `preventDefault()` on React's passive listener, which does
   nothing and logs a console error, harmless while those pages cannot scroll. `main` is
   `h-screen`, so a page taller than the window shows the page background below the first screen.

### 16.4 Engineering follow-ups

These are known limits that no item of the roadmap covers. None of them is a design question, but
each needs the owner's choice of whether and when to fix it.

1. **The game art is missing from the Git LFS server.** Every image under `apps/web/public/assets/`
   is stored with Git LFS (`AGENT.md`, "Git LFS Asset Policy"), and on 2026-12-16 the LFS server of
   the repository answered 404 for all 36 objects, so a clone gets text pointers instead of images
   and the station and map canvases draw without their art. Where Git LFS is installed, the clone
   fails at checkout ("smudge filter lfs failed") unless it is made with `GIT_LFS_SKIP_SMUDGE=1`,
   as the quick start of `README.md` says; that note and the one in `CONTRIBUTING.md` should be
   removed once the art is back. The objects need to be pushed
   again from a machine that has them (`git lfs push --all origin`). The agent environment of
   `P8-09` could not reach the LFS host (`lfs.github.com`), so an image committed under LFS from
   such an environment is missing in the same way. The screenshots of the `README.md` were taken
   without the art, are stored as plain Git files for that reason, and should be taken again once
   the art is back.
2. **A far-future wake instant.** `DrizzleStationWakeSchedule.schedule`
   (`apps/api/src/infra/station-wake-schedule.ts`) builds `new Date(dueAt)` with no bound. A wake
   instant beyond the range of a date (a very large water stock, for example) may fail the way
   `dry_at` did before `toDryAt` sent `null` past that range. It is not tested.
3. **The simulation benchmark is not a gate.** `npm run bench -w @beltwork/domain` measures 30 days
   of simulation against a limit of 50 ms. It is not part of `npm run check`, and it misses the
   limit on a loaded machine.
4. **Two creations of adjacent contract weeks at once.** The creation of a week locks the week
   before it (`ensureContractWeekInTransaction`), so two callers of the same week cannot both
   create it. Two callers that create two adjacent weeks at the same time, which only clock skew
   across a week boundary could cause, can in principle both succeed. Closing it needs one lock for
   every creation, a new step in the lock order of ADR-0003.
5. **The web bundle is above 500 kB.** `npm run build` prints Vite's warning about a chunk larger
   than 500 kB. Splitting the routes into lazy chunks would remove it.
6. **The web lint has no type-aware rules.** `apps/web` uses `typescript-eslint` recommended
   without type information (`docs/style-guide.md`), while the API, the packages and `e2e` use the
   type-checked rules.

### 16.5 Security

`docs/security.md` ("Known risks not handled yet") lists the risks that each need a product
decision: sessions that are never extended, a password change that does not ask for the current
password, emails that are not verified, `409 email_already_used` telling whether an email has an
account, a Google link that can half-succeed, rate limits kept in the memory of one API process,
free-text display names on the leaderboards, and the origin check that lets a request without
`Origin` through.

### 16.6 Deployment

`docs/deployment.md` ("Open questions for the owner") lists the choices the production setup waits
for: the host and the domain, a database in a container or a managed PostgreSQL, the visibility
of the images on ghcr.io, where backups go and how long they are kept, and the Google client id of
the chosen domain.
