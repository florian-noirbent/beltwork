# Beltwork Architecture (Current Implementation)

This document reflects the currently implemented web + API behavior in this repository.

The reasons behind the main design choices are recorded as Architecture Decision Records in
[`docs/adr/`](adr/README.md).

## 1. Goals and Constraints

### Goals

- Playable station and map loop with authentication and persistent state.
- Server-authoritative snapshots for station and map.
- Simple, testable architecture for iterative feature delivery.

### Current Constraints

- No WebSocket. The API pushes two events over one Server-Sent Events stream per visible tab
  (section 4.21): a notice that the player's journal grew, whose entries the browser reads through
  the route, and each message of the world chat.
- API is authoritative; frontend refreshes by query/mutation responses.
- Building construction and upgrade take the cost and the time of the level they reach from the
  config, and need the building's prerequisites and a free construction queue; an upgrade also
  stops at the building's `max_level` (section 4.4). The first settle of the station at or after
  the finish of either completes it (section 6).
- Factory production: the domain runs factory cycles in the station simulation (section 4.12),
  the station repository stores each building's job in `factory_jobs` (section 4.13), the
  production routes start and stop a job (section 4.4a), and the factory panel of the web client
  calls them (roadmap item `P3-06`; `docs/web_architecture.md`, section 11.3).

## 2. Runtime Components

- `apps/web`: React + TypeScript SPA.
- `apps/api`: Fastify + TypeScript API. Its workspace builds three long-running processes from the
  same code and the same environment (section 4.7):
  - the API (`src/index.ts`, `npm run dev:api`, `node apps/api/dist/index.js`), which answers
    HTTP and pushes live updates to the browsers over Server-Sent Events (section 4.21);
  - the worker (`src/worker.ts`, `npm run dev:worker`, `node apps/api/dist/worker.js`), which runs
    the domain event agent alone (section 4.10) and opens no port, except its metrics server when
    `WORKER_METRICS_PORT` is set (section 4.14);
  - the bots (`src/bots.ts`, `npm run dev:bots`, `node apps/api/dist/bots.js`), which play the bot
    players through the API's own server without listening, and open no port except their operator
    console when `BOTS_CONSOLE_PORT` is set (section 4.23). The game runs without this process.

  The agent runs in the worker, in the API, or in both. The API starts its own agent only when
  `RUN_WORKER_IN_PROCESS` is `true`, the default in development, so `npm run dev:api` alone still
  wakes stations on time and advances mining. Test and production default to `false`, where a separate
  worker runs it. Any number of agents may run at once: each event is claimed under its locks and
  runs once (section 4.10, "Claiming an event"). `src/worker.test.ts` starts two workers and an API
  with its agent on one database, lets all three race for the same 40 events, and checks that each
  ran once.

  The processes boot the same way (`src/process-lifecycle.ts`): `loadGameConfigOrExit` validates
  the game config and exits with code 1 and every issue on standard error before the API listens
  the agent polls or a bot plays; `createAppServices` (`src/app-services.ts`) builds the same service container.
  They shut down gracefully on SIGTERM (`docker stop`) or SIGINT (Ctrl+C) through
  `exitOnShutdownSignal`: the API ends its open live update streams, stops accepting connections
  and finishes the requests in progress (`server.close()`), the agent starts no new poll or event and finishes the event in
  progress, then the database pool closes and the process exits with code 0. A failure during the
  shutdown exits with code 1, and a second signal exits with code 1 at once. The log lines are
  `shutdown_started`, `shutdown_completed`, `shutdown_failed` and `shutdown_forced`. The worker logs
  with pino and the same serializers as the API's Fastify logger. All call `handlePoolErrors`
  (`src/db/client.ts`) at start, so a database connection lost outside a query (a PostgreSQL
  restart) is logged and does not end the process (section 4.14).

- `packages/game-config` (`@beltwork/game-config`): Zod schemas, the typed `GameCatalog`,
  cross-file reference checks and the loader for `gameconfig/*.json`. Used by the API. It may
  import only `zod` and Node built-ins (enforced by ESLint) and holds no game rules. The reference
  rules are in `src/rules/`, one module per subject, and `src/references.ts` lists them in the order
  they run.
- `packages/bots` (`@beltwork/bots`): how a bot player behaves: its prompts, its strategy and the
  rules that play it. It has no I/O: the bots process gives it the game API, the language model, the
  clock and the recorder through the ports of `src/ports.ts` (section 4.23).
- `packages/contracts` (`@beltwork/contracts`): Zod schemas and inferred types for every HTTP
  request, response and error body, and one contract per route (`apiRoutes`). Used by the API, which
  validates requests and types responses with them, and by the web client, which parses every
  response with them. It may import only `zod` (enforced by
  ESLint) and holds no logic beyond wire decoding: the transforms and refinements a schema needs
  to turn raw JSON, path or query values into typed values (such as the comma-separated journal
  filters).
- `postgres`: persistent storage for game/auth state.

Docker Compose runs them as six services (section 4.9): `postgres`, the one-shot `migrate` and
`bootstrap` commands of the API image, `api`, `worker` (the same image), and `web`, the static
build served by nginx. The production stack (`deploy/compose.yml`, `docs/deployment.md`) adds a
seventh, `proxy`, which terminates TLS and serves the web app and the API on one origin. Both have
an optional service more, `bots` (the API image again), behind the Compose profile of that name.

## 3. Frontend Architecture

### 3.1 Authenticated Shell and Routes

Authenticated routes are mounted under one shell (`StationLayout` + `StationProvider` + `WalletProvider` + journal notification provider + `ShopProvider`). The shell header shows the player's credits and credits in transit (`P7-05`), and its sidebar the objectives of the guided first session (`P8-01`, section 4.20). Inside the shell, `CatalogProvider` loads the game catalog (`GET /v1/catalog`) and renders the page only once it is ready, with a retry when the request fails:

- `/station`: station canvas home
- `/store`: the free daily gift, and the VIP subscription and deals, paid in the game with Stripe's embedded form
- `/journal`: player journal history
- `/map`: map canvas
- `/market`: hub market and trip builder (`?hub=<id>` opens one hub, `?sell=<resourceId>` opens a
  sale of one resource; `docs/web_architecture.md`, sections 6.4 and 9.6)
- `/contracts`: the player's reputation, the delivery contract of the week and the form that sends a
  delivery (the navigation entry appears only at the Trade Dock gate; `docs/web_architecture.md`,
  sections 6.7 and 9.8)
- `/leaderboard`: leaderboard of all players, and with `?view=contracts` the boards of the contracts of a
  week (`docs/web_architecture.md`, sections 6.5 and 9.7)
- `/account`: account settings

Unauthenticated routes:

- `/`: the landing page, which presents the game (`docs/web_architecture.md`, section 9.1)
- `/login`

Additional behavior:

- `/` redirects to `/station` when authenticated. Any other path without a session redirects to
  `/login`.
- `/station/*` unknown subpaths render a station-area not-found view.
- After an absence, also one without any event, the shell shows a "While you were away" dialog until the player closes it (`AwaySummaryDialog`,
  `docs/web_architecture.md`, section 6.6).
- Every page renders inside its own error boundary, so a page that fails to render shows a
  fallback with a retry while the shell keeps working, and one boundary around the whole app offers
  a reload (`P8-03`). Pages show their requests with shared loading, error and empty states, the
  map and station panels and the dialogs work from the keyboard, and the component tests run axe on
  every page (`docs/web_architecture.md`, sections 10.1 and 15.2).
- Legacy prefixed/nested route variants are removed from the canonical route set.

### 3.2 Station Page

The station home is a canvas scene that fills the shell below the credits and the station status
bar:

- One isometric grid (`pages/station/slotLayout.ts`, a true 30 degree grid like the building art)
  places everything: the platform, the slots, the elements of the outer ring and the ships
- Composed of separate images (`pages/station/stationArt.ts`, sources in `public/assets/station`):
  the platform, with its pads, pipes, containers and berths; each large element of the outer ring
  (control tower, radar dish, solar panels, crane, tanks, antenna); the ships
- Fixed slot layout: 10 slots, on the pads painted on the platform
- Camera interactions: pan/zoom with clamped boundaries to the scene; the first view shows the
  whole station
- Slot interactions:
  - hover/select by the pad's diamond, or by the building that stands in front of it
  - selected slot opens right-side panel
  - the button in the corner turns the swap mode on, with a yellow border around the scene: a
    building dragged to another slot moves there, and swaps places with what stands in it
- Rendering model:
  - a building stands on the middle of its pad and grows with its level, from half of the pad to
    all of it
  - space behind (stars, drifting asteroids), and the ships and lights in front, are layers that
    animate on their own; the mining rigs and freighters move at the times of the player's own
    trips (`docs/web_architecture.md`, section 13.3)

Panel system is generic:

- Core canvas logic is building-type agnostic.
- Panel registry maps building type -> panel component.
- Empty slot panel renders backend `buildable_buildings` and triggers build.

Implemented building panel coverage:

- `fusion_reactor`
- `life_support`
- `radiators`
- `mining_docks`
- `scanner_survey`
- `refinery`
- `assembler`
- `storage`
- unknown fallback panel

Panel actions:

- `Upgrade` on building panels (takes the cost and the time of the next level; the canvas draws
  its progress from the start and the finish). The panel shows the cost with the owned amounts,
  the duration and the unmet prerequisites of the next level, and enables the button only when
  nothing blocks the order; while the job runs it shows a countdown instead
  (`docs/web_architecture.md` section 11.2).
- `Go to Map` on scanner/mining docks panels.
- Mining docks panel lists the active mining operations, with their phase, live progress and
  cargo, when the current phase ends and when the rig is home, and a recall action, and shows the
  used, total and docked rigs.
- Storage panel shows station inventory, and discards goods from it.

### 3.3 Map Page

Map is a canvas that fills the shell below the credits and the station status bar, with entity
renderers and right-side panel:

- Camera pan/zoom is clamped to API world bounds.
- Background draws world border rectangle (no origin cross lines).
- Entities: stations, trading hubs and asteroids. A hub is drawn with the icon of its operator.
- The asteroid panel scans the asteroid (`POST /v1/asteroids/:id/scan`), sends a rig to it when
  a rig is free (`POST /v1/mining/operations`), and lists the player's operations on it with a
  recall action (`PATCH /v1/mining/operations/:operationId`). Following decision D18, it disables
  the scan without a scan area in the map snapshot (no built scanner) or when the asteroid has
  drifted out of range, and the launch until the player has scanned the asteroid, and says why. It
  also disables the launch without built docks, while every rig is out, and when the player's
  last scan found no units left, each with its reason, and previews the trip of a rig sent now:
  the haul per resource, the flight out, the mining, the flight home and the round trip, from
  `previewMiningTrip` of `@beltwork/domain` (roadmap item `P5-06`).
- The canvas draws the player's scan area (`scan_area` of `GET /v1/map`) as a disk around the
  station and rings the asteroids in range; the asteroid tooltip says whether it is in range.
- The map page computes where each asteroid has drifted to from the snapshot, every 5 seconds and with
  no request. A selected asteroid shows an arrow in its direction, longer the faster it drifts, with
  its speed.
- The canvas draws each active mining operation as an overlay between the station and its
  asteroid, positioned for the current time.
- The canvas draws the other players' rigs and freighters too (`GET /v1/map/ships`, read again every 20
  seconds while the map is open), with the same dashed route lines as the player's own but
  smaller and dimmer.
- The station of another player who waits for a help crate glows green, if its tier is not above the
  player's. Its panel sends the whole crate with one
  click (`POST /v1/help/requests/:id/send`).
- The hub panel shows the hub's operator, its commodities with bid and ask estimates, its
  distance and the round trip of a freighter, from `GET /v1/hubs`, and links to the trip builder
  of the hub (`/market?hub=<id>`); without a built Trade Dock it says that a trip needs one. The
  page loads the market feed of the market page for it when it opens, and draws the freighter of
  each trip to a hub like a rig, positioned for the current time from the trip's times (roadmap item `P7-09`).

### 3.4 Journal Page

Journal is a dedicated authenticated page that:

- fetches `GET /v1/journal/events`
- renders completed player-facing events with filters and cursor pagination; its type filters and
  entry labels come from the journal event type registry of `@beltwork/contracts`
- formats timestamps in the player browser locale/timezone
- derives white/blue/orange UI styling from backend importance values
- stays separate from shell-wide completion banners

### 3.5 Frontend State Model

State is managed through `StationProvider` / `useStationState`:

- Station snapshot (`/v1/station`) drives station inventory/buildings/buildables.
- The game catalog (`/v1/catalog`, `CatalogProvider` / `useCatalog`) gives the display names and
  icons of resources, building types and blueprints. It is loaded once per authenticated shell;
  the browser revalidates it with its `ETag` (section 4.6).
- Map snapshot (`/v1/map`) drives map entities and bounds.
- Station mutations (build, upgrade, discard, start and stop production, start mining, recall mining)
  replace the station state with the snapshot the API answers. A scan refreshes the map snapshot.
- When a building construction or upgrade, a mining phase or a factory cycle reaches its finish
  time, the hook reloads the station and map snapshots, and keeps reloading while that finish time
  (or a later one that is already past) is in the snapshot. A reload runs at once unless another
  one started less than a second before, in which case it waits for that second to pass
  (`docs/web_architecture.md` section 8.2).
- While a mining operation is active or a factory job runs, the components that show its progress
  advance it on a 250 ms clock of their own (`useNowMs`), outside the shared state.
- Successful shell refreshes, due-event refreshes, and station actions increment a shared refresh revision.
- Shell-wide completion banners poll the journal endpoint after those refreshes, and at each
  `journal` event of the live update stream, and show new journal entries for 8 seconds.
- The live update stream (`LiveUpdatesProvider`, section 4.21) is open while the page is visible.
  The market and contracts feeds neither follow it nor poll: they load when their page opens and
  when the player starts a new trip, and the contracts also after the player's own delivery
  (ADR-0014, section 6).

No `react-query` usage in the current implementation.

## 4. Backend Architecture

### 4.1 API Surface (Implemented)

Session/Auth:

- `GET /v1/session/bootstrap`
- `POST /v1/session/start-now`
- `POST /v1/auth/login`
- `POST /auth/login` (alias)
- `POST /v1/auth/google`
- `POST /v1/auth/apple`
- `POST /v1/auth/password-reset/request`
- `POST /v1/auth/password-reset`
- `POST /v1/settings/account`
- `POST /v1/settings/account/google-link`
- `POST /v1/settings/account/apple-link`
- `POST /v1/settings/account/delete`
- `POST /v1/session/logout`

Site (section 4.25):

- `GET /v1/site`
- `POST /v1/site/contact`

Station:

- `GET /v1/station`
- `POST /v1/station/buildings`
- `PATCH /v1/station/buildings/:buildingId`
- `POST /v1/station/inventory/discard`

Production:

- `PUT /v1/station/buildings/:buildingId/production`
- `DELETE /v1/station/buildings/:buildingId/production`

Journal:

- `GET /v1/journal/events`
- `GET /v1/journal/away-summary`
- `POST /v1/journal/away-summary/seen`

Map:

- `GET /v1/map`
- `GET /v1/map/ships`
- `GET /v1/stations/:id/profile`
- `POST /v1/asteroids/:id/scan`

Mining:

- `POST /v1/mining/operations`
- `PATCH /v1/mining/operations/:operationId`

Catalog:

- `GET /v1/catalog`

Wallet:

- `GET /v1/wallet`
- `GET /v1/wallet/entries`

Hubs:

- `GET /v1/hubs`
- `POST /v1/hubs/:hubId/quotes`
- `GET /v1/hubs/:hubId/commodities/:resource/history`

Trade:

- `POST /v1/trade/trips`
- `GET /v1/trade/trips`

Contracts:

- `GET /v1/contracts`
- `GET /v1/contracts/:contractId/leaderboard`
- `POST /v1/contracts/quotes`

Leaderboard:

- `GET /v1/leaderboard`

First session objectives:

- `GET /v1/objectives`

Live updates:

- `GET /v1/stream` (Server-Sent Events, section 4.21)

World chat (section 4.22):

- `GET /v1/chat/messages`
- `POST /v1/chat/messages`

Health:

- `GET /live`
- `GET /ready`
- `GET /metrics`

Current journal route behavior:

- optional filter query params: `date_range`, `importance`, `event_type`
- optional cursor query param: `cursor`
- newest-first paged response with `next_cursor`

The "While you were away" summary (roadmap item `P8-02`) adds up the journal of an absence.
`recordPlayerConnection` (section 4.18) records a return as `players.away_since`.
`getAwaySummaryForPlayer` (`services/journal.service.ts`) settles the station with the trigger
`read`, then, in one transaction, runs the SQL aggregates of `summariseJournalPeriod` over the
entries of the period and reads the contracts that closed in it from the contract rows
(`readClosedContractResults`, through `ContractRepository.listDeliveredContractsClosedIn` and
`findContribution`). `markAwaySummarySeen` clears `away_since` when it still holds the `since` the
client sent. `docs/route.md`, section 1.6, lists the fields.

### 4.2 HTTP Contracts

Every route has a contract in `@beltwork/contracts` (`apiRoutes`, grouped by area): its method,
path, the schemas of the inputs it reads (`params`, `query`, `body`) and the response schema of
each status code it sends. `docs/route.md` names the contract and schemas of every route.

- Registration: `registerApiRoutes` (`routes/index.ts`) calls one `register*Routes` per area.
  Each handler is registered with `registerContractRoute` (`http/contract-route.ts`), which takes
  the method and path from the contract and runs, in this order, before the handler:
  1. Session, for routes registered with `requireSession(services)` (`http/session.ts`): no
     valid session cookie throws `ApiError('unauthorized')` (`401`), before any input is read.
     The type of `registerContractRoute` only accepts this option on a contract that declares
     that response. The handler gets the session as `input.auth`, typed and never `null`. The
     lookup, `resolveAuth` (`services/auth.service.ts`), also records the request as a connection
     of its player, unless a page that nobody uses sent it (section 4.18).
  2. Input: `parseRouteInputs` (`http/validation.ts`) parses the inputs the contract declares, in
     the order `params`, `query`, `body`, and on a contract marked `idempotent`,
     `readIdempotencyKey` (`http/idempotency.ts`) then reads the `Idempotency-Key` header
     (section 4.17). Any failure throws `ApiError('invalid_payload')` (`400`) whose `details` are
     the Zod issues of every invalid input, in that order. Inputs the contract does not declare
     are not read.
- Handlers: `ContractRouteHandler<Route, Auth>` receives `(request, reply, input)`, where `input`
  holds the parsed `params`, `query` and `body` (`RouteInputs<Route>`), the session as
  `auth`, and, on an `idempotent` route, the request's key as `idempotency` (an
  `IdempotentRequest`, or `null` without the header; `undefined` on other routes). Its return type is the `200` body of the contract or a reply already sent:
  `reply.code(503).send(body)` only compiles with a body of the 503 schema, and returning an error
  body without its status does not compile (`http/contract-route.test.ts` holds
  `@ts-expect-error` cases for both). Handlers send errors by throwing an `ApiError`, not with
  `reply.code`; only the `503` of `/ready`, which is not the error envelope, the bodiless
  `304` of `/v1/catalog`, and the text `200` of `/metrics` (which sets its content type) use
  `reply`. Rules
  that span inputs and services (the email and password pair of account settings, journal cursor
  decoding) stay in the handler and throw `ApiError('invalid_payload')`.
- Authentication: there is no Fastify auth plugin decorating `request.auth`. A decorator would be
  typed once for the whole app (`ResolvedAuthSession | null`), so every handler would check for
  `null` again, and nothing would tie a protected route to a contract that declares `401`. The
  `authenticate` option of `registerContractRoute` gives each handler a non-null session typed
  for its route, and refuses routes whose contract lacks `401 unauthorized`. The one route that
  reads an optional session, `GET /v1/session/bootstrap`, calls `resolveAuth` itself, because
  reporting the session state is its job.
- Output: services return the contract types (`StationSnapshotResponse`, `MapSnapshotResponse`, `CatalogResponse`,
  `JournalEventsResponse`, `AuthProfile`). `types/api.ts` keeps only API-internal types (server
  options, `AppServices`, auth helpers). Responses are not validated at runtime.
- Errors: every error code is listed once in `API_ERROR_CODES` (`ApiErrorCode`), with its status
  in `API_ERROR_STATUS` (exhaustive at compile time), and route contracts pick the codes of each
  status from it. Services and routes throw `ApiError` (`errors/api-error.ts`) with a code, and
  never choose a status; `StationBuildError` and `MiningOperationError` are subclasses that
  narrow the codes of their commands, and `throwOnUniqueViolation` (`utils/postgres-errors.ts`)
  turns a unique violation into one. The codes no handler sends (`RESERVED_ERROR_CODES`) do not
  compile in an `ApiError`: those only the error handler sends (`not_found`, `payload_too_large`,
  `unsupported_media_type`, `request_timeout`, `request_header_too_large`, `internal_error`), and
  `rate_limited`, which the contracts of the rate-limited routes declare but only the rate-limit
  hook (`http/rate-limit.ts`) sends, and `origin_not_allowed` and `app_outdated`, which only
  `http/security.ts` sends; they all answer before the handler, through the error handler's send
  path (`sendErrorCode`). `registerContractRoute`
  rethrows an `ApiError` its route's contract does not declare as an `UndeclaredApiError`, which
  answers `500`, so a route never sends an undeclared error. `registerErrorHandler`
  (`http/error-handler.ts`, installed by `buildServer`, which also passes `sendErrorResponse` as
  Fastify's `frameworkErrors` and `answerClientError` as its `clientErrorHandler`) answers every
  error in the envelope: an `ApiError` with the status of its code, the Fastify errors a request
  can cause (malformed or empty JSON body, invalid URL, unsupported content type, body too large)
  with their code, a request the HTTP server cannot parse with `400`, `408` or `431`, an unknown
  route with `404 not_found`, and anything else with `500 internal_error` and no detail, after
  logging the error with the request id. It serializes the body itself, so a body JSON cannot
  carry answers `500` too. `docs/route.md` section 3 lists the table and the responses that are
  not the envelope.
- Error layering: `ApiError` belongs to the HTTP edge: its codes are the contract's, and it knows
  its status. Services still throw it. The rules of `packages/domain` throw `DomainError`, a pure
  error with a `code`, no status and no HTTP (section 4.12). `registerContractRoute` maps its code
  to an `ApiError` code at the HTTP edge; a domain code with no mapping answers
  `500 internal_error`.
- Logging: the logger's `err` serializer (`utils/log-serializers.ts`) is pino's, except that the
  parameters of a failed Drizzle query (`DrizzleQueryError`, in its message, stack and `params`,
  also as the `cause` of the logged error) are replaced with `params: [redacted]`: they can hold a
  password hash. The SQL text, with its placeholders, and PostgreSQL's own message and `detail`
  are kept; a unique violation's `detail` names the duplicated value (an email, for example).
- Contract test: `routes/contracts.test.ts` checks that the registered routes are exactly
  `apiRoutes`, then drives every route through `app.inject` and parses each real response with the
  schema of its status. Its last test fails when a declared response, one per status and error
  code, is never exercised, unless it is listed with the reason it cannot be produced over HTTP
  today (`UNREACHABLE_RESPONSES`). That test reads what the others
  recorded, so it skips itself, with a message, when another test of the file was filtered out or
  failed.
- Build: like `@beltwork/game-config`, the package exports its sources under the
  `@beltwork/source` condition (typecheck, Vitest, `tsx`) and its compiled `dist/` to Node. Both
  Docker images copy its manifest before `npm ci`; the API image builds it and copies its `dist/`.

### 4.3 Station Snapshot Contract

`GET /v1/station` (and the station build/upgrade, production and mining responses) returns
`stationSnapshotResponseSchema`:

- root `id`, `x`, `y`
- `inventory[]`
- `buildings[]` with `slot_index`, the start and finish of a running construction or upgrade,
  `factory_job` and `next_level`
- `buildable_buildings[]`
- `mining_rig_capacity`
- `docks_mining_rate_units_per_min`
- `mining_rig`, the docks' rig (cargo and flight speed), `null` without built docks
- `freighter_capacity`, the freighters the built Trade Dock can have out at once, `0` without one
- `active_mining_operations[]`, each with the `mining_rate_units_per_min` and the one-way
  `travel_ms` its launch fixed
- `construction_queue` and `mining_queue`, what waits and how much may wait
- `status`, the constraint figures of ADR-0007 (power, heat, storage, burned resources, dry life
  support, the efficiency factor and its slowdown reason, and the factory level life support
  allows)
- `next_change_at`, the instant of the station's next change without a command (`nextChangeAt`),
  `null` when there is none or when it is past the year 9999

Placement is read from `station_buildings.slot_index`; there is no `stations.building_layout` in current contract.

How the snapshot is built (`getStationSnapshotForPlayer`, `services/station.service.ts`). A read is
a settle with no command (section 6), so it runs in one transaction that holds the station lock and
may write:

1. `settleStationOfPlayer` (`application/settle-station.ts`) finds the player's station, locks it,
   loads it, simulates it to the clock time and saves it, with the journal entries of what
   happened in between and the station's wake row (section 6). A command (build, upgrade, cancel, discard, start or
   stop production, mining launch or recall) answers with the same snapshot, built after its command in the same
   transaction.
2. `readActiveMiningOperations` takes the operations that have not completed from the settled
   aggregate, oldest first, and reads the player's latest scan of each asteroid in one query.
3. `toStationSnapshot` (`application/station-snapshot.ts`) maps the settled aggregate to the contract:
   inventory lines sorted by resource key in code unit order, buildings in slot order with
   `status` (`constructing` at level 0, `upgrading` or `idle`), `upgrade_started_at` and
   `upgrade_finish_at` from their running construction or upgrade, `factory_job` from their job
   (`toFactoryJobSnapshot`: the blueprint, `running`, `blocked` with its reason or `completed`, the
   batch target and the completed cycles, the start and finish of the cycle in progress, and,
   unless the job is completed, the station's `slowdown_reason`) and
   `next_level` (`toNextLevel`: the level after the current one with the cost, duration and unmet
   prerequisites of reaching it, read from the definitions of every building of the catalog, the
   constraint stats it changes (`buildingLevelEffects`) and, for a factory above the level that
   life support allows, that gate (`factoryLevelGate`); `null` at the building's `max_level` or for
   a type the catalog does not have), `mining_rig_capacity`
   from the level of the mining docks (0 without docks or while they are under construction),
   `docks_mining_rate_units_per_min`, the rig's mining speed times the docks' rate multiplier at
   their level (`null` without built docks; both read through `miningDocksCapacity`), and
   the buildable buildings the station does not have yet: the enabled buildings of the catalog, in
   config order, each with the cost, duration and unmet prerequisites of its construction
   (`constructionCost`, `constructionDurationMs` and `unmetLevelPrerequisites` of the domain), the
   `status` (`toStationStatus`) that `stationStatus` of the domain reads from the settled
   aggregate with the station rules, so the figures are the ones the simulation uses, and
   `next_change_at`, the next change that the settle computed (`SettledStation.nextChangeAt`),
   sent as `null` past the last instant a timestamp can name, as a `dry_at` of the status is.

`routes/station-snapshot.test.ts` pins the exact bytes of `GET /v1/station` for a fixed station,
recorded before the aggregate existed.

### 4.4 Station Build, Upgrade and Cancel Rules

Build (`POST /v1/station/buildings`), the construction rules of ADR-0005:

- input: `{ building_type, slot_index }`
- slot must be `1..10`
- the type must be a building of the catalog whose `enabled` flag is set
  (`400 unsupported_building_type`)
- only one building per type per station, built or under construction
  (`409 building_type_already_exists`)
- slot must be empty (`409 slot_occupied`)
- every prerequisite must be met; a building under construction counts as level 0
  (`409 prerequisite_not_met`)
- no construction or upgrade may run on the station (one job per station, decision D4,
  `409 construction_queue_full`)
- the inventory must hold the cost of level 1 (`409 insufficient_resources`); the cost holds
  resources only, never credits (decision D8)
- the cost leaves the inventory at once, and the building is added at level 0, `constructing`,
  with its construction in the building's one timer (`upgrade` in the aggregate,
  `upgrade_started_at` and `finish_at` in the row) and a finish `base_build_time_sec` after the
  order, rounded up to a whole second
- the first settle at or after the finish raises it to level 1, sets `status` to `idle` and writes
  a `station.building.construction.completed.v1` journal entry dated at the finish

Upgrade (`PATCH /v1/station/buildings/:buildingId` with `{ action: 'upgrade' }`), the same
construction rules for the level after the building's current one:

- the building must belong to the player's station (`404 building_not_found`); a disabled type
  may still be upgraded, since `enabled` only governs new buildings
- the building must run no job of its own: one under construction is refused with
  `409 building_under_construction`, one upgrading with `409 building_already_upgrading`
- the next level must not be above the building's `max_level` (`409 max_level_reached`)
- every prerequisite must be met, as for a build (`409 prerequisite_not_met`); levels never go
  down, so `unlock_prereqs` fails only when the config raised it after the building was built, and
  `upgrade_prereqs` adds what the next level requires
- the next level of a factory (a building that runs a blueprint) must not be above the level that
  life support allows (`409 life_support_level_too_low`, `P4-05`): the stat that
  `station_constraints.factory_gate_stat` names at the level of life support, rounded down, which
  is the level of life support today. The gate reads levels only, so dry life support still allows
  its level, and life support that is upgrading allows the level it has
- no construction or upgrade of another building may run on the station (decision D4,
  `409 construction_queue_full`)
- the inventory must hold the cost of the next level (`409 insufficient_resources`), never credits;
  from the `from_level` of each of the building's `level_extra_costs` on, that cost also holds
  the entry's resources, such as `station_parts` (`P3-09`), and a level that raises the stat of
  one of its `stat_increase_costs` holds that entry's resources, such as the `rig_kits` of a
  mining docks level that adds a rig slot (`P5-07`)
- the cost leaves the inventory at once, and the upgrade starts at the settle instant in the
  building's one timer and finishes the time of the next level later
  (`base * multiplier ^ (level - 1)`, rounded up, as for a build); the building keeps its level,
  and every stat of it, until then; the snapshot shows it as `upgrading` with its
  `upgrade_started_at` and `upgrade_finish_at`, and the station's wake row is due at the earliest
  running finish (section 6)
- the first settle at or after the finish (a read, a command or the wake event) raises the level
  by 1, clears `upgrade_started_at` and `finish_at`, sets `status` back to `idle` and writes a
  `station.building.upgrade.finalize.v1` journal entry dated at the finish; a construction or an
  upgrade that finished before the request is complete when the command checks the building, so
  it may be upgraded again at once

Queue: while a job runs, the order of a VIP is added to `waitingBuilds` of the aggregate instead of
being refused. `orderBuild` and `orderUpgrade` (`station/commands/order-construction.ts`) check it
against the planned levels, those that the running and waiting jobs lead to, and take the cost.
The upgrade completion term starts the next job at the finish of the one before it
(`startNextConstruction`), so the queue runs in the simulation and one late settle gives the same
station as one settle per finish. `startConstruction` is the only place that fixes the time of a job,
queued or not. A cancel is refused while the queue would not be sound without the job
(`isConstructionQueueSound`), and otherwise starts the next one. The cost of a waiting job counts in
the net worth as a building level does (`netWorthCalculator`).

Cancel (`PATCH /v1/station/buildings/:buildingId` with `{ action: 'cancel' }`) stops a running
construction or upgrade with a full refund:

- the building must belong to the player's station (`404 building_not_found`); a disabled type
  may still be cancelled
- the building must run a construction or an upgrade (`409 construction_not_running`); a job that
  finished before the request is complete when the command checks the building, so it is refused
  the same way and refunds nothing
- the cost of the level the job would have reached goes back to the inventory in full, whatever
  the storage use (ADR-0007, section 8); it is computed from the config with the same rule as the
  debit, so it equals the debit unless the config changed that level's cost in between
- a cancelled construction removes the building and its row, so its slot and its type are free; a
  cancelled upgrade clears `upgrade_started_at` and `finish_at`, sets `status` back to `idle` and
  keeps the level and the factory job
- the construction queue is free again, the settle runs the factory start pass, which the refund
  may unblock, and the station's wake row moves to its wake instant or is deleted (section 6)

The three are commands of the settle sequence (`buildCommand`, `upgradeCommand` and
`cancelCommand`, pure functions of the settled `StationState`): each runs a command of the domain
against the settled state, `buildStationBuilding`
(`packages/domain/src/station/commands/build.ts`), `upgradeStationBuilding`
(`packages/domain/src/station/commands/upgrade.ts`) or `cancelStationConstruction`
(`packages/domain/src/station/commands/cancel.ts`), which returns the new state or the first
refusal in the order of the lists above. The settle saves the new state; the service throws a
refusal as a `StationBuildError` with its code, and the transaction rolls back with the settle.
The build and upgrade commands share `resourceShortfall` and `debitCost`, and the cancel command
uses their inverse `refundCost` (`packages/domain/src/station/commands/cost.ts`). The new
building's id is a UUID chosen by the service. The route handler of the `PATCH` picks the upgrade
or the cancel service function from the body's `action`.

Discard (`POST /v1/station/inventory/discard`, `services/inventory.service.ts`) throws goods of the
inventory away for nothing:

- the station discards the smaller of the amount asked for and what it holds, since it may have
  burned or used some since the client read its snapshot; it is refused with
  `409 insufficient_inventory` only when it holds none
- the settle runs the factory start pass, which the freed storage may unblock
- the same transaction writes the journal row `station.inventory.discarded.v1`
  (`application/discard-journal.ts`), with the units that left

Concurrency safety:

- every request runs in one transaction that first takes the station lock (step 1 of the settle),
  so two builds, upgrades or cancels of one station run one after the other: the second sees the
  slot taken, the construction queue full, the inventory after the first debit, the building
  already upgrading, or the job already cancelled. Two builds or upgrades can therefore never spend
  the same resources, and two cancels never refund the same job twice.

### 4.4a Production Commands

Roadmap item `P3-04` built the commands of ADR-0006, section 7, on the settle sequence
(`services/production.service.ts`, `routes/production.routes.ts`, contract in `docs/route.md`
section 1.3a). Both are `StationCommand`s that call a pure rule of the domain
(`packages/domain/src/station/production.ts`) and turn its refusal into a
`ProductionCommandError` with the same code:

- Start (`PUT /v1/station/buildings/:buildingId/production` with
  `{ blueprint_id, mode: 'continuous' }` or `{ blueprint_id, mode: 'batch', batch_count }`):
  `startFactoryJob` checks that the building is the station's (`404 building_not_found`), that
  the blueprint exists (`404 blueprint_not_found`) and runs in this building type
  (`409 blueprint_not_runnable_in_building`), that the building is built
  (`409 building_under_construction` at level 0) and at no less than the blueprint's
  `building_level_min` (`409 building_level_too_low`), that it has no running or blocked job
  (`409 factory_job_active`), and that a batch has from 1 to
  `global_rules.max_batch_cycles` cycles (`400 invalid_batch_count`). The new job is
  placed as `pending`, in place of a completed one.
- Stop (`DELETE /v1/station/buildings/:buildingId/production`): `stopFactoryJob` removes the job
  (`404 factory_job_not_found` when there is none) and gives back the inputs of a running cycle.

Neither runs the start pass itself: the settle runs `runStartPass` after every command (section
6), so the new job starts or is blocked at the settle instant, and inputs given back may let a
blocked job start. A start is never refused for missing inputs. Both routes take an
`Idempotency-Key` (section 4.17).

### 4.5 Map Contract

`GET /v1/map` returns:

- `world_bounds { min_x, max_x, min_y, max_y }`, always the whole world
- `stations[]`: the active stations; one whose player has not connected for
  `inactive_stations.hide_after_days` of `gameconfig/map.json` is left out
- `hubs[]`: the trading hubs of `gameconfig/hubs.json`, each with `id`, `name`, `operator`, `x`
  and `y`; their prices are served by `GET /v1/hubs`
- `asteroids[]`, each with its course: a start position, its instant and a velocity
- `scan_area { x, y, range_units }` of the reader's station, or `null` without a built scanner
- `cycler { week_id, opens_at, closes_at, path }`: the Aldrin Cycler of the week that contains the
  request's clock time, with its stored path and no position (ADR-0011, section 2), or `null` in
  the one case of a server whose clock is behind another's

Asteroids can be scanned per player; scanned rows include additional details such as
`name`, `yield_multiplier`, `composition`, and scanned snapshot metadata. An optional `bbox` query
parameter limits `stations` and `hubs` to a rectangle (`docs/route.md` section 1.4); it does not cut
the asteroids, the scan area or the cycler.

Read model (`services/map.service.ts`):

- `getMapSnapshot(services, scope)` builds the response for a `MapReadScope`: the reading player,
  an area, or `null` for the whole world, and the clock time of the request. It takes no lock and
  writes nothing, except the creation of the current contract week when that week has no row
  (`readMapCycler` below).
- Each part of the map comes from one reader, a `MapReader<Part>`: `readMapStations` joins
  `stations` to `players` for the names and leaves out the hidden stations (`isActiveStation` of
  `infra/station-activity.ts`), `readMapAsteroidRows` reads the asteroids of the map
  (`isOnMap` of `infra/map-asteroids.ts`: not depleted, or depleted while an operation that has
  not completed targets it, roadmap item `P5-09`; indexes find both kinds, so the other depleted
  rows are never read) with a left join to the reader's own row of
  `scanned_asteroids`, and `readMapScanArea` reads the reader's station with its built scanner
  buildings (a left join to `station_buildings`) and computes the scan area with
  `stationScanArea` of `@beltwork/domain` (decision D18). Each reader selects only the columns it
  returns, and the first filters by the area in SQL. The asteroids drift, so the second reads them all
  and returns their courses. The API computes a position (`asteroidPositionAt` of
  `infra/asteroid-position.ts`, from `driftAt` of `@beltwork/domain`) only for a scan, a mining
  launch, the placement of a station and a belt top-up, and never stores it.
  `readMapHubs` takes the hubs from the game config and keeps those in the area, without a query.
  `readMapCycler` reads the week of the scope's time with `currentContractWeek`, the read path of
  the contract routes (section 4.18): one short transaction that reads the week's row without a
  lock, and only when the row is missing the creation of the week with its path and its contracts
  (`ensureContractWeek`) in a transaction of its own, so a new week's cycler shows with the worker
  stopped. `toMapCycler` turns the row into the response's `cycler`. The readers run together, so
  a map read of a week that has its row costs six statements (three queries, and the `begin`, the
  read and the `commit` of the cycler's transaction), whatever the number of rows. The map does not
  settle the station, so the scan area uses the scanner level of the last settle.
- `listShipsOfOtherPlayers` (`services/map-ships.service.ts`) is behind `GET /v1/map/ships`: one query for the cursor, one
  each for the rigs, the freighters and the stations of the other players, whatever their number
  (`docs/route.md` section 1.4). Its `requireSessionOfPoll` records no connection of the player.
- `getStationProfile` (`services/station-profile.service.ts`) is behind
  `GET /v1/stations/:id/profile`: one query (`readStationOwner` of `infra/station-owners.ts`) for
  the owner of a station that the map shows, their rank (`netWorthRank` of
  `infra/net-worth-board.ts`) and their last connection.
- `scanAsteroidForPlayer` runs the use case `scanAsteroid` (`application/scan-asteroid.ts`)
  behind `POST /v1/asteroids/:id/scan` on the Drizzle adapter `DrizzleAsteroidScans`
  (`infra/asteroid-scans.ts`, port `application/ports/asteroid-scans.ts`). The scan is a station
  command: it settles the station, finds an asteroid of the map (the same `isOnMap`), refuses
  with `asteroid_not_found`, `scanner_required` or `out_of_range` (`scanRefusal`), and stores the
  units no operation holds as the player's scan, dated at the settle instant.
- `toMapAsteroid` is the pure projection of an asteroid row, its scan and the reader's scan area
  into the contract's scanned or unscanned entry.
- A new part of the map is one more reader and one more field of the contract. Roadmap item
  P7-09 added the hubs this way, and P7-11 the Aldrin Cycler.

### 4.6 Game Config

Balancing data lives in `gameconfig/*.json` and is described file by file in
`gameconfig/README.md`.

- Loading: `apps/api/src/index.ts` calls `loadApiGameConfig` (`apps/api/src/game-config.ts`)
  once, before the server is built. It reads every file from `GAME_CONFIG_DIR` (default: the
  repository's `gameconfig/`), validates each against its schema, runs the cross-file reference
  rules, and builds the `GameCatalog`: its data is deeply frozen and its id indexes have no
  mutating methods. It then reads the settings the API looks up by name, which fails when one is
  missing: `assertStartupBuildingSlots` checks that every startup building of
  `new-station.json` stands in one of the `STATION_SLOT_COUNT` slots of the HTTP contract, and
  `miningDockRigConfig` (`mining-config.service.ts`) gives the `mining_docks` rig, its rig slot
  scaling, its mining rate scaling and its rig cargo scaling. Last, `stationRulesFromCatalog` of `@beltwork/domain` builds the
  `StationRules` that the station simulation reads (section 4.12), and `netWorthValuationFromCatalog`
  the base values and building cost curves that the stored net worth is counted at (section 4.19).
- Failure: any issue stops the process before it listens. Every issue is printed to standard
  error as `file at path: message`, and the process exits with code 1.
- Injection: the result, `ApiGameConfig`, is passed to `buildServerWithServices` and reaches
  services and domain event handlers as `AppServices.catalog`, `AppServices.miningDockRig`,
  `AppServices.stationRules` and `AppServices.netWorthValuation`. No
  module reads config files or recomputes these settings on its own, and nothing is cached at
  module level. Small pure projections, such as `mapRules` (`map/config.ts`), turn catalog data
  into the shapes services use.
- Clients: `GET /v1/catalog` (`routes/catalog.routes.ts`) serves the part of the catalog that
  clients display: resources, building types and blueprints, `max_batch_cycles`, the largest
  batch of a production order, which the factory panel bounds its input with, and
  `default_price_tolerance_permille` of `hubs.json`, the price tolerance of the market page
  until the player changes it. `toCatalogResponse`
  (`services/catalog.service.ts`) builds it. It is a projection, not a copy of the files: costs, power,
  heat, level scaling and the image generator prompts stay on the server, and the blueprint
  `mode` is left out because ADR-0006 removes it. The body and its strong entity tag (the
  SHA-256 of the body, `http/entity-tag.ts`) are computed once when the route is registered,
  since the catalog never changes while the process runs. Every answer carries `ETag` and
  `Cache-Control: no-cache`; a request whose `If-None-Match` matches the tag (weak comparison,
  RFC 9110) gets `304` with no body. A deploy that changes the config changes the tag, so clients
  get the new catalog on their next request. The route needs no session.
- Tests: `apps/api/src/test/testGameConfig.ts` loads the repository config once per test file
  with the same loader, as `repositoryGameConfig`. `createTestServices` and `buildTestServer`
  inject `testGameConfig`, the same config with no startup buildings, so a test station starts
  bare and each test places the buildings its feature needs (`test/stationFixtures.ts`). The tests
  of the starter station (`routes/starter-station.routes.test.ts`) pass `repositoryGameConfig`.
- CLI: `npm run config:validate` runs the same validation without the API, with `tsx` on the
  package sources, so the CLI is not compiled into `dist/`. The API scripts that need the
  catalog (`world:bootstrap`, `db:reset`, `asteroids:generate`, section 4.8) load it the same way
  as the API.
- Build: the package exports its TypeScript sources under the `@beltwork/source` export
  condition. API typechecking (`tsconfig.test.json`), Vitest and `tsx` (dev server and scripts)
  use that condition, so they need no build of the package. The API production build
  (`tsconfig.json`) and the Node runtime use the package's compiled `dist/`, so
  `npm run build` builds `packages/*` before `apps/*`. The API Docker image copies the package
  `dist/` and `gameconfig/`.

### 4.7 Runtime Configuration and HTTP Hardening

- Environment: `apps/api/src/config.ts` loads `.env` (dotenv never overrides a variable that is
  already set) and validates every variable when it is imported, so no process (API or script)
  runs with an invalid environment. The Zod schema, `parseEnv` and `EnvConfigError` live in
  `env-schema.ts`, which has no side effect, so tests and `runScript` import them without reading
  the environment. `parseEnv` throws `EnvConfigError`, whose message lists every issue as
  `NAME: problem`; `env-schema.test.ts` covers each rule.
- Processes: the API, the worker and the scripts validate this one schema. `RUN_WORKER_IN_PROCESS`
  (`true` or `false`, in any case; anything else is refused) turns the API's own domain event
  agent on or off. Not set, it is `true` in development and `false` in test and production.
  `DOMAIN_EVENTS_POLL_INTERVAL_MS` (default 10000) is the agent's poll interval, wherever it runs.
  `TEST_CLOCK_ENABLED` (`true` or `false`, default `false`) gives the API the test clock of the
  end-to-end stack (section 4.10); it is refused in production and unless `RUN_WORKER_IN_PROCESS`
  resolves to `true`.
  `DB_STATEMENT_TIMEOUT_MS` (default 30000), `DB_LOCK_TIMEOUT_MS` (10000),
  `DB_IDLE_IN_TRANSACTION_TIMEOUT_MS` (30000) and `DB_CONNECTION_TIMEOUT_MS` (10000) limit the
  shared database pool (section 4.14); `0` turns one off.
  `IDEMPOTENCY_KEY_RETENTION_HOURS` (a whole number of hours, default 24) is how long the response
  of an idempotent command is kept for its key (section 4.17).
  `LAST_SEEN_THROTTLE_SECONDS` (a whole number of seconds, default 300) is the least time between
  two writes of a player's last connection date on one UTC day (section 4.18).
  `AWAY_SUMMARY_MIN_ABSENCE_SECONDS` (a whole number of seconds, default 1800, which must be
  greater than `LAST_SEEN_THROTTLE_SECONDS` in every environment) is the gap after the last
  connection from which a request counts as a return for the "While you were away" summary
  (section 4.1).
  `METRICS_TOKEN` is the bearer token of `GET /metrics`, and `WORKER_METRICS_PORT` (1 to 65535,
  unset by default) turns on the worker's metrics server (section 4.14).
  `STREAM_MAX_PER_PLAYER` (default 4), `STREAM_MAX_TOTAL` (default 1000) and
  `STREAM_HEARTBEAT_MS` (default 25000), whole positive numbers, set the limits and the heartbeat of
  the live update streams (section 4.21). `CHAT_BAN_BASE_SECONDS` (default 60), `CHAT_BAN_MAX_SECONDS`
  (default 86400) and `CHAT_BAN_FORGET_DAYS` (default 7) set the bans from the world chat (section
  4.22). `CHAT_POST_MAX` (default 5), `CHAT_POST_WINDOW_SECONDS`
  (default 30) and `CHAT_MESSAGE_RETENTION_DAYS` (default 30) set the pace limit and the retention
  of the world chat, `CHAT_REPORT_RETENTION_DAYS` (default 365) that of the reports of its messages (section 4.22), and `JOURNAL_RETENTION_DAYS` (default 90) the retention of the
  journal (section 4.8). `CHAT_MODERATION_ENABLED` (default `true`, but `false` in test)
  turns on the check of its messages, which needs `CHAT_MODERATION_API_KEY`;
  `CHAT_MODERATION_BASE_URL`, `CHAT_MODERATION_MODEL` and `CHAT_MODERATION_THRESHOLD` (default
  `0.7`) set it. `SHOP_ENABLED` (default `false`) opens the store, which needs `STRIPE_SECRET_KEY` and
  `STRIPE_WEBHOOK_SECRET`; `STRIPE_MANAGED_PAYMENTS` (default `true`) makes Stripe the seller (section
  4.24). `APPLE_STORE_ENABLED` and `GOOGLE_PLAY_ENABLED` (default `false`) open the stores of the phone
  apps. Each needs its settings, all of them or none: `APPLE_BUNDLE_ID`, `APPLE_APP_ID`,
  `APPLE_ISSUER_ID`, `APPLE_KEY_ID` and `APPLE_PRIVATE_KEY`; `GOOGLE_PLAY_PACKAGE_NAME`,
  `GOOGLE_PLAY_SERVICE_ACCOUNT`, `GOOGLE_PLAY_PRIVATE_KEY`, `GOOGLE_PLAY_PUSH_ACCOUNT` and
  `GOOGLE_PLAY_PUSH_AUDIENCE`. `STORE_TEST_PURCHASES` (default `true`, but `false` in production)
  delivers purchases made with the stores' test money. `APPLE_SIGN_IN_CLIENT_ID`,
  `APPLE_SIGN_IN_TEAM_ID`, `APPLE_SIGN_IN_KEY_ID` and `APPLE_SIGN_IN_PRIVATE_KEY`, all or none, turn on
  Sign in with Apple, and `APPLE_SIGN_IN_WEB_CLIENT_ID` with them turns it on for the website. `SMTP_HOST`, `SMTP_PORT` (default 587), `SMTP_USER`, `SMTP_PASSWORD`, `MAIL_FROM` and
  `CONTACT_EMAIL` set the mail server, and the `LEGAL_*` variables name the publisher (section 4.25).
  Once one of the email settings but the port is set, the host and the two addresses are required,
  and a user needs a password. The `BOTS_*` variables are read by the bots process only (section 4.23):
  `BOTS_LLM_PROVIDER` (`anthropic` or `openai_compatible`), `BOTS_LLM_MODEL` (unset, no model is
  called), `BOTS_LLM_BASE_URL`, `BOTS_LLM_API_KEY`, `BOTS_LLM_REASONING_EFFORT` (for
  `openai_compatible`; unset, not sent), `BOTS_LLM_TIMEOUT_MS` (default 60000),
  `BOTS_CONSOLE_PORT` (unset, no console) and `BOTS_CONSOLE_TOKEN` (required with a port, at least
  16 characters).
- Production refusals (`NODE_ENV=production`): the default `SESSION_COOKIE_SECRET` (it is public),
  a secret shorter than 32 characters, a missing `METRICS_TOKEN` or one shorter than 32
  characters, a missing `WEB_APP_URL`, and, with any store on, a missing mail server or `LEGAL_*`
  value, except the phone, the VAT number and the mediator. Development and test keep the permissive defaults: the
  default secret is accepted, the metrics are open without a token and `WEB_APP_URL` is optional.
- CORS (`corsOrigin`, `http/plugins.ts`): production allows only `WEB_APP_URL` (reduced to its
  origin) and the phone apps (`APP_ORIGINS`), with credentials. Development and test reflect any origin, so the Vite dev server, a
  preview build or a LAN address work without configuration.
- Security headers and origin check (`securityPlugin`, `http/security.ts`): an `onRequest` hook
  adds `securityHeaders` to every response that reaches routing, errors included
  (`Content-Security-Policy: default-src 'none'; frame-ancestors 'none'`, `X-Content-Type-Options`,
  `X-Frame-Options`, `Referrer-Policy`, `Cross-Origin-Resource-Policy`, and
  `Strict-Transport-Security` in production only), and refuses a `POST`, `PUT`, `PATCH` or
  `DELETE`, or a `GET` of a route whose contract is `stream` (`streamRouteKeys`,
  `http/route-keys.ts`), whose `Origin` header is not the origin CORS allows with
  `403 origin_not_allowed` (`isAllowedRequestOrigin`). A request without `Origin` is not refused, and outside production
  every origin is allowed, as for CORS. [`docs/security.md`](security.md) lists the threats these
  controls answer.
- Rate limit (`rateLimitPlugin`, `http/rate-limit.ts`, built on `@fastify/rate-limit`): a route
  contract names its budget (`rateLimit`) and then declares `429 rate_limited`
  (`rateLimitedRoutes` lists them; `docs/route.md` section 1.2), and every route that changes
  state names one. The `auth` budget (sign-in, guest creation and credential changes) allows
  `AUTH_RATE_LIMIT_MAX` requests per `AUTH_RATE_LIMIT_WINDOW_MS`, the `trade` budget (the hub and
  delivery quotes and the trip commit, [ADR-0013](adr/0013-market-abuse-guards.md))
  `TRADE_RATE_LIMIT_MAX` per `TRADE_RATE_LIMIT_WINDOW_MS`, and the `write` budget (every other
  `POST`, `PUT`, `PATCH` and `DELETE`) `WRITE_RATE_LIMIT_MAX` per `WRITE_RATE_LIMIT_WINDOW_MS`, the
  `email` budget (the routes that send an email, section 4.25) `EMAIL_RATE_LIMIT_MAX` per
  `EMAIL_RATE_LIMIT_WINDOW_MS`, the `report` budget (the reports of chat messages, section 4.22)
  `REPORT_RATE_LIMIT_MAX` per `REPORT_RATE_LIMIT_WINDOW_MS`, and
  the `stream` budget (the opening of the live update stream, section 4.21)
  `STREAM_RATE_LIMIT_MAX` per `STREAM_RATE_LIMIT_WINDOW_MS`. Each budget has a limiter and a store of its own, so the budgets
  are counted apart, each per client IP address. The check is an `onRequest`
  hook, so it runs before the body is read and before the session and input checks of
  `registerContractRoute`. Over budget it answers `429 rate_limited` with `retry-after` and
  `x-ratelimit-*` headers, sent with `sendErrorCode` (`http/error-handler.ts`), the error
  handler's own send path, so the body is the same envelope; `rate_limited` is a reserved code
  that no handler throws (section 4.2). The counters live in the memory of the process: one API
  instance is assumed.
- Client address (`TRUST_PROXY`, passed to Fastify's `trustProxy` by `httpServerOptions`): by
  default no proxy is trusted and `request.ip`, the rate-limit key, is the socket address, so a
  client cannot choose its key with `X-Forwarded-For`. Behind a reverse proxy, set it to the
  proxy's address or range (a comma-separated list; `loopback`, `linklocal` and `uniquelocal` are
  accepted) or `true`; a hop count is refused, since Fastify no longer honours one; otherwise every client shares the proxy's budget. Trust only
  proxies that every request passes through: a client that reaches the API directly from a
  trusted address could set its own `X-Forwarded-For`.
- Wiring: `buildServerWithServices` creates Fastify with the log serializers, `frameworkErrors`
  and `clientErrorHandler` of the error handling, the request id options (`requestIdOptions`) and
  `httpServerOptions(env)`, and builds the services with `createAppServices` (`app-services.ts`),
  which the worker calls too. It adds the event backlog collector to the metrics, installs the
  error handler (`registerErrorHandler`) and the request hooks (`registerRequestObservability`,
  section 4.14), and `registerHttpPlugins(app, env)` (`http/plugins.ts`) registers CORS, the security plugin and
  the rate limit, in that order, before the routes. A `preClose` hook ends the open live update
  streams (section 4.21), so they do not hold `server.close()`.

### 4.8 Database Lifecycle and World Bootstrap

A migrated database is empty: it becomes playable after the world bootstrap.

- Migrations: `runMigrations` (`db/migrate.ts`) applies the SQL of `apps/api/drizzle` with
  Drizzle's migrator, which records them in `drizzle.__drizzle_migrations` like `drizzle-kit
migrate`. `npm run db:migrate` runs it; `npm run db:generate` (drizzle-kit) still generates
  migrations.
- World bootstrap: `bootstrapWorld` (`services/world-bootstrap.service.ts`) runs each step that
  makes the world playable. Each step creates only what is missing and never changes player data
  (the stored net worth of the last step is derived from it), so running it twice leaves the same world as running it once (`world-bootstrap.service.test.ts`).
  It has ten steps. The first, `topUpAsteroidBelt` (`services/asteroid-belt.service.ts`), tops the
  non-depleted asteroids up to `target_non_depleted_asteroids` of `gameconfig/map.json` at the
  clock time (see "Belt replenishment" below). The second, `ensureAsteroidBeltTopUpScheduled`
  (same file), inserts the repeating row of the world-scoped event `world.asteroid_belt.top_up.v1`
  when it is missing; its fixed `idempotency_key` keeps the world at one. Lock keys are named in
  `db/advisory-locks.ts` (two-integer form: a Beltwork namespace, then one number per lock), so
  two features never share a key. The third step, `ensureSystemAccounts`
  (`services/system-accounts.service.ts`), creates the ledger's treasury when it is missing
  (section 4.15); the unique index `accounts_treasury_unique_idx` keeps the world at one even when
  two runs overlap. A new player's starting grant is paid from the treasury, so a database where
  the bootstrap has not run cannot create players. The fourth step, `bootstrapHubs`
  (`application/hub/bootstrap-hubs.ts`), creates the hubs of `gameconfig/hubs.json` with their
  ledger accounts and commodities, and stores changed parameters with a `retune` row, never
  changing a stock (section 4.16). The fifth, `bootstrapContractWeeks`
  (`services/contract.service.ts`), creates the `contract` ledger account of each issuing hub of
  `gameconfig/contracts.json`, the contract week of the clock's time with its cycler path and its
  contracts, and the row of the world-scoped event `contracts.week.open.v1` (section 4.18); it
  needs the hub rows of the fourth step. The sixth, `ensureIdempotencyKeysCleanupScheduled`
  (`services/idempotency-keys-cleanup.service.ts`), inserts the row of the world-scoped event that
  deletes old idempotency keys (section 4.17) when it is missing; its fixed `idempotency_key` keeps
  the world at one. The seventh, `ensureGuestCleanupScheduled`
  (`services/guest-cleanup.service.ts`), does the same for the event that deletes abandoned
  guests (below). The eighth, `ensureChatCleanupScheduled` (`services/chat-cleanup.service.ts`), does
  the same for the event that deletes old chat messages (section 4.22). The ninth, `ensureOldRowsCleanupScheduled`
  (`services/old-rows-cleanup.service.ts`), does the same for the event that deletes old rows
  (below). The tenth,
  `recountStationNetWorths`
  (`application/leaderboard/station-net-worth.ts`), counts the stored net worth of every station
  again from its stored rows at the catalog's values, in batches, settling none, and creates the
  rows that are missing (section 4.19). It is the one step that writes a table of the players'
  stations, and that table is derived from their other rows. The bootstrap takes the database, the catalog and the clock, which seeds and
  dates the new asteroids, dates the `retune` rows and names the current contract week
  (`Pick<AppServices, 'db' | 'catalog' | 'clock'>`); the commands pass the system clock.
- Guest cleanup (roadmap item `P8-06`): the world-scoped event `world.guests.cleanup.v1`
  (`handlers/guest-cleanup.handler.ts`) runs every hour. It deletes up to
  `GUEST_CLEANUP_BATCH_SIZE` (100) guests that nobody can sign in as any more
  (`abandonedGuestCondition`: no email, no password, no linked identity, no live session, created
  at least a day before the event's `due_at`) and moves its row one hour later. Its own
  transaction locks no station; each deletion runs in a transaction of its own that takes the
  guest's station lock first, then the station row for deletion (section 4.19), and checks the
  condition again (`deletePlayerUnderStationLock`, `services/session.service.ts`), like the
  deletion at logout.
- Old rows cleanup: the world-scoped event `world.old_rows.cleanup.v1`
  (`handlers/old-rows-cleanup.handler.ts`, deletes in `infra/old-rows.ts`) runs every hour and judges
  every age at its `due_at`. It deletes:
  - the sessions that expired or were revoked more than one day before;
  - the password reset tokens that expired;
  - the journal entries older than `JOURNAL_RETENTION_DAYS`, except, for each player, the first entry
    that matches each objective and each contract step of the config, which it is done from (section
    4.20). The
    journal page and an away summary of a longer absence hold what is left;
  - the asteroids depleted for more than 7 days that no active operation targets, with their finished
    operations and their scans. Nothing reads these: the map, the snapshots and the settle use only
    active operations, and an idempotency key stores its own response.

  One run deletes at most 5,000 sessions, 5,000 tokens, 5,000 entries and 200 asteroids, so a backlog goes over
  several runs. It never waits for a lock (`deleteUnlockedRows`, `docs/database.md`, "Row locks").

- Belt replenishment (roadmap item `P5-04`): a top-up, `topUpAsteroidBeltInTransaction`
  (`services/asteroid-belt.service.ts`), takes the `asteroidBeltTopUp` advisory lock, so two
  top-ups never overlap and cannot overfill the belt, reads the stations and the asteroids of the
  map (`isOnMap`) without a lock, and inserts what `planAsteroidBeltTopUp` (`packages/domain/src/world/asteroid-generation.ts`)
  plans: first, while the station scan guarantee of `map.json` is on, asteroids within the level 1
  scan range of each station that has fewer than `min_asteroids` asteroids that are not depleted
  there (`min_asteroids_at_creation` for the station whose creation asked for the top-up); then asteroids anywhere until the asteroids that are not depleted reach the target. Every
  new asteroid keeps the spawn distances from the hubs, the stations and every asteroid of the map: a
  depleted one keeps its place only while a rig is out for it. The draws
  come from `seededRandom01("<asteroid_spawn_rules.seed>:<instant>")`, so the same instant on the
  same map places the same asteroids, and the new rows are dated at that instant. When the
  guarantee is off and the belt is at its target, a top-up only counts. When the world has no room
  left, the top-up places what fits and reports the rest instead of failing. Three things run one:
  the world bootstrap at the clock time; the world-scoped event `world.asteroid_belt.top_up.v1`,
  whose handler (`domain-events/handlers/asteroid-belt-top-up.handler.ts`) tops up at the row's
  `due_at`; and `npm run asteroids:generate`. The event has one repeating row (payload
  `{ "trigger": "schedule" }`), which the handler moves `top_up_interval_sec` after its `due_at`,
  and rows that run once and are deleted after their run: `requestAsteroidBeltTopUp` inserts one
  due at the command's instant when a mining launch takes the last units of an asteroid
  (`depletesAsteroid` of the domain, trigger `depletion`), and one when a station is created while
  the guarantee is on (trigger `station_created`) or returns to the map (trigger
  `station_returned`). Only the active stations count, for the guarantee and for the distances. The handler logs `asteroid_belt_topped_up`, or
  `asteroid_belt_short` when a station stays below the guarantee or an asteroid found no room.
- Reset: `resetDatabaseSchema` (`db/reset.ts`) drops the `public` and `drizzle` schemas and
  applies every migration again. Its guard, `assertDatabaseResetAllowed`, always refuses
  `NODE_ENV=production`, and refuses a database host other than `localhost`, `127.0.0.1` or `::1`
  (a remote server, a Unix socket, no host) unless `--force` is given. `db:reset` prints the
  target database and host before dropping it. The API image does not contain it.
- Commands, thin entry points in `src/scripts` over the functions above. `runScript`
  (`scripts/run-script.ts`) gives each one the environment, the database (a pool without the
  timeouts of section 4.14, since a migration may run for long) and a catalog loader,
  prints its summary lines, closes the pool, and on failure prints the error and exits with code
  1:

  | Command                      | Script                 | Does                                                                        |
  | ---------------------------- | ---------------------- | --------------------------------------------------------------------------- |
  | `npm run db:migrate`         | `migrate.ts`           | Apply pending migrations.                                                   |
  | `npm run world:bootstrap`    | `worldBootstrap.ts`    | Run `bootstrapWorld`.                                                       |
  | `npm run db:reset`           | `dbReset.ts`           | Check the target, load the catalog, reset the schema, run `bootstrapWorld`. |
  | `npm run asteroids:generate` | `generateAsteroids.ts` | Run the asteroid belt top-up alone, at the system clock time.               |

  They use `DATABASE_URL`, or `DATABASE_URL_TEST` when `NODE_ENV` is `test`. They run with `tsx`
  on the sources; `npm run build` also compiles them to `dist/scripts`, which the API image runs
  (all but `dbReset.js`, which the Dockerfile deletes).

### 4.9 Containers

`docker compose up --build` starts the stack from an empty volume with no manual step:

1. `postgres` starts and turns healthy.
2. `migrate` (API image, `node apps/api/dist/scripts/migrate.js`) applies the migrations and exits.
3. `bootstrap` (API image, `worldBootstrap.js`) starts once `migrate` completed successfully,
   bootstraps the world and exits.
4. `api` and `worker` (API image, `node apps/api/dist/worker.js`) start once `bootstrap` completed
   successfully (`service_completed_successfully`). A failed step stops the chain, and neither
   starts. The worker runs the domain event agent, and `api` sets `RUN_WORKER_IN_PROCESS=false`
   (the production default, stated in the file), so the API only answers HTTP. The worker
   publishes no port and has no fixed container name, so `docker compose up --scale worker=2`
   runs two. Each serves its metrics on port 9464 (`WORKER_METRICS_PORT`) inside the Compose
   network.
5. `web` is independent: it only serves files.
6. `bots` (API image, `node apps/api/dist/bots.js`) starts after `bootstrap` too, but only with the
   Compose profile `bots` (`docker compose --profile bots up`). Its console is published on
   `127.0.0.1:9465` by the local stack and on no port by the production stack.

The production stack, `deploy/compose.yml` (roadmap item P8-07, `docs/deployment.md`), runs the
same chain on the images of a release, without published ports except those of `proxy`: Caddy,
which obtains the TLS certificate, routes `/v1/*` to `api` and everything else to `web`, and so
serves both on one origin. `migrate` and `bootstrap` run on every release. On the shared server of the
public game, an nginx in front holds the certificate instead, and `deploy/compose.vps.yml` with
`deploy/Caddyfile.vps` puts `proxy` behind it in plain HTTP. The end-to-end tests
(roadmap item P8-04) run that stack, built from the checkout, with the changes of
`deploy/compose.e2e.yml`, as their own Compose project (`beltwork-e2e`): the database in memory,
so always empty when it starts, `api` with the test clock and the domain event agent in its
process and no worker (section 4.10), and the proxy in plain HTTP on port 5174. README,
"End-to-end stack", lists its commands.

The four API services share one image (`apps/api/Dockerfile`, runs as the `node` user, contains
`gameconfig/`, `apps/api/drizzle` and the run-time dependencies only, installed by a separate
`npm ci --omit=dev` stage) and one environment block. Compose runs them with
`NODE_ENV=production`, so they pass the production refusals: `WEB_APP_URL` defaults to
`http://localhost:5173`, and `SESSION_COOKIE_SECRET` and `METRICS_TOKEN` fall back to public,
local-only values that any shared deployment must replace. `worker`, `migrate` and `bootstrap`
sign no cookie: they receive the secret and `WEB_APP_URL` only so that the environment validation
passes, and `migrate` and `bootstrap` receive `METRICS_TOKEN` for the same reason. The API's
readiness check reads the migration journal in `apps/api/drizzle`, which the image contains. The API and the worker
run as PID 1 of their containers and handle SIGTERM themselves (section 2), so `docker compose
stop` lets them finish the work in progress.

The stack is for the machine it runs on: Compose publishes every port (Postgres 5433, API 3000,
web 5173) on `127.0.0.1` only, which is what makes the public fallback secret acceptable. With
`NODE_ENV=production` the session cookie is `Secure`; browsers accept it over plain HTTP on
`http://localhost`, a secure context, so the app is opened there.

The web image (`apps/web/Dockerfile`) builds the app, then serves `dist/` with nginx as an
unprivileged user on port 8080 (`apps/web/nginx.conf`, published on 5173):

- Pages: a public page has a file with its texts for each language, such as `fr/help.html` for `/fr/help`.
  Every other path answers `app.html`, which search engines do not list, and React Router renders it
  ([ADR-0024](adr/0024-languages-and-prerendered-pages.md)). An address with a slash at its end
  redirects to the one without. A missing file under `/assets/` answers `404`.
- Caching: bundles that Vite names after their content hash (`/assets/<name>-<hash>.<ext>`) are
  `public, max-age=31536000, immutable`. So is the art under `/img/` when it is asked for with its
  version (`?v=<hash of the file>`), which the client and the stylesheets always do: a release that
  changes an image changes its address. The pages and any other file are `no-cache`, so the
  browser revalidates them. Bundles and copied files are told apart by path: Vite writes bundles directly under `assets/`, and `public/` files
  stay in subfolders of `assets/` (see the comment in `nginx.conf`).
- Configuration: Vite compiles `VITE_API_URL`, `VITE_GOOGLE_CLIENT_ID`, `VITE_APPLE_CLIENT_ID` and `VITE_STRIPE_PUBLISHABLE_KEY` into the bundle, so they
  are build arguments of the image (Compose passes them from the shell or the root `.env`), not
  run-time variables. Changing the API URL means rebuilding the web image. An empty
  `VITE_API_URL` makes the app call the API on its own origin (`src/api/apiUrl.ts`): the release
  images are built that way, so one image serves any domain behind the production proxy.
- Security headers (`apps/web/security-headers.conf`, which every location of `nginx.conf`
  includes, because an `add_header` in a location replaces those of the server block):
  `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`,
  `Referrer-Policy: strict-origin-when-cross-origin`, a `Permissions-Policy` that turns off the
  camera, microphone and geolocation and leaves payment requests to the page and Stripe's frames
  (Apple Pay and Google Pay), and a `Content-Security-Policy` header of
  `frame-ancestors 'none'; base-uri 'self'; object-src 'none'; form-action 'self'`.
- Content-Security-Policy of the build (roadmap item P8-07, [`docs/security.md`](security.md)):
  the Vite plugin of `apps/web/build/contentSecurityPolicy.ts` writes a
  `<meta http-equiv="Content-Security-Policy">` as the first element of the `<head>` of
  every page, on `vite build` only. It is derived from the same `VITE_*` values the bundle is
  compiled with: scripts, styles, images, fonts and connections from the page's own origin, plus
  the origin of `VITE_API_URL` when it is another one, the sources of Google Identity Services
  only when `VITE_GOOGLE_CLIENT_ID` is set, the script of Apple only when `VITE_APPLE_CLIENT_ID` is, and those of Stripe only when
  `VITE_STRIPE_PUBLISHABLE_KEY` is; no inline script, no inline style unless the build has a Google client id (Google's script draws its button with them and a `data:` image), no worker, and no frame
  but theirs. A browser enforces both policies, the header's and the build's. `frame-ancestors`
  stays in the header, because browsers ignore it in a `<meta>` element.

### 4.10 Time and Deferred Events

**One source of time.** `Clock` (`apps/api/src/clock.ts`) has one method, `now(): Date`, and
reaches every service, route and event handler as `AppServices.clock`. `buildServerWithServices`
injects `systemClock`, the wall clock, unless `BuildServerOptions.clock` replaces it. In
`apps/api/src`, ESLint (`beltwork/api-clock` in `eslint.config.mjs`) rejects every other way of
reading the time: `new Date()` with no argument, `Date()`, `Date.now` (called or not, computed or
not), `globalThis.Date`, `performance.now`, and `now()` or `current_timestamp` in `sql` template
text or `sql.raw`. `new Date(ms)` and `new Date(iso)` stay allowed for date arithmetic and parsing.
The clock implementation (`src/clock.ts`), `src/scripts/`, `src/test/` and `*.test.ts` files are
outside that rule; `apps/api/src/clock-lint-rule.test.ts` checks it against the real config.
Columns that code never sets (`created_at` of most rows, and `updated_at` until a row is first
changed) keep the database default `now()`.

**Test clock.** The end-to-end tests (roadmap item P8-04) need hours of game time in a run of a
minute, so the clock adapter has a second implementation: `createOffsetClock` (`src/clock.ts`)
reads a base clock (the system clock in the API) plus an offset that only grows, through
`advance(ms)`. It never moves back, since the game assumes time does not. With
`TEST_CLOCK_ENABLED=true`, `createAppServices` (`selectClock`) gives the services one such clock,
as `AppServices.clock` and as `AppServices.testClock`, and `registerApiRoutes` registers
`POST /v1/test/clock/advance` (`routes/test-clock.routes.ts`), which calls `advance` and logs
`test_clock_advanced`. Without the flag, `testClock` is `null` and the route does not exist. The
environment schema refuses the flag in production, and refuses it unless `RUN_WORKER_IN_PROCESS`
is on: the offset lives in the memory of one process, so the domain event agent must run in the
API process to see it. The worker refuses to start with the flag for the same reason. The end-to-end
Compose profile runs that topology (README, "Docker"); the two-process topology keeps its coverage
in the integration tests of P1-08. The browser keeps real time, so a page shows the effect of an
advance once it loads the snapshots again; the countdowns it shows meanwhile are computed from its
own clock.

**Commands** (build, upgrade, cancel, mining launch and recall, sessions, scans) read the clock once. The
station commands settle with it as `effectiveAt` and act at the settle instant,
`max(last_simulated_at, effectiveAt)`, which is the clock time unless the station was settled
later already (section 6): a new building's `created_at` and `updated_at`, an upgrade's start,
mining phase starts, finish and due times, the `phase_started_at` in event payloads and
idempotency keys. A scan settles the station like a station command and dates the scan at the
settle instant. Sessions use the clock time for their expiry. A new
station gets the clock time as `spawned_at` and `last_simulated_at`.
Reads that depend on the time (session validity, the journal's date-range filter) use the clock too.

**Deferred events.** A change that happens later is a `domain_events` row with a `due_at`. The
agent (`startDomainEventsAgent`, `services/domain-events-agent.service.ts`) runs in the worker
process, or in the API process when `RUN_WORKER_IN_PROCESS` is on (section 2). It polls every
`DOMAIN_EVENTS_POLL_INTERVAL_MS` (10 seconds by default) for the pending events whose next attempt
falls within the next 10 seconds, keeps them
in memory and sets a timer at each attempt time; its timing also reads `services.clock`. The next
attempt is `next_attempt_at` after a failure and `due_at` before any. `processDueDomainEventById`
(`services/domain-events.service.ts`) then runs the handler of the event type, registered in
`services/domain-events/game-domain-event-registry.ts`, inside one transaction. It first checks the
event against the clock: an event whose next attempt is still after the clock time is left
untouched (`not_due`), and a later poll picks it up. The agent processes each event on its own, so
an event that throws is logged (`domain_event_processing_failed`) and the others still run. It logs
`domain_events_agent_started` and `domain_events_agent_stopped`. Its stop function starts no new
poll or event and resolves once the poll and the event in progress have finished; the events it
had queued but not started stay pending in the table for the next poll of any agent. Its poll
timer keeps the process alive only in the worker (`keepProcessAlive`), where nothing else does.

**Event scope.** Each event row has a scope (`scope_type`, `scope_id`). A station-scoped event
belongs to one station, and its handler, registered with `registerStationDomainEventHandler`
(`services/domain-events/types.ts`), receives the `stationId`. A world-scoped event belongs to no
station; its handler, registered with `registerWorldDomainEventHandler`, receives no station, holds
no station lock and must never take one (ADR-0003, section 5): `withStationLock` throws in a
transaction that claimed a world-scoped event, and the throw counts as a failed attempt. Inserts
take their scope columns from `stationEventScope(stationId)` or `WORLD_EVENT_SCOPE`
(`services/domain-events/event-scope.ts`).
Six world-scoped event types exist today: the cleanup of idempotency keys,
`world.idempotency_keys.cleanup.v1` (section 4.17), the cleanup of abandoned guests,
`world.guests.cleanup.v1` (section 4.8), the cleanup of chat messages,
`world.chat_messages.cleanup.v1` (section 4.22), the cleanup of old rows,
`world.old_rows.cleanup.v1` (section 4.8), the belt top-up,
`world.asteroid_belt.top_up.v1` (section 4.8), and the opening of a contract week,
`contracts.week.open.v1` (section 4.18). Every other event type is station-scoped. A row whose
handler has the other scope is
logged and deleted.

**Claiming an event.** The processor reads the event's scope and `station_id` without a lock: they
never change. For a station-scoped event it opens the transaction, takes the station lock with
`withStationLock` (below) and only then claims the row with `claimDomainEventRow`
(`apps/api/src/db/row-locks.ts`, `SELECT ... FOR UPDATE SKIP LOCKED`). A world-scoped row is
claimed directly. If the claim returns no row, or a row that is no longer pending (`failed_at` set) or whose next attempt is now after the clock time, another transaction
handled, deleted or moved the event while this one waited: the result is `superseded`, the
transaction commits and nothing runs. Two workers therefore never run one event: the second waits
for the station lock and then finds the row gone, or, for a world-scoped event, skips the row the
first one holds instead of waiting.

**Retries.** A handler reports a failure by throwing. Its transaction rolls back, and a new
transaction takes the same locks in the same order (the station lock, then the claim) before it
writes the row. It increments `attempts`, stores the message in `last_error` and sets
`next_attempt_at` after a delay that doubles with each failure, up to a cap. The failure that
reaches the last allowed attempt sets `failed_at` instead: the event is parked, never selected
again and kept for inspection. The policy is `DEFAULT_DOMAIN_EVENT_RETRY_POLICY`
(`services/domain-events/retry-policy.ts`): five attempts, 5 seconds after the first failure,
doubling, at most 5 minutes; the agent and `processDueDomainEventById` accept another policy as an
option. If the row was deleted, moved or reset between the two transactions, the failure belonged
to a schedule that no longer exists and nothing is recorded. A retried event keeps its `due_at`, so
every attempt runs with the same effective time. The processor logs through `services.logger`, the
Fastify logger in the server: `domain_event_processed` as information, with the event's start lag
and duration, `domain_event_retry_scheduled` as a warning and `domain_event_failed` as an error.
Every call is counted in the metrics (section 4.14). An error before the row is claimed (the database is unreachable, for example) is not
an attempt: it is thrown to the agent, which logs it, and a later poll tries again.

**Station lock.** Commands and event handlers that change a station serialize on its `stations`
row ([ADR-0003](adr/0003-station-settlement.md), section 4). `withStationLock(tx, stationId)`
(`apps/api/src/db/row-locks.ts`) runs `SELECT ... FOR NO KEY UPDATE` on the row and is the only way
to take the lock; a test fails if another API source file contains a locking clause. The settle
sequence takes it as step 1, through the `StationTransactions` port
(`infra/station-transactions.ts`), so `GET /v1/station`, `GET /v1/wallet` and the build, upgrade, cancel,
mining launch and recall commands take it first in their transaction. The deletion of a guest at
logout takes it before it deletes the player (section 4.15). For a
station-scoped event the processor takes it as the first statement of the handler's transaction
and claims the event row after it, as described above; if the row is gone (a recall deleted it
while the processor waited), it returns `superseded` and runs nothing. Two
transactions for one station therefore run one after the other, and those of different stations
in parallel. A transaction waits for the row instead of failing: there is no lease, no
`lock_contended` result and no retry. `FOR NO KEY UPDATE` does not conflict with the
`FOR KEY SHARE` lock that an insert referencing the station takes, so such an insert never waits.
Every transaction then follows the lock order of ADR-0003, section 5: station row, the station's
event rows (`claimDomainEventRow`), mining operation rows, asteroid rows (`lockAsteroidRow`),
all `FOR NO KEY UPDATE`. Since `P5-09` no code locks an operation row on its own: the operations
of a station are part of its aggregate, so the station lock covers them. Only a settle that
launches or recalls a rig, or in which one arrives, locks asteroids: those of the command, of the
arrivals, and of the waiting trips when a rig may come home by the settle instant. It takes them in one pass, by ascending id, after the load and
before the simulation, so two stations that launch at one asteroid together are handled one
after the other, and so are two rigs that arrive there (ADR-0017). The settle
writes the station's wake row (an event row) at its end, after the lock of an
asteroid that a mining command took; the station lock already covers that row, so the write
waits for nobody. `services/station-lock.test.ts` and `db/row-locks.test.ts` hold the concurrency
tests, among them a worker processing a station's wake row against a read of the same station, in
both orders, and a worker that reaches the wake row while a read holds the station lock and has
not written the row yet, which fails with a deadlock if the processor claims the row first.
`processDueDomainEventsOnce(services)` processes once the events due at the clock's current time.
Tests call it after moving the test clock; the API process does not use it.

**Effective time.** A handler receives `effectiveAt`, the event's `due_at`, and no processing time.
ESLint (`beltwork/api-clock-handlers`) forbids any `clock` member access in
`services/domain-events/handlers/` and `game-domain-event-utils.ts`, so `effectiveAt` is the only
time a handler can use. The one exception is `handlers/contract-week-open.handler.ts`, which the
rule's block ignores: it dates nothing, and the week it must ensure is the one of the clock's time,
so that a worker that was stopped for weeks creates only the current week (section 4.18);
`clock-lint-rule.test.ts` checks that the exception covers that file alone. The simulation dates every change with the change's own instant: an
upgrade's finish, a mining phase end, the journal entry's `occurred_at`, and the `updated_at` of
the rows the settle changes follow it. An event that the worker reaches late therefore gives the
same timeline as one processed on time. For example, a rig that arrives at 12:00 starts mining at
12:00 even when the station is settled at 12:10, and the whole operation ends when it would have
ended anyway. Every handler settles its station first, with `effectiveAt` as the effective time (section 6), which moves
`stations.last_simulated_at` to `greatest(last_simulated_at, effectiveAt)`: a station never moves
back in time. A late event for a station that is already at a later instant leaves
`last_simulated_at` where it is, while the mining phase times and journal entries still
carry their own instants, which the simulation applied before. The `updated_at` of a station
inventory row a settle credits follows the same rule. The mining commands do the same for the shared rows they write: the asteroid's
`updated_at` and the player's `scanned_asteroids.scanned_at` and `updated_at` become
`greatest(current, at)`, so they never move back behind a later write.

Since roadmap item `P5-08` (ADR-0010) the haul is fixed at launch, and an arrival reads the
operations of the other rigs at the asteroid (ADR-0017), whose outcome does not depend on which
station is settled first. Since `P5-09` the phase ends are a term of the station simulation. A read or a
command therefore brings a rig home with its cargo at its phase times even when the worker is
stopped; the worker only makes the wake row run on time.

**Tests.** `createTestServices` and `buildTestServer` inject a test clock (`createTestClock`,
`apps/api/src/test/testClock.ts`) that stands at `TEST_CLOCK_START` until a test calls `set` or
`advance`. Tests move that clock instead of sleeping or replacing the global `Date`. The agent's
unit test is the exception: it drives the agent's real timers with Vitest's fake timers, which
also move the system clock. `services/domain-events/effective-time.test.ts` holds the acceptance
tests for late events, and `services/domain-events.service.test.ts` those for claims, supersession
and retries.

### 4.11 Domain Event Handlers and the Mining Flow

The registry (`services/domain-events/game-domain-event-registry.ts`) holds the handler of
the one station event type, `station.wake.v1`, and those of the world-scoped events, in
`services/domain-events/handlers/`. The wake handler settles its station at the event's `due_at` (section 6), and the settle does all the work: since roadmap item `P5-09` a mining phase end is a term of the
station simulation (`miningPhaseEndTerm`, section 4.12), like an upgrade completion. A rig's return
credits its cargo in the mining term, before the factory start pass of the same instant
(`STATION_TERMS`), so a factory job that the cargo lets start starts at the return (ADR-0006,
section 6), and the dry and fits instants of the water that the cargo moves (`P4-03`) are part of
the next change that the same settle computes, with no settle of its own after the handler. The
fits instant is quiet, so the wake row is not due at it (`nextWakeAt`, section 6). The dry instant
writes a supply warning to the journal (`P4-07`), so the wake row is due at it.

| Event type        | Inserted by           | Handler does                                                                                      | Journal entry       |
| ----------------- | --------------------- | ------------------------------------------------------------------------------------------------- | ------------------- |
| `station.wake.v1` | Every settle (step 5) | Nothing beyond the settle, which completes what is due and moves or deletes this row (section 6). | Those of the settle |

The settle writes these journal entries: `important`, `<building name> upgraded to level <N>!`,
when an upgrade completes; `info` when a rig starts mining, `warning` when a rig reaches an
asteroid with nothing to mine (only an operation launched before migration `0014`), and
`important`, with the resources, when a rig comes home with cargo. The mining entries are mapped
by `toMiningJournalRecord` (`application/mining-journal-records.ts`). The factory entries
(`P3-07`) are mapped by `toFactoryJournalRecord` (`application/factory-journal-records.ts`):
`important`, `<building name> finished its batch of <blueprint name>: <N> cycles.`, when a batch
runs its last cycle, and `warning`, `<building name> stopped <blueprint name>: missing inputs.` or
`storage is full.`, when a job becomes blocked or its blocked reason changes. The constraint
entries (`P4-07`) are mapped by `toConstraintWarningJournalRecord` and
`toConditionClearedJournalRecord` (`application/condition-journal-records.ts`): `warning`,
`Factories slowed to <N>% speed: <reason>.`, `Storage is over capacity: ...` or
`The station ran out of <resource>.`, when the station starts to throttle, goes over capacity or
runs dry, and `info` once the condition has stayed cleared for the hold of 30 minutes, which says
how many times it came back since its warning. The warning and its `info` entry share one event
type, `station.constraint.slowdown.v1`, `station.constraint.over_capacity.v1` or
`station.constraint.supply.v1`, and the summary of a blocked factory, written only when it blocked
more than once, keeps `station.factory.blocked.v1`. Every event type a
row may carry is a key of the journal event type registry (`JOURNAL_EVENT_TYPES`,
`packages/contracts/src/journal.ts`), which also gives the values of the journal route's
`event_type` filter and the web client's labels; `StationJournalRecord.eventType` is typed by it.

An operation keeps the reason it flies home in its row (`return_reason`: `cargo_full`,
`asteroid_depleted`, `destination_depleted`, or `destination_occupied` for a rig that found another
one mining, ADR-0017), from the phase end that started the return to the return itself, whose
journal entry uses it. A recall leaves it `null`. Migration `0017` copied the reason of every
return event still queued into its operation.

Mining flow (`services/mining.service.ts`, contract in `docs/route.md` section 1.5). The two
commands are station commands (section 6): the settle brings the station and its operations to
the clock time, with the asteroids that the command and the waiting trips need locked before the
simulation, and the command calls `launchMiningOperation` or `recallMiningOperation` on the settled
state at the settle instant. The save writes the operation row with the station, then the asteroid
units that moved and the player's scan, in the same transaction (`AsteroidLocks`,
`infra/asteroid-locks.ts`):

1. Launch (`POST /v1/mining/operations`): the station must have a free rig (its active
   operations are fewer than `mining_rig_capacity`, which the `mining_docks` level gives), the
   asteroid must exist (`404 asteroid_not_found`), and the player must have scanned it
   (`409 scan_required`, decision D18). The request locks the asteroid after the
   station and reserves `min(cargo capacity, remaining units)` on it (`409 asteroid_exhausted`
   when that is nothing). Last, the settled station must not be over its storage capacity
   (`409 storage_full`, `isStationOverCapacity`, ADR-0007, section 8): the asteroid checks come
   first, so an asteroid that can give no haul is reported as such whatever the station holds.
   After that, while `station_constraints.launch_power_check` is true, the station must generate
   at least what its buildings other than the factories draw with the new rig away, each rig
   away adding its own draw (`P5-07`) (`409 insufficient_power`, `isLaunchUnderpowered`, ADR-0007, section 10). A rig that is already
   out is never stopped by the capacity or by power, and its cargo arrives in full. The
   reservation lowers the asteroid's units at once, depletes it at zero and refreshes the
   player's scan (ADR-0010). The request inserts an operation in `flying_to_destination`, with the
   reservation as `quantity_target`, the units left as `asteroid_remaining_units_at_launch`, the
   rig's cargo capacity, the one-way travel time as `travel_ms` (distance over the rig speed), the
   mining rate as `mining_rate_units_per_min` (the rig's mining speed times the docks' rate
   multiplier at their level, to the millionth, times the asteroid template's `yield_multiplier`, to the millionth again,
   `miningRateUnitsPerMin`, roadmap item `P5-02`) and the player's latest scan of the asteroid. The station's wake row moves to the arrival if it is
   the station's next change.
   A launch at an asteroid that a rig of the station flies to or mines is refused
   (`409 asteroid_has_rig`, ADR-0017).
   While every rig is out, the trip of a VIP joins `waitingTrips` instead (`orderMiningTrip`). The
   waiting trips term (`waitingTripsTerm`) launches the oldest one whose asteroid has no rig of the station at the instant a rig is home,
   after the cargo is credited, and drops a trip that a check refuses, with a journal entry.
2. Arrival, mining and return are phase ends of the simulation, each at its own
   `phase_finish_at` (`endDueMiningPhases`, section 4.12), whenever the station is next settled.
   Mining lasts the time the rig needs to mine `quantity_target` at the operation's
   `mining_rate_units_per_min`, so an upgrade of the docks during the trip does not change it. The
   return lasts `travel_ms` and adds the cargo, split by the asteroid template's composition, to
   the inventory.
3. Recall (`PATCH /v1/mining/operations/:operationId` with `{ action: 'recall' }`), allowed in
   `flying_to_destination` and `mining`:
   - The settle first ends every phase that is due, so a rig whose arrival is overdue is recalled
     as a mining rig, with the units it mined since its arrival, and a rig that is already home
     cannot be recalled. The request then locks the asteroid and gives the units of the
     reservation that the rig has not mined back to the asteroid, which is no longer depleted
     when it has units again, and refreshes the player's scan. `quantity_target` drops to the
     units mined, so the operation holds nothing more to give back.
   - Within 10 seconds of launch (`IMMEDIATE_OUTBOUND_RECALL_WINDOW_MS`), the operation completes
     at once, with nothing mined.
   - Later on the way out, the request sets `returning`. The return lasts as long as the rig has
     flown so far.
   - While mining, the rig keeps the units mined so far (by elapsed time at the operation's
     mining rate), and the request sets
     `returning`. The return lasts `travel_ms`.
   - An operation already `returning` answers `409 operation_not_recallable`. The station's wake
     row follows the new phase end, so no event is left pending.

The rig speeds come from `operational_rules.rig` of the `mining_docks` entry of
`gameconfig/buildings.json`, the rig count per level from its `level_scaling` entry for the stat that
`mining_rules.rig_slot_stat` of `gameconfig/asteroids.json` names, the docks' rate multiplier
per level from its entry for the stat that `mining_rules.mining_rate_stat` names, and the rig's cargo
per level from its entry for the stat that `mining_rules.rig_cargo_stat` names
(`miningDockRigConfig`, `services/mining-config.service.ts`). `miningDocksCapacity` reads all three at
the docks' level for the launch and the snapshot, and `mining.yieldMultipliers` of `StationRules` holds
the template's `yield_multiplier` for the launch.

### 4.12 Domain Package

`packages/domain` (`@beltwork/domain`) holds the pure game rules. It was created by roadmap item
`P1-02` with the first rules extracted from the API services, `P1-06` added the station
aggregate, `P1-07a` the station simulation (`simulateStation` and `nextChangeAt`), `P1-09` the
quantity type, `P2-01` the construction rules, `P3-02` the factory cycles, `P6-11` the hub pricing,
`P6-15` the delivery contracts and the Aldrin Cycler, `P6-02` the rules of the ledger, `P5-01`
the mining state machine, `P4-02` the storage capacity, `P5-04` the asteroid generation of the
belt, and `P5-06` the mining trip preview, which the web app also imports. Later items added the
power, heat and water of the station, the scanner range, the net worth of `P7-08` and the rest of
the market and contract rules; the table below lists every module.
[ADR-0002](adr/0002-package-boundaries.md) sets its place in the layering.

| Module                                       | Contents                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| -------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `src/quantity.ts`                            | `Quantity`, a whole number of units from 0 to `Number.MAX_SAFE_INTEGER` as a branded `number` ([ADR-0004](adr/0004-quantities-and-data-policy.md)), with `toQuantity`, `isQuantity`, `addQuantities` and `subtractQuantities`; and `consumeContinuously`, which burns an amount and its consumption remainder in millionths at a constant rate (ADR-0007, section 6), exactly and the same however the interval is split.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| `src/geometry/point.ts`                      | `Point` and `distanceUnits`, the one distance of the game (the API had three copies), and `portableDistanceUnits`, the same distance as a plain square root, which every engine rounds alike (the cycler maths uses it).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| `src/random/seeded.ts`                       | `seededRandom01`: a seeded random source (FNV-1a of the seed, then Mulberry32), the same on every platform. The cycler's path and the belt top-up draw from it.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| `src/trip/lines.ts`                          | The lines of a freighter trip: `TradeLine` (`sale`, `purchase`), `DeliveryLine` (`deliver`), their union `TripLine`, `isDeliveryLine`, and `TRIP_LINE_SIDES`, every side a stored line may have.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| `src/map/placement.ts`                       | Random placement in the world bounds under minimum-distance rules: `findConstrainedPoint` (with `within`, only in a disk, measured with `distanceUnits` like the scan range), `findPointWithFallback` (its fallback keeps only the required rules), `isFarEnoughFromPoints`, `randomIntInRange`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| `src/map/spawn-rules.ts`                     | `stationSpawnRules` and `asteroidSpawnRules`: the distances a new station or asteroid keeps from hubs, stations and asteroids. A station's hub distance is required, so the fallback keeps it. `stationSpawnBounds`: the part of the world at least the border distance from every side, where new stations are placed.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| `src/map/drift.ts`                           | The drift of the asteroids: `drawDrift`, a random direction and speed; `driftAt`, the place after a time, back in on the opposite side when it leaves the map; `driftOnLine`, the same without the edges.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| `src/world/asteroid-generation.ts`           | The belt top-up of `P5-04`: `planAsteroidBeltTopUp`, which plans the new asteroids from a seed (`seededRandom01`), the station scan guarantee first, then the target of asteroids that are not depleted, and reports what found no room; `selectWeightedTemplate`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| `src/mining/durations.ts`                    | `travelDurationMs`, `miningDurationMs` (both rounded up to the millisecond) and `minedQuantityByElapsedMs` (whole units, rounded down, and the whole target once the mining duration has elapsed).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| `src/mining/cargo.ts`                        | `allocateResourceBreakdown`: splits a haul into whole units per resource by the asteroid composition, with the largest remainder method.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| `src/mining/rig-capacity.ts`                 | `miningRigCapacityForLevel`: rig slots of the mining docks at a level.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| `src/mining/rig-cargo.ts`                    | `miningRigCargoForLevel`: the units one rig carries home at most from mining docks at a level, rounded down.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| `src/mining/rate.ts`                         | The mining rate (`P5-02`): `miningRateMultiplierForLevel`, the docks' rate multiplier at a level, and `miningRateUnitsPerMin`, the rig's speed times that multiplier (the docks' rate, to the millionth) times the asteroid's yield multiplier, to the millionth again, and `miningRateAtAsteroid`, that last product, which the web app applies to the docks' rate of the station snapshot (`P5-06`). The launch stores the rate on the operation. `rate.test.ts` holds the table of hauls by template and docks level.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| `src/mining/occupancy.ts`                    | `findsAsteroidOccupied` and `asteroidOccupiedUntil`: which rig mines an asteroid, from the operations of every station there, whatever the order in which the stations are settled (ADR-0017).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| `src/mining/haul.ts`                         | `miningHaulUnits`: the units a launch reserves (ADR-0010), the rig's cargo at most the units left. The launch and the trip preview read it.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| `src/mining/trip-preview.ts`                 | `previewMiningTrip` (`P5-06`): what a launch now would reserve, its split into resources, the one-way flight, the mining and the round trip, from the same functions as the transitions, or `null` when the launch would reserve nothing. The web asteroid panel shows it; `trip-preview.test.ts` checks it against the transitions.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| `src/mining/home-at.ts`                      | `miningOperationHomeAt` (`P5-06`): the instant an active operation's rig is home if nothing recalls it, from its phase, the phase's end, its haul, its rate and its flight time, as the transitions date the phases that follow. The web mining cards show it.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| `src/scanner/range.ts`                       | The scanner rules (D18, `P5-03`): `scannerRulesFromCatalog` reads the range stat that `scan_rules.scan_range_stat` of `asteroids.json` names; `scanRangeUnits` and `stationScanArea` give a station's range, the largest of its built scanners, measured from the station; `isInScanArea` and `scanRefusal` decide a scan (`scanner_required`, `out_of_range`).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| `src/mining/operation.ts`                    | `MiningOperation`, one rig's trip as an immutable value, with its asteroid's template and the reason it flies home by itself (`returnReason`), its phases (`MINING_PHASES`), return reasons (`MINING_RETURN_REASONS`) and `MiningRig`; `assertMiningOperation` (throws `invalid_mining_operation`), `isMiningOperationActive` and `miningPhaseEndsAt`, the instant the operation changes by itself.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| `src/mining/transitions.ts`                  | The state machine of an operation (`P5-01`, `P5-08`): `launchMiningOperation` (refusals, in this order, `no_available_mining_rig`, `asteroid_not_found`, `scan_required`, `asteroid_exhausted`, `asteroid_has_rig`, `storage_full`, `insufficient_power`), which reserves the haul and fixes the mining rate, `arriveAtAsteroid`, which turns the rig back at an occupied asteroid (`occupancy.ts`, ADR-0017), `completeMining` and `returnHome`, and `recallMiningOperation` (refusal `operation_not_recallable`, `miningRecallRefusal`), which releases the unmined part. Each returns the new operation, the units moved between the asteroid and the operation, the cargo and the journal entries. `transitions.property.test.ts` checks that units are conserved and that the order and delay of the phase ends do not change the cargo.                                                                                                                                                                                                                                                                                                                                                                       |
| `src/mining/phase-ends.ts`                   | `endDueMiningPhases(operation, at, rules)` (`P5-09`): applies every phase end of an operation up to an instant, each at its own `phaseFinishAt`, and returns the operation, the cargo that came home and the journal entries. `MiningRules` holds the composition of each asteroid template.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| `src/mining/journal.ts`                      | `MiningJournalEntry`: a rig arrived (with its outcome) or came home with cargo. Since `P5-09` these kinds are part of `StationJournalEntry`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| `src/buildings/level.ts`                     | `assertBuildingLevel`: the one check that a building level is a whole number of at least 1, shared by the rules that read a level.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| `src/buildings/level-scaling.ts`             | `evaluateStat`: value of a `level_scaling` entry of `buildings.json` at a level, for all three growth forms, and `findLevelScaling`, which finds the entry of a stat.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `src/construction/level-cost.ts`             | `constructionCost` and `constructionDurationMs`: cost (whole units per resource) and duration (whole seconds, in milliseconds) of a level, `base * multiplier ^ (level - 1)` rounded up, plus the `level_extra_costs` the level has reached (`P3-09`), such as `station_parts` at higher levels, and the `stat_increase_costs` of a level that raises their stat (`P5-07`), such as the `rig_kits` of a mining docks level that adds a rig slot ([ADR-0005](adr/0005-construction-rules.md)).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| `src/construction/prerequisites.ts`          | `parsePrerequisite` (`"life_support:1"`), `isPrerequisiteMet`, `unmetPrerequisites` and `unmetLevelPrerequisites` (those of one level), against the built levels of a station.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| `src/construction/queue.ts`                  | `BUILDING_STATUSES` and `BuildingStatus` (`constructing`, `idle`, `upgrading`), `CONSTRUCTION_QUEUE_SLOTS` (one job per station, decision D4), `constructionJobCount` and `isConstructionQueueFull`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| `src/station/state.ts`                       | `StationState`, the station aggregate (section 4.13), with `stationBuildingStatus`, `stationBuildingLevels`, `findStationBuilding`, `findBuiltStationBuilding` (none while under construction), `withMiningOperation` and `replaceMiningOperation`, `stationRigsAway` (its operations that are not completed), `isTradeTripActive`, and `assertStationState`, which checks its invariants. Each building carries its factory job, or `null`, and the station its active mining operations. Each resource it burns carries its consumption remainder in millionths, and the station its constraint condition records (`P4-07`).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| `src/station/simulate.ts`                    | `simulateStation(state, from, to, rules)`: step 3 of the settle sequence (section 6). It brings a station to an instant and returns the new state with its journal entries. `runStartPass(state, rules)`: the start pass that the settle runs after every command, before it saves. See below.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| `src/station/next-change.ts`                 | `nextChangeAt(state, rules)`: the earliest instant at which the station changes without a command, or `null`. The simulation stops there, and the station snapshot sends it as `next_change_at`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| `src/station/term.ts`                        | `StationTerm`, one rule of the simulation, with its optional continuous part (`advance`), fast path (`skipAhead`) and `quiet` flag (no wake for its changes alone), and `STATION_INSTANT_STEPS`, the order of the six steps at one instant (ADR-0006, section 6).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `src/station/wake.ts`                        | `nextWakeAt(state, rules)`: the instant the wake event of section 6 is due, never before `nextChangeAt`; the first change of a term that is not quiet or that writes a journal entry, looked for up to `wakeWindowEnd` (`STATION_WAKE_WINDOW_MS`, six hours).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| `src/station/station-terms.ts`               | `STATION_TERMS`, the list of terms that `simulateStation` and `nextChangeAt` run. A new rule is a module in `src/station/terms/` and one entry here.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| `src/station/rules.ts`                       | `StationRules`, the game config that the simulation reads (the blueprints, the speed and efficiency `level_scaling` entries of each building that runs one, the largest batch, the storage rules, the consumption rates, the power rules, the heat rules, the life support rules and the efficiency floor, and the asteroid compositions), and `stationRulesFromCatalog(catalog)`, which builds it from the catalog.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| `src/station/storage.ts`                     | The storage rules of ADR-0007, section 8 (`P4-02`): `StorageRules` (unit volumes in whole cm3 and the capacity stat of each building type that scales it), `cubicMetresToWholeCm3`, `buildingCapacityCm3` (the capacity of one building, none while it is under construction), `storageCapacityCm3`, `storageUseCm3`, `exceedsCapacity` and `isStationOverCapacity`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| `src/station/water.ts`                       | The water burn of ADR-0007, section 6 (`P4-03`): `ConsumptionRules` (the rates of each building type in millionths of a unit per millisecond), `burnRates`, `fuelMillionths`, `isBuildingSupplied`, `burnFor`, which burns an interval exactly with the consumption remainders, and the dry and fits instants (`dryAfterMs`, `fitsAfterMs`, `nextConsumptionChangeAt`), and `burnedResources`, each burned resource with its total rate, whether it is dry and its dry instant, for the station status.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| `src/station/power.ts`                       | The power balance of ADR-0007, sections 2 to 4 and 10 (`P4-03`): `PowerRules` (the role and draw of each building type and the launch check), `isBuildingActive` (the state of section 2, which decides both the draw and the heat of a building), `buildingDrawW`, `buildingGenerationW`, `stationPowerBalance`, `powerPermille`, `essentialDemandWithNewRigW` and `isLaunchUnderpowered`. The rig dock is active while `stationRigsAway` is above 0, and then draws its `active_kw` plus `active_kw_per_rig` for each rig away (`P5-07`). Power has no term: it changes only at instants that other terms report.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| `src/station/heat.ts`                        | The heat balance of ADR-0007, section 5 (`P4-04`): `HeatRules` (the idle and active heat of each building type and the dissipation stat), `wholeMilliHps`, `buildingHeatMhps`, `buildingDissipationMhps`, `stationHeatBalance` and `heatPermille`. Heat is in whole thousandths of a heat unit per second and has no term either.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `src/station/efficiency.ts`                  | The station efficiency factor of ADR-0007, section 7 (`P4-04`): `stationFactorPermille` (the floor while life support is dry, `max(floor, min(power, heat))` otherwise), `efficiencyFloorPermille` and `stationEfficiency`, the two balances, whether life support is dry and the three factors of a station at one instant, and `stationSlowdownReason` (`P4-06`), the one reason of section 7 why a station runs below full speed (`SLOWDOWN_REASONS`). `permille.ts` holds `PERMILLE` and `coveragePermille`, the share of a demand that a supply covers, which both factors use.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| `src/station/permille.ts`                    | `PERMILLE` and `coveragePermille`: the whole thousandths in which the power, heat and station efficiency factors of ADR-0007 (sections 4, 5 and 7) are counted.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| `src/station/life-support.ts`                | Life support (`P4-05`, ADR-0007, sections 6 and 7): `LifeSupportRules` (the gate stat of each building type that scales it, which makes it life support), `isBuiltLifeSupport`, `isLifeSupportDry`, which holds the station factor at the floor, and `factoryLevelGate`, the gate of a building type on a station (the allowed level for a factory, nothing for another type), which the upgrade command and the station snapshot read.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| `src/station/status.ts`                      | `stationStatus` (`P4-06`): the constraint figures of a station at the instant of its state, which the station snapshot shows: the balances and factors of `stationEfficiency`, the slowdown reason, the storage use (capped at `Number.MAX_SAFE_INTEGER`) and capacity, the burned resources and the factory level that life support allows.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| `src/station/level-effects.ts`               | `buildingLevelEffects` (`P4-06`): the stats that a building type gives (`BUILDING_LEVEL_EFFECT_KINDS`: supplied generation, dissipation, storage capacity, factory level gate, rig cargo) at a current level and at the next one, computed by the same functions as the station rules, for the next level of the station snapshot.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| `src/station/factory.ts`                     | The factory job (`FactoryJob`: `pending`, `running` with its `FactoryCycle`, `blocked` with its reason, `completed`) and the rules of ADR-0006: `factoryCycleDurationMs`, `factoryOutputPermille`, `cycleOutput` (whole units and the remainder in thousandths), `factoryStartBlocker`, `assertFactoryJob` and `removeUnrunnableFactoryJobs`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| `src/station/production.ts`                  | The production commands of ADR-0006, section 7: `startFactoryJob` (checks the building, the blueprint, the level, that no job is active, and the batch size, and places the new job as `pending`) and `stopFactoryJob` (removes the job and gives back the inputs of a running cycle). Each returns the new state or a refusal with the API error code.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| `src/station/factory-floor.ts`               | `FactoryFloor`, the mutable working copy of a station's factories, on which both factory terms and the fast path run the steps of an instant. It completes and starts cycles, applies the station factor and observes the constraint conditions of the fast path (`observeConditions`). The `floor-*.ts` modules below are its parts, and nothing else uses them.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `src/station/floor-inventory.ts`             | `FloorInventory`: the amounts of the floor in an array indexed by resource, and whether they are over the storage capacity.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| `src/station/floor-burn.ts`                  | `FloorBurn`: the continuous consumption of the floor, with its remainders, the instant it has burned to and the next instant at which consumption changes the station.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| `src/station/floor-efficiency.ts`            | `FloorEfficiency`: the factors of `stationEfficiency` on the floor, from the load of every building in each of its states, which it computes once.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| `src/station/floor-job.ts`                   | `FloorJob`, the mutable copy of one factory job, and the conversions from and to a `FactoryJob`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| `src/station/vip.ts`, `vip-speed.ts`         | `isVip(state, at)`, and the speeds VIP gives to what starts at an instant: `stationBuildSpeed` for constructions and upgrades, `launchedCraft` for rigs and freighters.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| `src/station/terms/vip-end.ts`               | The term that writes the journal entry at `vipUntil`. Nothing else changes then: what started keeps its times.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| `src/station/drift.ts`                       | What the thrusters give (ADR-0020): `driftAbility` (speed, longest course and burn), `driftConsumption`, and `doJobsMoveDrift`, which keeps the factory fast path off while a job uses or makes what the course burns.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| `src/station/terms/station-drift.ts`         | `stationDriftTerm` (step `drift`): parks the station at the end of its course, stops it where it runs dry, and lets it go on.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| `src/station/commands/set-course.ts`         | `setStationCourse` and `courseEnd`, the spot where a course may end (`parkingArea`).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| `src/map/station-course.ts`                  | `stationPositionAt`, `stationArrivalAt` and `stationParkingSpot`: where a station is, when it arrives and the spot it keeps.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| `src/station/terms/*.ts`                     | The terms: `waterConsumptionTerm` (`water-consumption.ts`), which burns water continuously and reports the dry and fits instants; `upgradeCompletionTerm` (`upgrade-completion.ts`), which completes a construction or an upgrade at its `finishAt`; `factoryCycleEndTerm` (`factory-cycle-end.ts`), which adds the outputs of a cycle at its end and has the fast path; `miningPhaseEndTerm` (`mining-phase-end.ts`), which ends the phases of the mining operations and adds the cargo of a rig that comes home, in the same step as the cycle ends; `tradeTripTerm` (`trade-trip.ts`), which releases a trade trip's proceeds at its `arriveAt` and delivers its goods at its `returnAt` (`P6-13`), in the same step after the mining term; `factoryStartPassTerm` (`factory-start-pass.ts`), which starts or blocks factory jobs in slot order; `stationFactorTerm` (`station-factor.ts`, step `station_factor`, `P4-04`), which fixes the duration of every cycle that started at the instant with the station efficiency factor; `stationConditionsTerm` (`station-conditions.ts`, step `conditions`, `P4-07`), which opens, clears and closes the condition records of the journal and writes their entries. |
| `src/station/journal.ts`                     | `StationJournalEntry`, what the simulation reports for the player's journal: `building_construction_completed` and `building_upgrade_completed`, each dated at its finish, the mining entries of `MiningJournalEntry`, dated at their phase end, `trade_trip_arrived` and `trade_trip_returned` for a trip to a hub and `delivery_trip_arrived` and `delivery_trip_returned` for a trip to the cycler (`P6-17`), dated at a trip's `arriveAt` and `returnAt`, and the factory entries `factory_first_cycle_finished`, dated at the end of a job's first cycle, `factory_batch_finished`, dated at the end of a batch's last cycle, and `factory_blocked`, dated at the start pass that blocked a job (`P3-07`), and the constraint entries of `P4-07`, `station_throttled`, `storage_over_capacity`, `resource_dry` and `station_condition_cleared`, dated at the instant a condition begins and at the end of its hold.                                                                                                                                                                                                                                                                                            |
| `src/station/conditions.ts`                  | The condition records of `P4-07`: `STATION_CONDITION_HOLD_MS`, `STATION_CONDITION_KINDS`, `stationConditionKey`, `observeStationConditions` (the conditions that hold in a state), `StationConditionWatch`, which opens, continues, clears and closes the records and writes their entries, and `assertStationConditionRecords`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| `src/station/commands/build.ts`              | `buildStationBuilding`, the build command (ADR-0005): it adds a building at level 0 with its construction and takes the cost of level 1, or returns the first refusal (`building_type_already_exists`, `slot_occupied`, `prerequisite_not_met`, `construction_queue_full`, `insufficient_resources`).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `src/station/commands/upgrade.ts`            | `upgradeStationBuilding`, the upgrade command (ADR-0005): it starts the upgrade of a built building to its next level and takes the cost of that level, or returns the first refusal (`building_not_found`, `building_under_construction`, `building_already_upgrading`, `max_level_reached`, `prerequisite_not_met`, `life_support_level_too_low` for a factory, `construction_queue_full`, `insufficient_resources`).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| `src/station/commands/cancel.ts`             | `cancelStationConstruction`, the cancel command (ADR-0005): it stops the running construction (removing the building) or upgrade of a building and gives the cost of the level it would have reached back, or returns the refusal (`building_not_found`, `construction_not_running`).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `src/station/commands/move.ts`               | `moveStationBuilding`, the move command: the building takes a slot, and what holds the slot, a building or a waiting construction, takes its old one.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `src/station/commands/cost.ts`               | `resourceShortfall` (the units an inventory lacks to pay a cost) and `debitCost` (takes a cost it can pay), shared by the build and upgrade commands, and `refundCost` (gives a cost back), used by the cancel command.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| `src/station/commands/discard.ts`            | `discardGoods`, the discard command: it takes up to an amount of a resource out of the inventory for nothing, or returns the refusal (`insufficient_inventory`) when the station holds none.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| `src/station/commands/trade-trip.ts`         | `commitTradeTrip`, the station side of the trade trip commit (ADR-0009, section 8; `P6-05`): it checks the Trade Dock, a free freighter, the cargo of each leg, the goods sold and the storage left for the goods bought, then the credits (`insufficient_funds`), and adds the `outbound` trip launched at the settle instant, takes the goods sold and moves the credits of `tradeTripCommitCredits`. `tradeTripStationRefusal` gives the first station refusal without the price; `tradeTripLegMs` is the one-way flight time.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `src/station/construction-queue.ts`          | The construction queue: `plannedBuildings` and `plannedBuildingLevels` (the station once every job is done), `queuedJobBlocker`, `isConstructionQueueSound` and `startNextConstruction`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| `src/station/commands/order-construction.ts` | `orderBuild` and `orderUpgrade`, which start a job or queue it for a VIP, `cancelRunningConstruction` and `cancelWaitingConstruction`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| `src/station/commands/mining-trip.ts`        | `launchMiningTrip`, `orderMiningTrip`, which launches a rig or queues the trip for a VIP, `moveAsteroidUnits`, `waitingTripLimit` and `cancelWaitingTrip`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| `src/station/terms/waiting-trips.ts`         | `waitingTripsTerm`, which launches the waiting trips when a rig is home, and `waitingTripAsteroidIds`, the asteroids a settle must lock for it.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| `src/station/vip.ts`                         | `isVip(state, at)`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| `src/construction/blockers.ts`               | `constructionBlockers`: every reason a level may not start (`max_level_reached`, `prerequisite_not_met`, `life_support_level_too_low` when the caller gives the factory gate, `construction_queue_full`). The build and upgrade commands call it.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `src/construction/factory-gate.ts`           | `allowedFactoryLevel`, the life support gate (`P4-05`): the highest level a factory of a station may reach, the largest `buildingFactoryGate`, the stat that `station_constraints.factory_gate_stat` names at the level of a built building that scales it, rounded down. The upgrade command gives it to `constructionBlockers` for a factory, through `factoryLevelGate`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| `src/hub/parameters.ts`                      | `HubCommodityParameters`, the pricing parameters of one commodity at one hub, and the checks of parameters, stocks and trade quantities.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| `src/hub/pricing.ts`                         | Hub prices (roadmap section 12, point 2): spot, bid, ask, price range, tradable quantities, the curve integral, `quoteSale` and `quotePurchase`. See below.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| `src/hub/trip.ts`                            | `quoteTrip`: prices every line of a trip against one hub, with the commission on sales, the totals and the new stocks, or a typed refusal; and the committed trip (`P6-13`, `P6-17`): `TradeTrip`, the union of `HubTradeTrip` (destination `hub`, with `HubTradeTripLine`s) and `DeliveryTrip` (destination `cycler`, with its contract week, its meeting point and `DeliveryTripLine`s), told apart by `isDeliveryTrip` and `isDeliveryTripLine`, and its phase (`TRADE_TRIP_PHASES`: `outbound`, `returning`, `completed`), `tradeTripCommitCredits` (the credits a commit moves: the gross proceeds, the commission, the delivery rewards, the purchases paid from the transit credits and from the wallet, and what stays in transit), `tradeTripTransitCredits` (what the trip leaves in transit: the net proceeds plus the rewards minus the purchases, at least zero), `tradeTripCargoHome` (the goods of its purchase lines) and `tradeTripNextChangeAt`.                                                                                                                                                                                                                                                  |
| `src/hub/trade-dock.ts`                      | The Trade Dock (ADR-0009, section 7; `P6-07`): `tradeDockRulesFromCatalog` reads its freighter, its two level stats and `min_commission_rate`; `stationTradeDockLevel` (zero without a built dock), `maxActiveFreighters`, `saleCommissionRate` (the larger of the level's `commission_rate` and the floor) and `tradeDockLevelStats`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| `src/contract/reputation.ts`                 | `reputationBonusPlaces` and `reputationBonus`: who gets the bonus at the end of a week, and how much (ADR-0022).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| `src/contract/week.ts`                       | `WEEK_MS` and `weekOf`: the contract week, the ISO week in UTC, `[opensAt, closesAt)`; `templateOfWeek`, the template whose turn it is.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| `src/contract/input.ts`                      | `assertWholeInRange`: the check of a whole number in a range that every contract rule shares, refusing with `invalid_contract_input`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `src/contract/cycler.ts`                     | The Aldrin Cycler (ADR-0011, sections 2 and 7): `cyclerPath`, `cyclerPosition`, `meetCycler`, `lastDeliveryInstant` and `closestApproach`. See below.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `src/contract/controller.ts`                 | The weekly controller (ADR-0011, section 5): `contractPriceRange`, `activePlayerDays`, `contractBudget`, `nextReward`, `contractDemand` and `sizeContract`, which runs the four for a new contract.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| `src/contract/delivery.ts`                   | `quoteDeliveryTrip`: the rewards, the new progress and the trip times of a delivery trip, or a typed refusal; and `deliveryAllowed`, the Trade Dock gate.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| `src/contract/leaderboard.ts`                | `rankContributions`: the participation leaderboard of a contract, a total order.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| `src/net-worth/net-worth.ts`                 | `netWorthCalculator`, the net worth of a player at the base values of the config (credits, inventory, goods on freighters and the construction cost of every paid building level), with `paidBuildingLevel`; `stationNetWorthHoldings`, what a station aggregate holds in the form the calculator counts, which the settle stores; and `rankScores`, the order of the leaderboard, with shared ranks ([ADR-0012](adr/0012-net-worth-leaderboard.md)).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `src/ledger/accounts.ts`                     | The account kinds of the ledger ([ADR-0008](adr/0008-currency-and-ledger.md), section 2): `ACCOUNT_KINDS`, the player kinds (`wallet`, `transit`) and the system kinds (`hub`, `contract`, `treasury`), and `LedgerAccount`, what a movement check needs to know of an account.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| `src/ledger/entry-kinds.ts`                  | `LEDGER_ENTRY_KINDS` and `LEDGER_ENTRY_KIND_RULES`: the tag of every entry kind (`faucet`, `sink` or `transfer`) and the account kinds its movements may leave and reach (ADR-0008, section 4), with `ledgerEntryTag`, `isAllowedMovement` and `moneySupplyChange`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| `src/ledger/transaction.ts`                  | `ledgerPostings`: checks the movements of one ledger transaction and turns each into a negative and a positive posting of its kind, so the postings sum to zero; and `accountBalanceChanges`, the net change of each account, in ascending account id.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| `src/errors.ts`                              | `DomainError`, the error a rule throws when it refuses its input, with a stable `code` from `DOMAIN_ERROR_CODES` and nothing about HTTP.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |

- Station simulation (`P1-07a`): `simulateStation(state, from, to, rules)` requires `from` to be the
  state's `lastSimulatedAt` and `to` to be a whole millisecond not before it, and otherwise throws
  `invalid_simulation_interval`. It repeatedly takes the earliest instant that any term of
  `STATION_TERMS` reports (`StationTerm.nextChangeAt`), stops when there is none up to `to`, and
  otherwise runs the continuous part of the terms (`advance`, which the water term has) up to that
  instant and then every term's `applyAt` there, in the steps of `STATION_INSTANT_STEPS`
  (`level_changes`, `arrivals`, `launches`, `start_pass`, `drift`, `station_factor`, `conditions`) and in list order
  within a step.
  A change due at `to` is applied. The result is the state at `to`, with `lastSimulatedAt` set to
  `to`, and the journal entries in the order the changes were applied, each dated at its own
  instant. A term that still reports an instant it has just applied would loop forever, so the
  simulation throws a plain `Error` naming it. A change that a stored state holds overdue (an
  upgrade that finished at or before `lastSimulatedAt`, possible for rows written before the settle
  sequence) is applied at its own instant without moving `lastSimulatedAt` back, and `nextChangeAt`
  returns that past instant until it is applied. The journal entries are domain values
  (`StationJournalEntry`); turning them into `player_journal_entries` rows, with the catalog's
  display names, is the job of the settle use case (`toStationJournalRecord`,
  `apps/api/src/application/station-journal-records.ts`). Every term method and the simulation
  take the game config as their last argument, a `StationRules` (`P3-02`). A term may have a fast
  path, `skipAhead`: when it reports the earliest instant and no other term reports
  one before the next instant of the others (or before `to`, included), the simulation lets it
  apply that whole run of its own instants at once, with what every other term would change at
  them. A fast path stops before the next instant of any other term, also one that its own run
  moves (the burn of water that a cycle takes moves the dry instant), and applies the continuous
  part of the terms it names in `skipAheadAdvances`; the simulation runs the continuous part of
  the other terms over the skipped span in one piece. Its result must equal the instant-by-instant
  replay, which the property tests check.
- Water and power (`P4-03`, [ADR-0007](adr/0007-station-constraints.md), sections 4 and 6): every
  built building with `consumes_per_sec` burns its resources continuously, in millionths of a unit
  per millisecond. The fuel of a resource is its amount in millionths plus its consumption
  remainder, a unit leaves the inventory at the first millisecond in which it starts to burn, and
  the burn of an interval is `min(fuel, rate * t)`, so it is exact and the same however the
  interval is split. `nextChangeAt` reports the dry instant of a burned resource and, while the
  station is over capacity, the fits instant at which burning brings it back to capacity, where a
  job blocked with `storage_full` starts. A generator gives its generation stat while it is
  supplied and its `dry_power_kw` once it is dry. Draws are whole watts: the idle draw of every
  building, the blueprint draw of a running factory and the active draw of the docks while a rig
  is away, each scaled to the level. `powerPermille` is the power factor in thousandths.
- Heat and the station factor (`P4-04`, [ADR-0007](adr/0007-station-constraints.md), sections 5
  and 7): heat is whole thousandths of a heat unit per second, the idle heat of every building,
  the blueprint heat of a running factory, and the active heat of the docks while a rig is away and
  of a supplied reactor, each scaled to the level; the radiators' stat at their level dissipates
  it. `isBuildingActive` decides the state of a building once for its draw and its heat. The
  station factor is `max(floor, min(power, heat))` in thousandths, with the floor of
  `station_constraints.efficiency_floor`. The start pass starts a cycle at full speed, and the
  station factor term, the one term of step `station_factor`, then fixes the duration of every
  cycle that started at the instant from the state after the start pass, so the factor counts the
  draw and the heat of those cycles too. A running cycle keeps its duration when the factor
  changes later. Since `runStartPass` runs that step too, a command fixes the cycles that start at
  its instant with the factor of the state after the command, also a cycle that the settle before
  it started at the same instant. The factor has no instant of its own: it changes only at a level
  change, a cycle start or end, a rig launch or return, an arrival or a dry instant. While life
  support is dry (`P4-05`, `isLifeSupportDry` in `station/life-support.ts`: a built building that
  scales `station_constraints.factory_gate_stat` lacks a resource it consumes, whole units and
  remainder) the factor is the floor whatever power and heat, and nothing stops (D17).
- Factory production (`P3-02`, [ADR-0006](adr/0006-factory-jobs.md)): a building of the aggregate
  has at most one `job`. At a cycle end (step `arrivals`) each output line adds the whole units of
  `amount * outputPermille + remainder` thousandths and keeps the rest as its remainder; a batch
  job that reaches its target becomes `completed` and drops its remainders, any other `pending`. The start pass (step
  `start_pass`) then goes through the buildings in ascending slot order: a `pending` or `blocked`
  job takes its inputs and starts a cycle at the instant when the station is not over capacity
  and holds all of them, and any other is `blocked`, on `storage_full` when the station is over
  capacity and on `missing_inputs` otherwise (`P4-02`, ADR-0007, section 8). The capacity is the
  sum of the stat that `station_constraints.storage_capacity_stat` names over the buildings at
  their level, rounded down to whole cubic centimetres, so a station without storage has none.
  The use is the sum of `amount * volume` over the inventory, and exactly full is not over. A
  cycle end adds its outputs in full, above capacity too. A cycle's duration,
  `ceil(base_duration_sec * 1000 * 1000 / (speed * station_permille))` milliseconds with the
  station factor of its start (`P4-04`), and its output efficiency,
  `round(1000 * efficiency)` thousandths, come from the building's level at its start and stay
  fixed until it ends. The start pass runs at every instant, so a blocked job retries at every
  later change of the station. `runStartPass` runs steps 3 to 5 at `lastSimulatedAt`; the settle
  use case runs it after every command, so a command that placed a job or changed the inventory, a
  level or a job needs no call of its own. A stored state never holds
  a `pending` job (`assertStationState` refuses one), and a stored blocked job that could start is
  reported by `nextChangeAt` as due at `lastSimulatedAt`. The fast path of the cycle end term
  replays a run of cycle ends on one `FactoryFloor`, which holds the inventory as an array indexed
  by resource, burns water between two cycle ends and applies the station factor at each start
  (`applyStationFactor`). The floor computes the load of each building once and skips the factor
  while it would be full speed with each job's building at its larger load and the generators and
  life support are supplied, and gives the efficiency floor while life support is dry. Otherwise it
  keeps the factor of each combination of running jobs and supplied generators that it has met, and
  each job keeps the duration of its last factor. 30 days of a refinery
  feeding an assembler that takes water, with a reactor and life support burning it and radiators
  that keep the factor at full speed, settle in about 13 ms at level 1 and 32 ms at level 10, and
  in about 38 ms at level 10 with radiators at level 7, which hold the factor at 937
  (`station/simulate.bench.ts`, `npm run bench -w @beltwork/domain`, which fails above 50 ms;
  measured on a quiet machine, and a busy one can double them; before `P4-03`, without the burn,
  about 7 ms and 18 ms). The journal
  records the changes of a job, not its cycles (`P3-07`): `FactoryFloor` writes a
  `factory_first_cycle_finished` entry at the end of a job's first cycle, a
  `factory_batch_finished` entry when a batch reaches its target, and the conditions step writes a
  `factory_blocked` entry at the end of an instant at which the start pass blocked a job whose
  condition has no record (`P4-07`, see the next item), so a job that
  retries at every later instant writes one entry, and the per-instant terms, the fast path and
  `runStartPass` return the same entries, at any station factor. A job that resumes and blocks
  again continues the condition record of its first block (`P4-07`, see the next item), so a
  factory that a slower one feeds writes one entry when it first blocks and one summary once its
  waits stop, not one per cycle. `nextChangeAt` reports every cycle end, but the factory
  terms are quiet (`StationTerm.quiet`, `P3-08`): the wake is due at a batch that finishes or a job
  that becomes blocked, not at each cycle end (`nextWakeAt`, ADR-0003, section 3). A job whose blueprint the config no longer
  runs in its building makes the simulation throw `invalid_station_state`; the settle use case
  removes such jobs with `removeUnrunnableFactoryJobs` after it loads a station (section 6).
- Constraint conditions (`P4-07`, [ADR-0007](adr/0007-station-constraints.md), section 9):
  the station keeps a record per condition (`StationState.conditions`, `station/conditions.ts`):
  the station throttled while a factory job is not completed, storage over capacity, a burned
  resource dry, and a factory job blocked. The term of step `conditions`
  (`stationConditionsTerm`, quiet) observes them after the station factor. A condition that begins
  opens a record and writes its `warning` entry (`station_throttled`, `storage_over_capacity`,
  `resource_dry` or `factory_blocked`); one that clears marks its record cleared; one that comes
  back within `STATION_CONDITION_HOLD_MS` (30 minutes) continues its record and counts one more
  occurrence. A record that has stayed cleared for the hold closes at the end of it and writes a
  `station_condition_cleared` entry with the counts, which `nextChangeAt` reports as a change
  (a blocked job writes it only when it blocked more than once). `runStartPass` runs the step too,
  and the fast path of the factory floor observes the conditions at each cycle end it replays,
  after the station factor (`FactoryFloor.observeConditions`), and stops at a close instant, so the entries are the same
  however a settle is split. The floor observes again only after a cycle end at which a job
  blocked, started after a block or completed, a burned resource ran out or came back, or the
  station crossed its capacity, so the watch costs the benchmark above, whose jobs never block,
  between 5 and 12 percent of its settle time (measured against the commit before `P4-07` on one
  machine, the least of 40 runs each; the figures above were measured before it). A station whose
  assembler at level 10 waits for a refinery at level 1 at almost every cycle observes at almost
  every cycle end: its 30 days took about half as long again as before `P4-07`, and still less than
  the level 10 case of the benchmark, which runs more cycles.
- Trade trips (`P6-13`, [ADR-0009](adr/0009-hub-markets.md), section 5, and `P6-17`,
  [ADR-0011](adr/0011-delivery-contracts.md), section 7): the aggregate holds the station's trips
  to hubs and to the cycler that were not completed when it was loaded and its owner's two balances,
  `walletCredits` and `transitCredits`. The trade trip term reports a trip's `arriveAt` while it is
  `outbound` and its `returnAt` while it is `returning`. In step `arrivals` it moves what the trip
  left in transit (`tradeTripTransitCredits`) to the wallet at `arriveAt`, and adds the goods of its
  purchase lines to the inventory at `returnAt`, above the storage capacity too (D7), so the start
  pass of that instant can use them. The term comes after the mining phase end term in
  `STATION_TERMS`: both add to the inventory in step `arrivals`, and additions commute, so the
  place only puts the trip entries of an instant after the mining entries. Water a trip brings home
  moves the dry and fits instants of the water term, which reports them again from the state after
  the return. Each step moves the phase on, so it runs once, and writes a
  journal entry dated at its own instant; the entries of one instant are in trip id order. The
  term reads nothing of the hub, the contract or the contract week: every price, every reward and
  the times of every trip were fixed at commit. A delivery trip releases its reward at `arriveAt`,
  the stored meeting with the cycler, writes `delivery_trip_arrived`, and comes home empty at its
  stored `returnAt`, writing `delivery_trip_returned`; its two legs may differ. A completed trip
  stays in the state in phase `completed` until the state is saved. `assertStationState` also
  checks the trips (two legs of one duration for a hub, a return no earlier than the meeting, a
  contract week and a finite meeting point for the cycler, a phase the station has reached, whole
  lines of the trip's destination, each contract once) and that the transit balance covers what
  the `outbound` trips release.
- Hub pricing (`P6-11`): `spotPrice`, `bidPrice` and `askPrice` give the prices at a stock,
  `priceRange` the bid at the maximum stock and the ask at a stock of zero, and
  `tradableQuantities` the largest sale (`max(0, maxStock - stock)`, and zero at any stock for a
  commodity whose `hubBuys` is false) and the largest purchase (the stock). `hubBuys` is an optional
  parameter, true when absent (`hubBuysCommodity`); it changes no price. `curveValue` is the integral of the spot price between two stocks, evaluated with
  `expm1`, and `saleValue` and `purchaseValue` are the real-valued totals of a trade with the
  spread. `quoteSale` and `quotePurchase` round them to whole credits in the hub's favour (down for
  a sale, up for a purchase, and never less than one credit for a purchase) and refuse a line that
  would take the stock above the maximum or below zero with `hub_stock_limit` and the largest
  quantity that fits. `valueErrorBound` bounds the
  floating-point error of a real-valued total. `quoteTrip` prices a whole trip against one hub: each
  line on the stock before the trip (a commodity appears at most once), the commission on each sale
  line (`saleCommission`, rounded up), the totals and the new stocks, or a refusal
  (`commodity_not_traded` for a commodity the hub does not list and for a sale line of one it does
  not buy, `hub_stock_limit` with every line that does not fit, or `price_moved` with the fresh
  quote when a line is worse than its `limitTotalCredits`). After the stock limits it also refuses a
  sale whose proceeds after commission are zero with `zero_proceeds`
  ([ADR-0013](adr/0013-market-abuse-guards.md)). No cap limits a line or a player beyond the stock
  limits and the freighter. Stocks, quantities and credits are whole
  numbers, parameters are arguments and no function takes a time. A refusal is a returned value,
  not an error. The hub state of the API (section 4.16) prices `GET /v1/hubs` and the retune rows of
  the world bootstrap with these functions.
- Delivery contracts (`P6-15`, [ADR-0011](adr/0011-delivery-contracts.md)): instants are whole
  milliseconds since the Unix epoch, and `weekOf` gives the week that contains one. `cyclerPath`
  draws a week's path from `seededRandom01("<cycler.seed>:<opensAt>")` in the order of the ADR
  (direction, entry fraction, exit fraction), and `cyclerPathFromRandom` draws it from any source.
  `cyclerPosition` is `entry + u * (t - opensAt)`, kept between the entry and the exit point.
  `meetCycler` solves `a * tau^2 - 2 * b * tau - d = 0` for the earliest meeting, as
  `(b + sqrt(b^2 + a * d)) / a`, or as the equal `d / (sqrt(b^2 + a * d) - b)` when `b < 0`, which
  loses no digits to cancellation. It rounds the flight up to a whole millisecond, meets the cycler
  at `p(arriveAt)`, times the return with `travelDurationMs`, and refuses with
  `cycler_out_of_reach` and the station's `lastDeliveryInstant` when `arriveAt >= closesAt`.
  `lastDeliveryInstant` starts from the departure that reaches the exit point at `closesAt`, steps
  back while the trip is refused and forward while the next millisecond is still accepted, and is
  `null` when no commit of the week is early enough. `closestApproach` projects the station on the
  path. The controller works in whole credits, with exact integer `floor` and `ceil`: the budget,
  the reward from the predecessor's result within the step bound and the price range, and the
  demand as the budget divided by the reward. `quoteDeliveryTrip` checks in the order
  `trip_mixed_destination`, `contract_closed` (outside the week, or the next week exists),
  `cycler_out_of_reach`, `contract_not_found` and `contract_demand_limit` (every line over its
  demand, with the largest quantity that fits), and returns the reward of each line
  (`quantity * rewardPerUnit`, no commission), the progress before and after, whether the line
  fills the contract, and the meeting. `quoteTrip` refuses any delivery line with
  `trip_mixed_destination`. The station checks (Trade Dock level, free freighter, cargo,
  inventory) stay with the caller; `deliveryAllowed` is the first. The creation of a contract week
  in the API (section 4.18) calls `weekOf`, `templateOfWeek`, `cyclerPath` and `sizeContract`; the contract routes
  and the delivery commit (`P6-18`) call `deliveryAllowed`, `quoteDeliveryTrip`,
  `lastDeliveryInstant` and `closestApproach`.
- Ledger (`P6-02`, ADR-0008): the rule of each entry kind is a value of a mapped type over
  `LEDGER_ENTRY_KINDS`, so a kind without a rule does not compile, and the type of a rule ties its
  directions to its tag: a faucet leaves a system account and reaches a player account, a sink the
  other way, and a transfer stays between player accounts. So the money supply (the sum of every
  wallet and transit balance) changes by exactly the faucets minus the sinks. `ledgerPostings`
  refuses a transaction with no movement, an amount that is not a whole number from 1 to the
  largest safe integer, a movement that leaves and reaches one account, an unknown account, a
  direction its kind does not allow, a player account whose player was deleted, or the accounts of
  two players, all with `invalid_ledger_transaction`. It does not know balances: whether a player
  can pay is checked by the command and, last, by the database.
- Purity: the package reads no file, network, database, clock or random source. Time and
  randomness are parameters: durations are numbers of milliseconds, and placement takes a
  `random01` source, which the API passes as `Math.random` for a new station and tests pass as a
  fixed sequence or as a `fast-check` arbitrary. The belt top-up and the cycler's path take a seed
  instead and draw from `seededRandom01`. Two mechanisms enforce this. The ESLint blocks `beltwork/domain`
  and `beltwork/domain-purity` (`eslint.config.mjs`) allow no import but relative files, `vitest`,
  `fast-check` in tests and types from `@beltwork/game-config` (`import type` only), and they
  forbid `import()`, every Node and browser global (`process`, `setTimeout`, `fetch`, `document`
  and the like, also through `globalThis`), `Date.now()`, `new Date()` without arguments,
  `Date()` and `Math.random`. The build is the second mechanism: `tsconfig.build.json` compiles
  the sources without the tests and with no ambient types (`types: []`, `lib: ["ES2022"]`), so a
  Node or browser global does not compile. `npm run typecheck` does not catch one, because it
  also covers the tests, and the Vitest types load the Node types.
- Config: rules take the config values they need as arguments, typed with the
  `@beltwork/game-config` types (a `LevelScaling` entry, for example). The API reads them from the
  catalog at boot (`miningDockRigConfig` keeps the docks' rig slot `level_scaling` entry for
  `miningRigCapacityForLevel` and their mining rate entry for `miningRateMultiplierForLevel`, and their rig cargo
  entry for `miningRigCargoForLevel`). The station simulation takes its config as one value,
  `StationRules`, which `stationRulesFromCatalog(catalog)` builds from the catalog's
  `blueprints.json`, `buildings.json` and `resources.json` (the stats named by
  `global_rules.speed_scaling_stat`, `global_rules.efficiency_scaling_stat` and
  `station_constraints.storage_capacity_stat`, and the volume of each resource). It is passed
  like the time, rather than built into the terms, so `STATION_TERMS` is a list of constants and
  a test passes small rules of its own. The API builds it once at boot, next to the catalog, in
  `loadApiGameConfig`, and the settle use case passes it to the simulation
  (`SettleStationDeps.stationRules`).
- Scenarios (`P2-07`, roadmap section 3.2): `packages/domain/test/scenarios/` holds scripted play
  sessions that run the rules on the repository's config. They and the economy harness below are
  the one place in the package that reads files: they load the config with `@beltwork/game-config/loader`, so a config change
  that breaks a pacing target fails them. The ESLint block `beltwork/domain-scenarios` allows that
  import there and nowhere else, and keeps the purity rules otherwise. The folder has its own
  `tsconfig.json` with the Node types, which `npm run typecheck -w @beltwork/domain` checks after
  the package's own, and the package's Vitest config resolves the workspace sources with the
  `@beltwork/source` condition, as the API's does. The build does not include them. The first
  scenario, `first-hour.test.ts`, plays a new player from the station of
  `gameconfig/new-station.json` until it has built its target buildings (`first-hour.ts`): at
  every change of the station it builds the next building of its plan when it can pay for it,
  sends every free rig to the most frequent asteroid template at its expected nearest distance,
  and runs `simulateStation` to the next change, so its mining income is the round trips of the mining
  state machine, each launch storing its mining rate (docks multiplier and yield multiplier,
  `P5-02`). The refinery must be built within 20 minutes. A second run takes a list of targets
  (`P6-07`): it plays the first session (`FIRST_SESSION_TARGETS`), the refinery, before it the
  life support and the radiators that it requires (the balancing pass, `P7-12`, made the radiators
  a prerequisite) and that the starting kit must pay for while the first rig is away, then the
  Trade Dock, which must be built within 22 minutes, so a new player reaches level 1 of the dock
  in the first session (D22), and the station must not run dry of water on the way. The constraint scenarios
  of `P4-08` build on it. `constraints.ts` holds pure tools that compute the figures of the pacing
  targets of `gameconfig/README.md` from a config: the rig loads that storage holds, the water
  burned per hour, one rig trip played to its return, the station at the end of the first
  session, and the same station with buildings at given levels, factories running and a rig
  away. `constraints.test.ts` holds the config to the storage, power, heat and water targets, and
  `offline-week.test.ts` (`offline-week.ts`) leaves the first-session station alone for a week
  with a continuous job, then checks that nothing was lost, that the reactor is on its baseline
  and that one rig trip restores full power. Each target also has a test that a config which
  misses it fails. The balance scenarios of `P7-12` work the same way for the economy and the
  progression: `balance.ts` computes, from a config, the value each blueprint adds, the figures
  that size each contract template, the price move of a full freighter at each hub commodity, the
  time of every level in the construction queue, the hours of refinery work in a rig load, and the
  station efficiency of the busiest station at the highest levels, and `balance.test.ts` holds the
  config to the targets of `gameconfig/README.md` ("Pacing targets of the economy and the
  progression"). The review of the pass (`P7-13`) added `rawResourceBalance`, the share of each raw
  resource in an average haul against its share in what the contract resources take.
- Economy harness (`P7-06`): `packages/domain/test/harness/` plays the bot players of the live game (`@beltwork/bots`, nine stations, each
  played by a profile of `bots.json`, through an in-memory API of the harness) on the same rules for
  simulated weeks, with the hub pricing and trip functions, the contract weeks and deliveries,
  and an in-memory ledger checked by `ledgerPostings`, and reports prices, stocks, contract
  rewards, faucets and sinks, the money supply and the bots' incomes. It sits under `test/` like
  the scenarios, with the same ESLint block, tsconfig and Vitest config, and is not in the build.
  `economy.test.ts` asserts the rules of the design over eight weeks in CI, `tuning.test.ts`
  holds the target that the final balance pass (`P8-08`) tuned the contract budgets toward, and
  `npm run economy:simulate` prints the report of a long run. Its command line, `simulate.ts`, is
  the one file of the package that may read `process` (the ESLint block
  `beltwork/domain-harness-cli`); the harness it runs stays deterministic. Its `README.md`
  documents the bots, the options and the report format.
- Errors: `DomainError` has no status. `registerContractRoute` turns one into the `ApiError` its
  code maps to in `DOMAIN_ERROR_API_CODES` (`apps/api/src/errors/domain-error.ts`). That table is
  typed over every `DomainErrorCode`, so a new domain code does not compile until the API decides
  how to answer it. A code mapped to `null` stays a `DomainError`, which the error handler logs and
  answers `500 internal_error`. Today every code maps to `null`, because each one means that the
  API passed an input it should never have passed: `invalid_level` (a level that is not a whole
  number of at least 1), `invalid_prerequisite` (a building prerequisite that is not of the form
  `<building_id>:<level>`), `invalid_hub_parameters` (hub parameters or a hub stock out of range),
  `invalid_trade_input` (a trade quantity, a price limit or a commission rate out of range, no
  line, or one commodity twice in a trip), `invalid_contract_input` (an instant, a week, the
  map bounds, a margin, a freighter speed, a controller value, a predecessor, a budget, a delivery
  line or contract state out of range, or one contract or resource twice in a delivery trip),
  `invalid_station_state` (a station aggregate that breaks an invariant of `assertStationState`,
  its factory jobs included, or a factory job whose blueprint the station rules do not run),
  `invalid_quantity` (an amount that is not a whole number from 0 to the largest safe integer, a
  subtraction below zero, or a consumption remainder, rate or duration out of range),
  `invalid_simulation_interval` (a simulation that does not start at the station's
  `lastSimulatedAt` or ends before it), `invalid_ledger_transaction` (a ledger transaction that
  breaks a rule of `ledgerPostings`) and `no_valid_position` (no position keeps the hub
  distance, which the config check `hub-distance-leaves-room` makes practically impossible).
- Tests: Vitest, next to each module, with property tests in `fast-check` for the invariants: the
  cargo allocation always sums to the hauled quantity, durations never decrease when the distance
  or the quantity grows, mined units never decrease with time and reach the target at the end of
  the mining duration, rig slots and stats with non-negative growth never decrease with level,
  placement returns points inside the bounds that meet every rule, every station and asteroid
  lands at least `min_hub_distance` from every hub (a station even in the fallback), a belt
  top-up places every new asteroid inside the bounds and at the spawn distances from the hubs, the
  stations and every other asteroid, with or without the station scan guarantee, construction
  costs and durations never decrease with level, a met prerequisite stays met after an upgrade, and
  continuous consumption (at 0.05 per second and at any whole rate) removes the same whole units
  and leaves the same remainder however its interval is split. The hub
  pricing tests reproduce the worked numbers of the design and check the properties that `P6-11`
  lists: the spot price falls as the stock rises and stays in the price range, the stock limits
  hold, a trade cut into parts never does better than the single trade, no sequence of trades
  gains more than the base price times the net units delivered, and all players together never
  gain more from one hub commodity than its bound. The contract tests reproduce the worked
  examples of ADR-0011 (Ada's trip, Ben's refusal, Bea and Cal, the four weeks of one template)
  and the two simulated worlds of the roadmap, meet the cycler from three stations worked out by
  hand, and check the properties that `P6-15` lists: the path, the position, the meeting, the
  reach, the closest approach, the week, the budget, the reward's range, step and direction, the
  demand, the settling of the controller under a supply that grows less than in proportion to the
  reward, the consistency of progress, contributions and rewards over any deliveries, and the
  total order of the leaderboard. The station simulation tests complete an upgrade before, at and
  after its finish, reproduce the three worked examples of ADR-0006 and test each factory
  transition (start, cycle end, block, unblock, batch completion, a level change during and at a
  cycle, a stored pending job, an unrunnable job). For random stations with both factories, their
  jobs and random cuts of an interval, the property tests check that the simulation is
  split-invariant (also without the fast path, and with a test term that has a continuous part),
  that the fast path gives the result of the cycle-by-cycle replay, that settling twice to one
  instant changes nothing, that nothing changes before `nextChangeAt`, that the wake
  (`nextWakeAt`) is never before it, is a change seen outside the station or the first change after
  the look-ahead, and is found again from every settle before it in its window, that no amount goes below
  zero, and that inputs and outputs are conserved: every unit comes from a cycle, with the
  remainders. With trade trips added to those stations, and a trip and an upgrade in one interval,
  they check split invariance again, that settling twice changes nothing, that each step of each
  trip runs once at its own instant, that the wallet and transit balances together do not change,
  and that the goods a trip brings home are never reduced (`station/simulate-trade-trip.test.ts`
  has the worked cases). The trips of these stations go to hubs or to the cycler, and a delivery
  trip, a sale trip and an upgrade in one interval are split-invariant too
  (`station/simulate-delivery-trip.test.ts` has the worked cases of a delivery trip). A trip that buys water and returns at a station that burns it, with
  factories and rigs out, is split-invariant too: its return moves the dry and fits instants of the
  burn. Factory tests use copies of the factory values of `gameconfig/`
  (`test-support/station-rules.ts`). The ledger tests check that every entry kind has exactly one
  tag, that a kind without one or a rule against its tag does not compile (`@ts-expect-error`,
  checked by `npm run typecheck`), that only the movements of ADR-0008 are allowed, and, for
  random transactions, that the postings sum to zero and change the money supply by the faucets
  minus the sinks. The tests
  need no database, and CI runs them in
  the "Web and package tests" job. The domain may not load the config, so its construction tests
  use fixed copies of the building curves, and `apps/api/src/game-config-construction.test.ts`
  applies the rules to the real `gameconfig/`: the domain parses every prerequisite like the
  config package, every level up to `max_level` has a whole cost and duration, and a station with
  every building at `max_level` is blocked nowhere. In the same way
  `apps/api/src/game-config-factory.test.ts` builds the `StationRules` from the real config and
  checks worked example 1 of ADR-0006 with it.
- Consumers: the API imports the package for station spawning, the station aggregate (its
  repository and the snapshot mapper, section 4.13), the production commands (section 4.4a), the
  mining commands and the ledger (section 4.15). The build, upgrade and cancel commands call `buildStationBuilding`,
  `upgradeStationBuilding` and `cancelStationConstruction` (`src/station/commands/`), and the snapshot mapper the construction
  rules. The `settleStation` use case
  (`apps/api/src/application/settle-station.ts`, section 6) calls `simulateStation`,
  `nextChangeAt` and `nextWakeAt` with the `StationRules` that `stationRulesFromCatalog` builds once at boot
  (`AppServices.stationRules`), and `runStartPass` after every command. The web client does not import the package yet.
- Build: like the other packages, it exports its TypeScript sources under the `@beltwork/source`
  condition and its compiled `dist/` otherwise (section 4.6). Its only dependency is
  `@beltwork/game-config`, for types, so `npm run build` builds `game-config` before `domain`,
  and `domain` before the API. The compiled JavaScript imports nothing from `game-config`. The
  API Docker image copies the package `dist/`.

### 4.13 Station Aggregate and Repository

Roadmap item `P1-06` added the station aggregate and the first two API layers of roadmap section
3.1 beside the existing services: `apps/api/src/application` (use cases, mappers and the port
interfaces in `application/ports`) and `apps/api/src/infra` (the adapters that implement the ports
with Drizzle). The ESLint block `beltwork/api-application` (`eslint.config.mjs`) forbids
application code to import `drizzle-orm`, `pg`, `fastify` or any module under `db/`, `infra/`,
`routes/`, `http/` or `services/`, also as a type; `application/application-lint-rule.test.ts`
checks it. The services still hold SQL, which is why they are forbidden. The one exception is
`services/mining-config.service.ts`, a pure reader of the game config that the snapshot mapper
needs.

- **Aggregate.** `StationState` (`packages/domain/src/station/state.ts`) is everything step 2 of
  the settle sequence (section 6) loads and step 5 saves: the station's id, owner and position,
  `lastSimulatedAt`, its buildings in ascending slot order, each with its level, its running
  construction or upgrade (`upgrade`, with `startedAt` and `finishAt`) and its factory job with its running cycle (the station's
  timers), and its inventory as a map from
  resource key to amount, a `Quantity` of whole units (ADR-0004), with the consumption remainder
  of each burned resource in millionths of a unit (`consumptionRemainders`, ADR-0007, section 6),
  its condition records in key order (`conditions`, `P4-07`), its trade trips that are not completed (`P6-13`) and the balances of its owner's `wallet` and
  `transit` accounts. Instants are whole milliseconds since the Unix epoch. The state is
  immutable: a rule returns a new state, so the caller keeps the loaded one. Since `P5-09` it also
  holds the station's active mining operations in launch order; an operation that completes stays
  in the state until it is saved. The rigs away, which the draw of the docks reads, are the
  operations that are not completed (`stationRigsAway`). `assertStationState` checks the
  invariants (whole instants, an
  upgrade that finishes after it starts, strictly ascending slots, distinct building ids and types,
  slots of at least 1, whole levels of at least 0, where level 0 means a building under
  construction, which has a running `upgrade` and no factory job, amounts that are whole numbers
  of at least zero, factory jobs
  with whole counts and cycles, remainders below 1000 and no `pending` job, and mining operations
  that pass `assertMiningOperation`, in launch order, with distinct ids, trade trips with the legs
  and the whole lines of their destination, balances of at least zero and a transit balance that covers
  the `outbound` trips) and throws
  `invalid_station_state`. It also checks that every consumption remainder is from 1 to 999 999
  and belongs to a resource of the inventory.
- **Port.** `StationRepository<TTx>` (`application/ports/station-repository.ts`) has
  `findStationIdOfPlayer(tx, playerId)`, `load(tx, stationId)` and `save(tx, loaded, next)`. Every
  method runs in the caller's transaction, and `TTx` is the adapter's transaction handle, which
  application code passes along without looking inside it. A state that will be saved is loaded
  under the station lock, in the transaction that saves it.
- **Adapter.** `DrizzleStationRepository` (`infra/station.repository.ts`) reads the `stations`,
  `station_buildings`, `factory_jobs`, `station_conditions` (`infra/station-condition-rows.ts`
  maps them) and `station_inventory` rows, and the station's
  `mining_operations` rows that have no `completed_at`, in launch order, each with the template of
  its asteroid (`infra/mining-operation-rows.ts` maps them), the `trade_trips` that are not
  `completed` with their `trade_trip_lines` (`infra/trade-trip-rows.ts` maps them), and the
  player's two balances through the `Ledger` port it is built with (zero for a player who has no
  accounts), and checks the result with
  `assertStationState`. It reads each `bigint` amount as a number and brands it with `toQuantity`,
  and writes amounts as numbers. It reads and writes each row's `consumption_remainder` with its
  amount: a row with a remainder of zero has no entry in `consumptionRemainders`. A
  building's `upgrade` is stored in `upgrade_started_at` and `finish_at`, and its `status`
  column is written from `stationBuildingStatus`; `load` refuses a row whose `status` is not the
  one the aggregate gives it, or that stores only one of the two instants
  (`infra/station-building-rows.ts` maps the building rows). The job of a building
  is one `factory_jobs` row (`infra/factory-job-rows.ts` maps a job to its columns and back: the
  cycle columns of a `running` job, the `blocked_reason` of a `blocked` one, and the remainders as
  a JSON object). It loads every job as stored, also one whose blueprint the config no longer
  runs, since removing it is a game rule that the settle applies; it refuses a job row whose
  building is not the station's, and, through `assertStationState`, a job of a building under
  construction. The class keeps the queries of every table but those of the trips:
  `infra/station-trade-trips.ts` loads and saves the trips and posts their credits, and
  `infra/station-successor.ts` holds every check of `next` against `loaded`, as pure functions.
  The saves of buildings, jobs, inventory and mining operations find their deletes, updates and
  inserts with `diffByKey` (`infra/diff-by-key.ts`). `save` writes only what differs between `loaded` and `next`: the station row when
  `lastSimulatedAt` moved, then building deletes, updates and inserts, then job deletes, updates
  and inserts (a new job of a building updates the row of the job it replaces, and the job of a
  deleted building goes with it by cascade), then, when the condition records changed, a delete of
  the station's `station_conditions` rows and an insert of the new ones, then inventory deletes, updates and inserts, then
  the mining operations: an update of each one whose phase, phase times, completion, quantities or
  return reason changed, with `due_at` at the end of its phase, and an insert of each new one,
  then the `phase` of each trade trip that moved, and last, through the `Ledger` port, one
  `transit_release` from transit to the wallet for each trip, to a hub or to the cycler, that left
  `outbound` with credits in transit, dated at its `arriveAt` (ADR-0009, section 6). Before it writes, it checks that the
  balances of `next` are those of `loaded` moved by exactly these releases and the trips it adds,
  and it refuses a trip dropped (no recall, D20), changed after commit or moved back a phase. A
  trip that `next` adds is one a commit made: the trip commit of `P6-05` (`commitTradeTrip`) or
  the delivery commit of `P6-18`. It must be `outbound` and launched at `next.lastSimulatedAt`.
  `save` inserts its `trade_trips` row and its lines after the phases (`tradeTripRowValues` and
  `tradeTripLineRowValues`), and posts its commit transaction after the releases, dated at its
  launch: for a trip to a hub `tradeTripCommitMovements` (ADR-0009, section 6), whose caller holds
  the hub lock, which covers the hub's account; for a delivery trip `deliveryTripCommitMovements`,
  one `contract_reward` per line from the contract account of the contract's issuer
  (`Ledger.findContractAccountIds`) to transit (ADR-0011, sections 7 and 10). Equal states write nothing. A written row gets
  `next.lastSimulatedAt` as its `updated_at`: the instant the station was settled to, also for a
  change that the simulation dates earlier in the settled interval.
  `save` refuses a `next` that breaks an invariant, belongs to another station, moves the station
  or moves `lastSimulatedAt` back, and one that drops a loaded operation or changes what its
  launch fixed (asteroid, launch instant, cargo capacity, flight time, launch estimates). It trusts `loaded`: between the load and the save nothing else
  may write the station's rows in that transaction. The composition root builds the one instance
  with the other station ports and the ledger it posts through (`createStationPorts`,
  `app-services.ts`), and services reach it as `AppServices.stationRepository`.
- **Consumers.** The `settleStation` use case (section 6) is the one caller of `load` and `save`:
  every read, command and station-scoped handler goes through it. The mining commands write the
  asteroid units they moved directly, after the settle has saved.
- **Tests.** `infra/station.repository.test.ts` runs against Postgres: a round trip through
  inserts, updates and deletes, and, by comparing the `xmin` of every row before and after,
  that a save writes exactly the rows that changed and nothing when the state is equal. It also
  checks that the largest safe amount round-trips, that an update keeps the row's consumption
  remainder and that the table refuses an amount or a remainder out of range. Its factory job
  tests round-trip a job of each status, check which job rows a save writes, and check that the
  table refuses each row its checks forbid. Its mining tests load the active operations with
  their template, check which operation rows a phase end, a completion and a launch write, and
  check that a save that drops an operation or changes its launch is refused.
  `infra/factory-job-rows.test.ts` tests the mapping without a database, and so do
  `infra/station-building-rows.test.ts` for the building rows, `infra/station-successor.test.ts`
  for the checks before a save and `infra/diff-by-key.test.ts` for the diff.
  `infra/station.repository.trips.test.ts` loads active trips and balances,
  saves a phase with its release dated at the arrival, checks every refusal above and the checks
  of the trip tables, and `services/trade-trip-settle.test.ts` runs trips through the settle with
  the worker stopped and running. `infra/station.repository.delivery-trips.test.ts` and
  `services/delivery-trip-settle.test.ts` do the same for delivery trips, with the destination
  checks of the tables, the `contract_reward` of a commit, and a settle that gives the same result
  after the test changed the contract and contract week rows; `infra/trade-trip-rows.test.ts`
  tests the row mapping without a database.
  `db/migrations.test.ts` seeds fractional amounts in the schema before `0010_integer_quantities`
  and checks what the migration makes of them, and rows of the old `factory_jobs` shape, which
  `0015_factory_job_persistence` deletes. `application/station-snapshot.test.ts` tests the mapper without a database.

### 4.14 Observability

Roadmap item P8-05. The API and the worker log JSON lines (pino) and count what they do in
metrics that a Prometheus-compatible scraper reads. Nothing here needs a dependency beyond
pino: the metrics registry (`observability/metrics-registry.ts`) renders the Prometheus text
exposition format (version 0.0.4) itself.

The registry is written here rather than taken from `prom-client` because the API needs little
of it: counters, gauges and histograms with fixed buckets, rendered as text. What it adds over
the library is a check the code relies on: a metric declares its label names in its type, and an
update with other labels does not compile and throws, so a series cannot appear by accident. What
it lacks is `prom-client`'s default Node metrics (event loop lag, garbage collection, handles);
the day those are needed, replace the registry with `prom-client` behind `createAppMetrics`
rather than rewrite them. `observability/metrics-registry.test.ts` fixes the format: `# HELP`
and `# TYPE` lines, escaping (`\\`, `\n` in help; also `\"` in label values), and for a histogram
the cumulative `_bucket` lines with `+Inf` last, `_sum` and `_count`.

**Request ids.** `requestIdOf` (`http/request-observability.ts`), Fastify's `genReqId`, gives each
request the `X-Request-Id` it sent when that is 1 to 128 letters, digits, `-`, `_`, `.` or `:`,
and a new UUID otherwise, so one id can follow a request from a proxy's logs into the API's.
Fastify logs it as `reqId` on every line of the request logger (`incoming request`,
`request completed`, the error handler's `unexpected error while handling the request`, the
readiness failures), and an `onRequest` hook sends it back as `X-Request-Id`. A URL Fastify cannot
decode (`/%zz`) is answered before routing, where no hook runs: `observedFrameworkErrors` sends the
id and counts the request there. Only a request the HTTP parser refuses (`answerClientError`,
section 4.2) is answered without an id, since it never becomes a request. A client can choose
the id of its own request: it correlates logs and proves nothing. The accepted characters cannot
break a log line or a header, and pino writes the id as a JSON string in any case. Lines logged
through `services.logger` from a service carry no request id.

**Structured logs.** Every line is one JSON object with a stable `msg` in snake case and its
details as fields, such as `domain_event_processed` with `eventId`, `eventType`,
`previousAttempts`, `lagMs` and `durationMs`. Errors go under `err`, so the serializer of section
4.7 removes the parameters of failed queries. The lines of the event agent and processor are
listed in section 4.10, the shutdown lines in section 2; this item adds `domain_event_processed`,
`readiness_check_failed` (with `reason`), `metrics_collector_failed` (with `collector`),
`metrics_server_listening`, `metrics_render_failed`, `metrics_server_error` and
`database_pool_client_error`.

**Readiness.** `GET /ready` runs `services.checkReadiness`, by default
`createDatabaseReadinessCheck(pool)` (`db/readiness.ts`). It reads the latest migration of the
journal (`apps/api/drizzle/meta/_journal.json`, read once and kept) and the largest `created_at`
in `drizzle.__drizzle_migrations`, where Drizzle's migrator records the journal's `when` of each
applied migration. The process is ready when the query answers and the database has that
migration or a later one: a database migrated ahead of the code is accepted, since a release
migrates before it starts the new code and migrations are additive. A query that fails is
`database_unreachable`, a missing migration or migrations table is `migrations_pending`, and any
other error (an unreadable journal) is `check_failed`; the route logs each with the request id
and answers `503` with the reason (`docs/route.md`, section 1.1).

**Metrics.** Each process has its own registry (`createAppMetrics`, `observability/app-metrics.ts`,
created by `createAppServices` as `services.metrics`). The API serves it on `GET /metrics`. The
worker serves it on `WORKER_METRICS_PORT` when that is set, with a `node:http` server
(`startMetricsServer`, `observability/metrics-server.ts`) that answers the same path with the same
token rule, `404 not_found` elsewhere. When `METRICS_TOKEN` is set (production requires one of at
least 32 characters), a scrape must send `Authorization: Bearer <token>`, compared in constant time
(`isAuthorizedScrape`); otherwise it gets `401 unauthorized`. Counters count from the start of
their process, so a scraper reads each process as its own target and sums them.

Access to the metrics: the token is the required control, and network isolation is added to it,
not chosen instead of it. The API serves `/metrics` on the port that serves the game, so
isolation there is a rule of whatever proxy stands in front, which the API cannot check at start;
the token it can, and production refuses to start without one. A deployment should still keep
`/metrics` off the public proxy and scrape the API and the workers from the private network
(Compose publishes no worker port), so the token is the second barrier and not the only one.
The metrics hold no player data, but they show traffic and failures.

Label values never come from a request or a player: `method` is one of `GET`, `HEAD`, `POST`,
`PUT`, `PATCH`, `DELETE`, `OPTIONS` or `other`; `route` is a route template or `unmatched`;
`status_code` is the status the API set; `event_type` is the `event_type` of a `domain_events`
row, which only the code writes, from its constants; `trigger`, `result`, `state` and `collector`
are constants; `hub_id` is a configured hub and `side` a trade side. The number of series is therefore bounded by the routes and event types of the code.

| Metric                                          | Type      | Labels                               | Process         | Meaning                                                                                                                                                                                                                                                                                                                                                                                                 |
| ----------------------------------------------- | --------- | ------------------------------------ | --------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `beltwork_http_requests_total`                  | counter   | `method`, `route`, `status_code`     | API             | Requests answered. `route` is the route template (`/v1/station/buildings/:buildingId`), or `unmatched` for an unknown path or a URL refused before routing; `method` is `other` for a method the API does not serve.                                                                                                                                                                                    |
| `beltwork_http_request_duration_seconds`        | histogram | `method`, `route`                    | API             | Time to answer a request (Fastify's `elapsedTime`).                                                                                                                                                                                                                                                                                                                                                     |
| `beltwork_domain_event_runs_total`              | counter   | `event_type`, `result`               | each agent      | Calls of `processDueDomainEventById` by result: `processed`, `not_due`, `superseded`, `retry_scheduled` or `failed` (parked). `event_type` is `unknown` for a row already gone.                                                                                                                                                                                                                         |
| `beltwork_domain_event_duration_seconds`        | histogram | `event_type`, `result`               | each agent      | Time from the claim of an event to its outcome, the failure record included. Only for runs that reached the handler.                                                                                                                                                                                                                                                                                    |
| `beltwork_domain_event_start_lag_seconds`       | histogram | `event_type`                         | each agent      | Delay between the time an attempt fell due (`next_attempt_at`, else `due_at`) and its claim, by `services.clock`.                                                                                                                                                                                                                                                                                       |
| `beltwork_station_settle_duration_seconds`      | histogram | `trigger`, `result`                  | API, each agent | One settle of a station (section 6), from the request of the station lock to the end of step 5, or to the throw: the wait for the lock is included. `trigger` is `read`, `command` or `event`; `result` is `settled`, `rejected` (the command threw), `missing` (no such station) or `failed` (anything else threw). A command applied after the settle, as the mining commands are, is not part of it. |
| `beltwork_domain_events_due`                    | gauge     | none                                 | API             | Pending events whose next attempt has passed, read from `domain_events` on each scrape (`readDomainEventBacklog`). Every event type counts, also one without a handler.                                                                                                                                                                                                                                 |
| `beltwork_domain_events_oldest_due_age_seconds` | gauge     | none                                 | API             | Event lag: seconds since the oldest of those fell due, `0` when none is. It grows when no agent runs or the agents fall behind.                                                                                                                                                                                                                                                                         |
| `beltwork_domain_events_failed`                 | gauge     | none                                 | API             | Parked events (`failed_at` set). Each one needs a look; `last_error` says why.                                                                                                                                                                                                                                                                                                                          |
| `beltwork_db_pool_connections`                  | gauge     | `state` (`total`, `idle`, `waiting`) | API, worker     | Connections of the database pool; `waiting` counts the queries queued for a connection.                                                                                                                                                                                                                                                                                                                 |
| `beltwork_db_pool_client_errors_total`          | counter   | none                                 | API, worker     | Database connections lost while idle in the pool (`handlePoolErrors`).                                                                                                                                                                                                                                                                                                                                  |
| `beltwork_money_supply_credits`                 | gauge     | none                                 | API             | Money supply: the credits in every wallet and transit account, read from the ledger entries on each scrape (`readMoneySupplyReport`, section 4.15).                                                                                                                                                                                                                                                     |
| `beltwork_ledger_entry_kind_credits`            | gauge     | `kind`, `tag`                        | API             | Credits moved by each ledger entry kind since the first entry, with its tag (`faucet`, `sink`, `transfer`). The money supply equals the faucet series minus the sink series.                                                                                                                                                                                                                            |
| `beltwork_trade_trips_committed_total`          | counter   | `hub_id`                             | API             | Trade trips committed (`POST /v1/trade/trips`), by hub.                                                                                                                                                                                                                                                                                                                                                 |
| `beltwork_trade_units_total`                    | counter   | `hub_id`, `side`                     | API             | Units traded by the committed trips, by hub and side (`sale`, `purchase`). With the trips, it is the trade throughput.                                                                                                                                                                                                                                                                                  |
| `beltwork_chat_checks_total`                    | counter   | `verdict`                            | API             | Chat messages checked by Jev, by verdict: `allowed`, `refused` or `unavailable` (the check failed, so the message was not posted).                                                                                                                                                                                                                                                                      |
| `beltwork_metrics_collector_failures_total`     | counter   | `collector`                          | API, worker     | Scrapes in which a collector (`process`, `db_pool`, `domain_event_backlog`, `ledger`) failed; its gauges are absent from that scrape rather than stale.                                                                                                                                                                                                                                                 |
| `beltwork_bots_active`                          | gauge     | `profile`                            | bots            | Active bot players of each profile, after each run of the population loop.                                                                                                                                                                                                                                                                                                                              |
| `beltwork_bots_population`                      | gauge     | `kind`                               | bots            | What the population loop last read, so up to a day ago: `real_daily_active`, the real players of the last 24 hours, and `target_bots`, the active bots needed.                                                                                                                                                                                                                                          |
| `beltwork_bots_created_total`                   | counter   | `profile`                            | bots            | Bot players created.                                                                                                                                                                                                                                                                                                                                                                                    |
| `beltwork_bots_retired_total`                   | counter   | `reason`                             | bots            | Bot players retired: `real_players_joined` or `daily_replacement`.                                                                                                                                                                                                                                                                                                                                      |
| `beltwork_bot_sessions_running`                 | gauge     | none                                 | bots            | Bot sessions in progress.                                                                                                                                                                                                                                                                                                                                                                               |
| `beltwork_bot_sessions_finished_total`          | counter   | `status`                             | bots            | Bot sessions ended: `completed`, `interrupted` (the process stopped) or `failed`.                                                                                                                                                                                                                                                                                                                       |
| `beltwork_bot_session_duration_seconds`         | histogram | `status`                             | bots            | Length of the bot sessions.                                                                                                                                                                                                                                                                                                                                                                             |
| `beltwork_bot_actions_total`                    | counter   | `kind`, `outcome`                    | bots            | What the bots did or tried, by kind and by outcome: `ok`, `refused`, `skipped` or `error`.                                                                                                                                                                                                                                                                                                              |
| `beltwork_bot_ai_calls_total`                   | counter   | `purpose`, `model`, `status`         | bots            | Calls to the language model. The status `budget` is a call that `ai.max_calls_per_day` prevented.                                                                                                                                                                                                                                                                                                       |
| `beltwork_bot_ai_tokens_total`                  | counter   | `model`, `kind`                      | bots            | Tokens as the provider reports them: `input`, `cached_input` or `output`.                                                                                                                                                                                                                                                                                                                               |
| `beltwork_bot_ai_call_duration_seconds`         | histogram | `purpose`, `model`                   | bots            | Time the language model took to answer.                                                                                                                                                                                                                                                                                                                                                                 |
| `process_resident_memory_bytes`                 | gauge     | none                                 | API, worker     | Resident memory of the process.                                                                                                                                                                                                                                                                                                                                                                         |
| `nodejs_heap_used_bytes`                        | gauge     | none                                 | API, worker     | V8 heap in use.                                                                                                                                                                                                                                                                                                                                                                                         |
| `process_uptime_seconds`                        | gauge     | none                                 | API, worker     | Seconds since the process started.                                                                                                                                                                                                                                                                                                                                                                      |

The bots process also reports the HTTP, settle and trade metrics of the requests that its bots make,
as a target of its own; its console serves them all (section 4.23). The API has no metric about bots.

The backlog and ledger gauges are read from shared tables, so only the API adds their collectors
(`addDomainEventBacklogCollector` and `addLedgerCollector` in `buildServerWithServices`, unless
`reportsWorldMetrics` is `false`, as in the bots process): another process
would report the same values again. The ledger collector sums every ledger entry on each scrape;
the entries are indexed by `effective_at`, and a long-running world may need a stored daily total
instead. `kind` and `tag` come from the constants of the domain, so they add six series. Durations use `startStopwatch` (`clock.ts`), a monotonic timer that is never game
time; the start lag uses `services.clock`, so tests can fix it.

The trade counters are added by the trip commit (`countCommittedTrip`, `services/trade.service.ts`)
after its transaction commits, once per trip: a replayed idempotency key and a refused commit add
nothing. `hub_id` is a hub of `gameconfig/hubs.json` that the commit found, and `side` is `sale`
or `purchase`, so they add a few series per hub.

**Lost database connections.** `handlePoolErrors(pool, logger, onError)` (`db/client.ts`), called
once by `index.ts`, `worker.ts` and `bots.ts`, listens to the pool's `error` event, which `pg` emits when an
idle connection fails (PostgreSQL restarts, a failover, a terminated backend). An `error` event
without a listener would end the process. The listener logs `database_pool_client_error` and
counts it; the pool has already dropped the connection and opens a new one on the next query. It
also gives every new connection an `error` listener, for the time a transaction holds it: there,
`pg` reports the failure to the query in progress, or refuses the next query on that connection,
and the pool discards the connection when it is released. `db/pool-errors.test.ts` terminates
real backends, idle and checked out, and checks that the pool serves the next query.

**Database timeouts.** The shared pool (`db/client.ts`) sets `statement_timeout`, `lock_timeout` and
`idle_in_transaction_session_timeout` on its connections, and limits the wait for a connection
(`DB_*_TIMEOUT_MS`), so a stuck statement, lock or transaction cannot hold the pool for ever. A
timeout is a failed query: its transaction rolls back, a route answers `500 internal_error` with a
log line, and an event handler is retried by the retry policy (section 4.10). An event that times
out on the station lock, before it is claimed, counts no attempt and runs again at a later poll.
The scripts, the `LISTEN` connection and the bots' leader lock use connections of their own, without
these timeouts.

### 4.15 Ledger and Wallet

Roadmap item `P6-02`, as decided in [ADR-0008](adr/0008-currency-and-ledger.md). Credits are whole
numbers, stored as `bigint` and read as safe-integer JavaScript numbers. Credits are for trading:
no building or upgrade costs any.

| Layer       | Where                                                                                 | What                                                                                                                                                                                                 |
| ----------- | ------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Domain      | `packages/domain/src/ledger`                                                          | Account kinds, entry kinds with their tags, `ledgerPostings` (section 4.12).                                                                                                                         |
| Port        | `application/ports/ledger.ts`                                                         | `Ledger` (`post`, `openPlayerAccounts`, `findPlayerAccounts`, `findHubAccountId`, `findContractAccountIds`, `findTreasuryAccountId`) and `LedgerQueries` (`listPlayerEntries`, `moneySupplyReport`). |
| Application | `application/wallet.ts`                                                               | `openPlayerWallet` (accounts and starting grant), `toWalletResponse`, `readWalletEntriesPage`.                                                                                                       |
| Adapter     | `infra/ledger.ts`                                                                     | `DrizzleLedger`, over `accounts` and `ledger_entries` (`docs/database.md`), as `services.ledger`.                                                                                                    |
| Services    | `services/wallet.service.ts`, `money-supply.service.ts`, `system-accounts.service.ts` | The wallet reads, the money supply report and the bootstrap step of the treasury.                                                                                                                    |
| HTTP        | `routes/wallet.routes.ts`                                                             | `GET /v1/wallet` and `GET /v1/wallet/entries` (`docs/route.md`, section 1.8).                                                                                                                        |

**Posting.** A ledger transaction is a list of movements (an entry kind, the account the credits
leave, the account they reach, a whole amount of at least 1) and one effective time.
`DrizzleLedger.post` locks every account the movements name with `lockLedgerAccountRows`
(`db/row-locks.ts`), one row at a time in ascending id, checks the movements against the stored
kinds and owners with `ledgerPostings`, adds the net change of each account to its balance and
appends two entries per movement under a new transaction id. It is the only code that writes
`ledger_entries` or a balance, so every balance equals the sum of its entries. The database guards
the rest: a deferred trigger refuses, at commit, a transaction whose entries do not sum to zero,
another refuses any change or deletion of an entry, and a check keeps every wallet and transit
balance at or above zero. `post` does not check that a player can pay; a command that takes
credits checks first and refuses with its own error, and the check is the last line of defence.

**Locks.** The ledger's accounts are the last step of the lock order (ADR-0003, section 5): a
transaction locks them after its station, operation, asteroid, hub or contract week, and several of
them in ascending id, so two transactions that post to the same system accounts wait for each
other instead of deadlocking. A player's wallet and transit accounts are covered by the lock of
their station: no other transaction writes them, so locking them never waits. A hub account is
covered in the same way by the lock of its hub (section 4.16). The treasury and the contract
accounts (section 4.18) are shared rows like an asteroid. `infra/ledger.test.ts` checks both: a post that lists two system accounts in the other
order waits for the lower one and holds no lock on the higher one, and concurrent posts in
opposite orders all succeed.

**A new player.** `createStationForPlayer` creates the station, its startup buildings (the
pre-built core of decision D14: `startup_buildings` of `gameconfig/new-station.json`, built and
idle at their level in their slots, `P2-07`), its starting inventory, the player's wallet and
transit account and the starting grant, if any (`starting_credits` of `gameconfig/new-station.json`, paid
from the treasury as one `starting_grant` transaction dated at the station's creation) in one
database transaction. The startup buildings belong to the station from its creation instant, its
first `last_simulated_at`, so the first settle burns the water of its reactor from then on and
schedules its wake event; creation schedules none. Stations created before `P2-07` keep the
buildings they had (roadmap section 3.8). The grant locks the treasury, so concurrent
sign-ups queue on that row for the rest of their transactions, which are short. This follows the
lock order of ADR-0003 (section 5): the transaction's first row lock is that of the station row it
inserts, which no other transaction can see or settle before the commit, and the treasury comes
last, at step 6. A settle never locks the treasury, so the two never wait for each other. Without a treasury
(the world bootstrap has not run) a grant above zero fails and the player gets no station.
Players created before migration `0011_wallet_ledger` have no wallet: the wallet routes answer
`404 wallet_not_found` for them (roadmap section 3.8).

**A deleted player.** Logout deletes a guest who has no email, no password and no linked identity (`docs/database.md`,
section "Foreign Keys"). Their wallet and transit account are kept, with `player_id` set to
`null`, and so are their entries: the ledger is append-only and its sums must still hold. Their
balance stays in the money supply, and no movement may touch an account without an owner. The
deletion runs in a transaction that first takes the station lock (`revokeSessionAndDeleteEphemeralGuestIfNeeded`,
`services/session.service.ts`) and only then deletes the player's row, whose cascade deletes the
station and sets the accounts' owner to `null`. Without it, the `DELETE` would lock the player's
row and then wait for the station, while a settle that holds the station waits for the player's
row to insert a journal entry: a deadlock, which `services/station-lock.test.ts` reproduces.

**Reading.** `GET /v1/wallet` settles the player's station first, like `GET /v1/station`
(`settleStationOfPlayer` with the trigger `read`, section 6), and reads the two balances in the
settle's transaction, under the station lock. The settle releases the credits a trade trip or a delivery trip left in
transit at its arrival (`P6-13`, `P6-17`, section 4.13), so the wallet read answers the released balances. `GET /v1/wallet/entries` pages through the entries
of both accounts, newest first, and settles nothing, like the journal route: an entry that a
settle posts appears once the station is settled. `moneySupplyReport` reads, in one snapshot, the
money supply before the start and before the end of an interval (the sum of the player accounts'
entries dated before each instant) and the credits each entry kind moved in it (the sum of its
positive entries). As faucets move credits into player accounts and sinks out of them, the closing
supply is the opening supply plus the faucets minus the sinks (`infra/ledger.property.test.ts`
checks it, with the other invariants, over random sequences of posts on a real database). The
API's metrics read it from the first entry to now on each scrape (section 4.14).

### 4.16 Hub State

Roadmap item `P6-12`, as decided in [ADR-0009](adr/0009-hub-markets.md). A hub is a fixed NPC
market of `gameconfig/hubs.json`. Its state is the stock of each commodity, a whole number that
only a committed trade changes (D21): there is no hub settle, no clock and no event.

| Layer       | Where                                                                                                                | What                                                                                                                                                                                                                                                                         |
| ----------- | -------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Domain      | `packages/domain/src/hub`                                                                                            | The prices, the tradable quantities and `quoteTrip` (section 4.12).                                                                                                                                                                                                          |
| Ports       | `application/ports/hub-repository.ts`, `application/ports/hub-price-history.ts`, `application/ports/transactions.ts` | `HubRepository` (`ensureHub`, `lockHub`, `listCommodities`, `insertCommodity`, `updateParameters`, `updateStock`, `appendTrades`), `HubPriceHistory` (`readPriceSteps`, `readMarketWindows`) and `Transactions` (`run`).                                                     |
| Application | `application/hub/`                                                                                                   | `bootstrapHubs` (the bootstrap step), `readHubMarket` (the read model of `GET /v1/hubs`), `readHubPriceHistory` and its point builder in `price-history.ts` (the read model of the price history), and in `hub-commodities.ts` the mapping from the config and `hubStateOf`. |
| Adapters    | `infra/hub.repository.ts`, `infra/transactions.ts`                                                                   | `DrizzleHubRepository`, which implements both hub ports over `hubs`, `hub_commodities`, `hub_trades` and the hub's row of `accounts` (`docs/database.md`), and `DrizzleTransactions`.                                                                                        |
| Services    | `services/hub.service.ts`                                                                                            | `hubPorts` (the Drizzle adapters of the ports, built from `services.db`), `getHubMarketForPlayer` (reads the station position and calls `readHubMarket` at the clock time) and `getHubPriceHistory` (calls `readHubPriceHistory` at the clock time).                         |
| HTTP        | `routes/hub.routes.ts`                                                                                               | `GET /v1/hubs` (`docs/route.md`, section 1.9), `POST /v1/hubs/:hubId/quotes` and `GET /v1/hubs/:hubId/commodities/:resource/history`.                                                                                                                                        |

**Stored parameters.** Each commodity row stores the parameters last applied: `target_stock`,
`max_stock`, `base_price`, `elasticity`, `spread` (the last two with the file's defaults applied)
and `hub_buys` (true when absent). Every price the API computes uses the stored values, so a change
of the config takes effect when the world bootstrap stores it, and at no other moment.

**Bootstrap.** `bootstrapHubs` runs one transaction per configured hub: it creates the hub row and
its `hub` account when they are missing, takes the hub lock, reads the commodities, inserts each
missing one with its stock at `target_stock`, and, for each one whose configured parameters differ
from the stored ones, stores the new parameters and appends a `retune` row with the spot price at
the unchanged stock before and after and the parameters it replaced (ADR-0009, section 4). If the new `max_stock` is below the
stock, the hub buys nothing of it until purchases bring the stock below it. The step never changes a
stock and never deletes a row: a hub or a commodity that left the config keeps its rows, is not
listed and is not traded, and gets its stock back if it returns. A second run with the same config
changes nothing, and two runs at once serialize on the hub row.

**Locks.** `withHubLock` (`db/row-locks.ts`), `SELECT ... FOR NO KEY UPDATE` on the `hubs` row, is
the only way to lock a hub; the repository's `lockHub` calls it. It stands at step 5 of the lock
order of ADR-0003 and covers the hub's commodity rows, its history rows and its ledger account. A
trade commit (`P6-05`) takes it after its station lock and before the ledger accounts; the world bootstrap takes it with no station
lock. Each statement after the lock reads what the previous holder committed. Two transactions on
one hub run one after the other, two hubs run in parallel, and inserting a row that references a
locked hub does not wait (`infra/hub.repository.test.ts`).

**Reading.** `GET /v1/hubs` reads the player's station position and Trade Dock level
(`TradeTripQueries.findTradingStation`, as a quote does) and every commodity row, with no lock and
no write, and prices each traded commodity with the domain: spot, bid and ask at the stock, the
price range (the bid at `max_stock`, the ask at zero), and the largest sale and purchase. It also
returns the pricing parameters of each commodity, so that the web client prices exact lines with
the same domain functions, the leg of a trip to each hub (`tradeTripLegMs`) and what the player's
Trade Dock gives at its level (`tradeDockLevelStats`). A
commodity whose `hub_buys` is false shows no bid and nothing the hub can still buy. These prices do
not depend on the time: they stay the same until someone trades at that hub. In the same
transaction, after the commodity rows (which are never deleted, so the second read covers every row
of the first), `readMarketWindows` reads the market statistics of the 24 hours before the clock
time in one statement: the spot price in force at the start of the window and the units traded
after it. Only these move with time, as trades leave the window.

**Price history.** Roadmap item `P6-08`; `docs/route.md`, section 1.9, "Price History". A spot
price changes only at a trade or a retune, so the history of a commodity is the rows of
`hub_trades` with the spot price stored on each, never computed again, and nothing samples prices
over time: no sampler, no scheduled event. `HubPriceHistory`, a port of its own so that the writers
of the hub state do not depend on these reads, gives the price in force at an instant (that of the
last row at or before it, or the seed price: a commodity is seeded at its target stock, where the
spot price is the base price, which is the `previous_base_price` of its first `retune` or the stored
`base_price`) and the rows of a range. Time order is commit order for these reads, because
`appendTrades` never stores a row of a commodity before the time of its last row (a writer reads
the clock before it waits for the hub lock). `priceHistoryPoints` turns them into one point per trade, two
per retune and one per bucket boundary carrying the last price forward; the boundaries are the
range's ends and the multiples of the bucket width between them (`bucketBoundaries`). The ranges
and bucket widths are `HUB_PRICE_HISTORY_RANGES` of `@beltwork/contracts`, display choices and not
game rules. Every query reads the rows of a commodity with the index
`hub_trades_hub_resource_occurred_idx`, and the first `retune` with the partial index
`hub_trades_hub_resource_retune_idx` (migration `0021_hub_trades_retune`), so no read grows with
the trades outside its range; `infra/hub.repository.history.test.ts` checks the plans with
`EXPLAIN`.

**Trades.** `hubStateOf` gives `quoteTrip` the traded commodities of a hub. The quote and the
trip commit of `P6-05` (`application/trade/`, below) use it; tests that only need a moved stock use
`test/hubFixtures.ts`, which commits lines through the same repository functions.

**Trips.** A committed trip, to a hub or to the cycler, is a station-owned row of `trade_trips`
with its `trade_trip_lines` (`P6-13`, `P6-17`). The settle of the station applies its arrival and
its return (section 4.12, "Trade trips") without reading or locking the hub, the contract or the
contract week. `GET /v1/trade/trips` lists the trips to both destinations (`listTrips`), because
each one takes a freighter of the station.

**Trade commands.** Roadmap item `P6-05`, ADR-0009, section 8; `docs/route.md`, section 1.9.

| Layer       | Where                                                        | What                                                                                                                                                                                           |
| ----------- | ------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Ports       | `application/ports/trade-trips.ts`                           | `TradeTripQueries`: `findTradingStation` (the station, its position and its Trade Dock level, in one statement) and `listTrips`.                                                               |
| Application | `application/trade/`                                         | `quoteTrade` (the quote), `commitTradeTripForPlayer` (the commit), `listTradeTripsForPlayer`, the refusal errors (`trade-errors.ts`), the response mappers and the journal record of a launch. |
| Adapters    | `infra/trade-trip-queries.ts`, `infra/station.repository.ts` | `DrizzleTradeTripQueries`; the station repository inserts the trip rows and posts the commit transaction (section 4.13).                                                                       |
| Services    | `services/trade.service.ts`                                  | The config of the commands, the trip ids, the clock and the trade counters (section 4.14).                                                                                                     |
| HTTP        | `routes/trade.routes.ts`, `routes/hub.routes.ts`             | `POST /v1/trade/trips`, `GET /v1/trade/trips` and `POST /v1/hubs/:hubId/quotes`.                                                                                                               |

`POST /v1/trade/trips` with the destination `cycler` goes to the delivery commit of section 4.18
(`services/trade.service.ts` dispatches on the body). A trip to a hub with a delivery line, or to
the cycler with a sale or a purchase line, is refused with `409 trip_mixed_destination` before
anything is read (`requireTradeLines`, `requireDeliveryLines`).

The quote reads the station and the hub's commodities with no lock and writes nothing. The commit
is one idempotent station command (section 4.17) in one transaction, in the lock order of ADR-0003:
the station lock and the settle, the checks of the station, then the hub lock, a fresh `quoteTrip`
on the stored stocks at the commission rate of the dock's level (never below
`min_commission_rate`), and the check of each line's `limit_total_credits`
(`price_moved`). The command `commitTradeTrip` adds the trip and moves
the goods and credits; the station repository saves them with the ledger transaction (the accounts
are locked last, by the ledger); then, still under the hub lock, the commit stores the new stocks,
appends one `hub_trades` row per line and writes the `station.trade.trip.committed.v1` journal
entry. A refusal rolls everything back. The stock moves at commit, so the next seller gets the
lower price at once, long before the freighter arrives.

**Concurrency and invariant suite.** Roadmap item `P6-09`. `routes/trade.concurrency.test.ts`
drives the trade and delivery routes from parallel clients against Postgres, with the injected
clock, and then reads the invariants of the roadmap's section 3.2 from the stored rows. Its random
run sends 360 operations in 30 rounds of 12 at one clock instant each (quotes, trips to both hubs,
deliveries, station, wallet and contract reads), with the worker running beside about a third of
the rounds and a retune of one commodity beside one, and moves the clock 20 to 50 minutes after
each round, across the boundary of a contract week. Every operation must answer `200` or `409`,
so a deadlock, which would answer `500`, fails the run, and so does a handler that failed. The
checks run after every round, with freighters on their way and credits in transit, and once more
when every freighter is home. Each operation is drawn from `seededRandom01` of a seed that the
failure message names; `BELTWORK_INVARIANT_SEED` draws the same operations again, though Postgres
may grant the locks in another order. Three targeted tests hold the commits behind a held lock
(`test/rowLocks.ts`) so that they meet at one instant: two trips at one hub, two deliveries for
the last units of a contract, and the creation of the next week beside six deliveries. A property
test commits a trade trip, a delivery, a mining launch and an upgrade through the routes, settles
the station in one to six reads, and compares the stored station and journal with one run of
`simulateStation` from the stored state.

The checks are in `test/invariants.ts`, each returning one sentence per violation:
`ledgerViolations` (balanced transactions, balances that equal their entries, no negative player
balance, the account kinds each entry kind may move between, and the money supply equal to the
faucet entries minus the sink entries), `hubViolations` (every `hub_trades` row replayed through
`quoteSale` and `quotePurchase` in commit order, from the seed and with the parameters of each
period, to the stored totals and stocks, the trip lines to each hub equal to its trade rows, and
the `hub_sale`, `commission` and `hub_purchase` entries of each hub account equal to the credits
of those lines), `contractViolations` (paths, progress, `filled_at`, terms, rewards, budgets and
the contract accounts), `tripViolations` (one destination per trip, the meeting of each delivery
trip with the cycler, and every transit balance equal to what the player's trips on their
outbound leg will release), `eventViolations` (no handler failed) and `trackedUnits` (the units in inventories,
hub stocks, purchases on their way and deliveries, which trades and deliveries never change). The
requests are in `test/tradeRequests.ts`, shared with the route tests, and `test/dueEvents.ts` runs
the due events as a worker would.

### 4.17 Idempotent Commands

Roadmap item `P1-10`, for the rule of the roadmap's section 3.7: a command a player may need to
send again takes an idempotency key. `docs/route.md`, section 1.10, describes the behaviour seen
over HTTP, and `docs/database.md` the table `idempotency_keys`.

| Layer       | Where                                                                                                        | What                                                                                                                                                            |
| ----------- | ------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Contracts   | `packages/contracts/src/idempotency.ts`, `route.ts`, `errors.ts`                                             | `idempotent: true` on a route contract, `IDEMPOTENCY_KEY_HEADER`, `idempotencyKeySchema`, and `422 idempotency_key_reused` (`idempotencyKeyReusedErrorSchema`). |
| HTTP        | `http/idempotency.ts`, `http/contract-route.ts`                                                              | Reads and checks the header, computes the request fingerprint (`idempotentRequestHash`), and gives the handler an `IdempotentRequest` as `input.idempotency`.   |
| Application | `application/idempotent-command.ts`                                                                          | `settleStationOfPlayerIdempotently`: the settle of a player's station with the key read and stored in its transaction; `IdempotencyKeyReusedError`.             |
| Port        | `application/ports/idempotency-keys.ts`                                                                      | `IdempotencyKeys` (`find`, `save`, `deleteCreatedBefore`).                                                                                                      |
| Adapter     | `infra/idempotency-keys.ts`                                                                                  | `DrizzleIdempotencyKeys`, over `idempotency_keys`, as `services.idempotencyKeys`.                                                                               |
| Cleanup     | `services/idempotency-keys-cleanup.service.ts`, `domain-events/handlers/idempotency-keys-cleanup.handler.ts` | The bootstrap step that schedules `world.idempotency_keys.cleanup.v1`, and its world-scoped handler.                                                            |

**A command with a key.** A route whose contract is `idempotent` passes `input.idempotency` to its
service, which calls `settleStationOfPlayerIdempotently` instead of `settleStationOfPlayer`
(`idempotentSettleDeps`, `services/station-settlement.ts`). Without a key it is
`settleStationOfPlayer`. With one, in one transaction, it finds the player's station, takes the
station lock, and reads the key. A key stored with the same request fingerprint answers with the
stored body and runs nothing: no settle, no command. A key stored with another fingerprint throws
`IdempotencyKeyReusedError` (`422`). An unused key runs the settle and `andThen`, and stores the
body that `andThen` returned under the key before the commit. The second `lockStation` of the settle
waits for nothing. The station, production and mining commands and the trade trip commit use it
today; a later command route does from its first version.

**Concurrency.** The keys of a player are covered by the station lock ([ADR-0003](adr/0003-station-settlement.md),
section 5, "Idempotency keys"): the read and the insert both run under it, so two requests with
one key run one after the other, and the second replays the first. The key rows take no lock of
their own. A refused command rolls back its key with everything else, so only successes are stored
and no status column is needed.

**Replay.** The body is stored in a `json` column, which keeps its text, and is checked against the
route's `200` schema before it is sent again, unchanged, so a replay sends the same bytes as the
first response. A stored body that no longer matches the schema (a contract changed within the
retention) answers `500`.

**Fingerprint.** `idempotentRequestHash` is the SHA-256 of `canonicalJson` (object keys sorted) of
the method and path pattern and the parsed `params`, `query` and `body`. The parsed inputs are
used, not the raw body, so a field the schema drops or a different key order does not make another
request.

**Cleanup.** `world.idempotency_keys.cleanup.v1` has one row, inserted by the world bootstrap.
Its handler deletes the keys created more than `IDEMPOTENCY_KEY_RETENTION_HOURS` (24 by default,
`env-schema.ts`) before its `due_at`, and moves its row one hour (`IDEMPOTENCY_KEYS_CLEANUP_INTERVAL_MS`)
after its `due_at`, with its processing columns reset. It reads no clock (section 4.10): after a
worker outage the missed runs follow one another on the next polls. It holds no station lock and
waits for no command, since no command locks or writes an old key.

### 4.18 Contract Weeks and Connections

Roadmap item `P6-16`, as decided in [ADR-0011](adr/0011-delivery-contracts.md), sections 2, 5, 6
and 10, and [ADR-0022](adr/0022-one-contract-a-week-and-reputation.md). A contract week is the ISO week in
UTC with its Aldrin Cycler and one delivery contract, of the template of `gameconfig/contracts.json`
whose turn it is (`templateOfWeek`). It is created without a tick, by whichever caller first
needs it, and the result does not depend on the caller or the time, but for the two small
exceptions of ADR-0011, section 6 (a guest who registered in between, and a connection of the last
instant of Sunday that commits after a creation at the boundary).

| Layer       | Where                                                                                                                       | What                                                                                                                                                                                                                                                                                                                                                                                                                |
| ----------- | --------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Domain      | `packages/domain/src/contract`, `packages/domain/src/station/commands/delivery-trip.ts`                                     | `weekOf`, `cyclerPath`, `sizeContract`, `meetCycler`, `quoteDeliveryTrip`, `lastDeliveryInstant` and `closestApproach` (section 4.12); the station command `commitDeliveryTrip` and its checks `deliveryTripStationRefusal`.                                                                                                                                                                                        |
| Ports       | `application/ports/contract-repository.ts`, `application/ports/player-activity.ts`                                          | `ContractRepository` (the contract accounts, the cycler lock, the weeks, the contracts, the predecessor of a template, a page of a leaderboard, a player's contribution and rank, and the writes of a delivery) and `PlayerActivity` (`countRegisteredPlayerDays`). `application/ports/player-reputations.ts`: `PlayerReputations` (read a player's reputation, and add points to the rows of `station_net_worth`). |
| Application | `application/contract/`                                                                                                     | `contractWeekRulesFromCatalog` (the config in the domain's units), `ensureContractWeek` and `ensureContractWeekInTransaction`, `currentContractWeek` (the read path of the routes of `P6-18` and `P7-11`), `bootstrapContracts`, `listContracts`, `readContractLeaderboard`, `quoteDelivery`, `commitDeliveryTripForPlayer` and `deliveryTripCommittedJournalRecord`, the journal row of a delivery commit.         |
| Adapters    | `infra/contract.repository.ts`, `infra/player-connections.ts`                                                               | `DrizzleContractRepository`, `DrizzlePlayerActivity` and `recordPlayerConnection`.                                                                                                                                                                                                                                                                                                                                  |
| Services    | `services/contract.service.ts`, `services/domain-events/handlers/contract-week-open.handler.ts`, `services/auth.service.ts` | `contractPorts`, the bootstrap step `bootstrapContractWeeks`, the handler of `contracts.week.open.v1`, the contract reads, the delivery quote and commit with their config and the leaderboard cursor, and `resolveAuth`, which records a connection.                                                                                                                                                               |
| HTTP        | `routes/contract.routes.ts`, `routes/trade.routes.ts`                                                                       | `GET /v1/contracts`, `GET /v1/contracts/:contractId/leaderboard`, `POST /v1/contracts/quotes`, and `POST /v1/trade/trips` with the destination `cycler`.                                                                                                                                                                                                                                                            |

**Connections (D32).** A connection is a request with a valid session, a read as much as a
command. `resolveAuth` runs before the route's own work. Its session query also reads
`players.last_seen_at`, so a request within the throttle below runs nothing else
(`isConnectionRecorded`). Any other request calls `recordPlayerConnection` with the clock's time: one statement of its own, outside any transaction
of the request and while no lock is held. It sets `players.last_seen_at` to
`greatest(last_seen_at, now)` when the stored value is unset, older than
`LAST_SEEN_THROTTLE_SECONDS` or in an earlier UTC day, and in the same statement inserts the
`player_connection_days` row of the request's UTC day when the stored value was unset or in an
earlier day (`ON CONFLICT DO NOTHING`). So `last_seen_at` never moves back, it is written at most
once per throttle on one day, and every player has one row per UTC day on which they connected. A
guest is recorded like everyone else. The same statement records a return after an absence: when
the stored value lies more than `AWAY_SUMMARY_MIN_ABSENCE_SECONDS` before the request, it sets
`players.away_since` to the stored value, unless a summary already waits (section 4.1). A read
by a page that nobody uses (the header `x-player-idle`, below), one of a route that an open page calls
on a timer (`requireSessionOfPoll`: the ships on the map and the opening of a live update stream), a request
without a valid session, the worker's settle of a station, and the heartbeat of a live update
stream (section 4.21), which only reads the session, write nothing.

The web app sends `x-player-idle: 1` (`PLAYER_IDLE_HEADER` of the contracts) with every request while
its tab is hidden or has had no input for five minutes (`apps/web/src/api/playerPresence.ts`). A tab
left open loads the station at each of its changes, and those requests are not the player's. A command always records a connection, whatever its headers.

**Inactive stations.** A station is hidden once its player has not connected for
`inactive_stations.hide_after_days` (30 days). Nothing is stored for it: `isActiveStation`
(`infra/station-activity.ts`) compares `players.last_seen_at`, or `stations.spawned_at` for a player
who never connected, with the instant of the read. The map leaves a hidden station out, and the
placement of stations and asteroids ignores it. Its first wake event after that deletes itself without a
settle (`station-wake.handler.ts`), so the worker does nothing more for the station, whose stored
state and net worth stay as they were at its last settle; only the net worth recount of the world
bootstrap, at a deployment, still reads its rows. Nothing is lost: the first settle after the return
simulates the whole absence at once, with the same result as if the wakes had gone on. When the player comes back, `resolveAuth` calls `returnHiddenStation`
(`services/station-placement.ts`) before it records the connection. In one transaction, under the
station lock and then the `asteroidBeltTopUp` advisory lock, it checks again that the station is
hidden, settles it when it has a course, moves it to the valid position closest to where it was, or to where its course had
taken it (`findNearestPointWithFallback` of
`@beltwork/domain`, with the rules of a new station, so a valid old position is kept), ends its course, writes a
`station.relocated.v1` journal entry when it moved, asks for a belt top-up while the station scan
guarantee is on, schedules the wake event again, due at once, and records the connection, which makes the station active. The request then goes
on with the station in place.

**Creation.** `ensureContractWeekInTransaction(tx, store, rules, week)` reads the week without a
lock and returns it when it exists. Otherwise it reads the predecessor week, the latest that
opened earlier, and takes its cycler lock; it creates nothing when a later week exists (a caller
whose clock is behind another's); it inserts the week with `ON CONFLICT DO NOTHING` on `opens_at`,
with the path that `cyclerPath` draws from `cycler.seed`, `cycler.edge_margin_permille`, the map
bounds and `opens_at`; it counts the connection days of registered players (bot players among them
while `population.count_in_contract_budgets` of `gameconfig/bots.json` is on, section 4.23) over the
seven UTC days before `opens_at` once; and for the template of the week it reads the predecessor contract, the latest of the
template in an earlier week, sizes the new contract with `sizeContract` and inserts it with the
reward, the demand, the budget and the active player days. Before it sizes the contract, `awardReputationBonuses` gives the
top contributors of the predecessor week their reputation bonus (ADR-0022): it runs only in the
transaction that inserted the new week, so once. `ensureContractWeek` runs the same in a
transaction of its own. Two callers for one week serialize on the predecessor's lock, or on the
unique index for the first week of a world, and the second finds the week. The lock of the
predecessor is the one every delivery to it takes (`P6-18`), so the progress the creation reads is
final. A config change alters no existing row: the path, the reward and the demand are stored.

**Callers.**

- The world bootstrap (section 4.8): `bootstrapContractWeeks` creates the contract account of each
  issuing hub, ensures the week of the clock's time and inserts the row of
  `contracts.week.open.v1`, due at that week's `closes_at`, with its event type as its fixed
  `idempotency_key` and `ON CONFLICT DO NOTHING`.
- The world-scoped event `contracts.week.open.v1`: its handler ensures, in the processor's
  transaction, the week of the clock's current time, and moves its own row to that week's
  `closes_at` with its processing columns reset. It locks contract week rows and never a station or
  a hub. A worker that was stopped for three weeks therefore creates only the current week, sized
  from the latest contracts that exist, and two workers run the event once (section 4.10).
- The read routes of the current week (`P6-18`, `P7-11`), through `currentContractWeek`, which reads
  the week without a lock and calls `ensureContractWeek` only when it has no row.

**Locks.** `withCyclerLock` (`db/row-locks.ts`), `SELECT ... FOR NO KEY UPDATE` on the
`contract_weeks` row, is the only way to lock a contract week, and stands at step 5 of the lock
order of ADR-0003, where the hub lock stands. It covers the week's contracts and contributions.
Inserting a row that references a locked week does not wait (`infra/contract.repository.test.ts`),
and the event handler and a delivery that holds the cycler lock at the boundary run one after the
other without a deadlock (`services/contract-week-open.test.ts`). The connection rows are outside
the lock order, and the count reads them without a lock.

**Reads.** `GET /v1/contracts` reads the week of the clock's time through `currentContractWeek`,
or a past week by any UTC date of it (`?week=`), without a lock; a later week, or a past week without a
row, answers `404 contract_week_not_found`. For each contract it gives the progress, the top of
the leaderboard (`CONTRACT_LEADERBOARD_TOP`) with the caller's contribution and rank, and for the
current week the predecessor's reward and demand. For the current week it also gives the caller's
station facts: its `position` and the freighter's speed, from which a client computes a delivery
trip with `meetCycler` (the contracts page of the web app does), `last_delivery_at` (`lastDeliveryInstant`, `null` when no instant of the week is early
enough for a freighter to meet the cycler) and `closest_approach_at` (`closestApproach`), and the Trade Dock gate.
`GET /v1/contracts/:contractId/leaderboard` pages the board by an offset in an opaque cursor; a
page read while the contract is still open can shift by a row when the order changes between two
pages. These are the participation leaderboards of the contracts (ADR-0011, section 9,
`docs/route.md`, section 1.12), not the net worth leaderboard of all players (section 4.19).

**Delivery quote and commit.** `quoteDelivery` reads the station, the contracts named and their
week without a lock, refuses a station below the gate (`contract_locked`) and quotes the trip at
the clock time with `quoteDeliveryTrip`; like the hub quote, it does not check the freighters, the
cargo or the inventory, and it writes nothing. `commitDeliveryTripForPlayer` is one idempotent
station command (section 4.17) in one transaction: the station lock and the settle; the contracts
and their week read without a lock (`contract_not_found` for a contract that does not exist or
belongs to another week than the first line's, and `400 invalid_payload` for two contracts of one
resource); the station checks of `deliveryTripStationRefusal` (`contract_locked`,
`no_free_freighter`, `cargo_capacity_exceeded`, `insufficient_inventory`) and a first quote that
refuses a late trip (`cycler_out_of_reach`) before any shared lock; then the cycler lock, a second
read of the progress and of the next week, and the quote that decides (`contract_closed`,
`contract_demand_limit`). The command `commitDeliveryTrip` adds the trip with the meeting's times
and moves the goods out of the inventory and the reward into transit; the station repository saves
them with one `contract_reward` per line. Still under the cycler lock, the commit raises each
contract's `committed_units`, writes `filled_at` when the demand is reached, adds the units to the
player's contribution and writes the `station.contract.delivery.committed.v1` journal entry. No
hub row is read or locked. A refusal from inside the transaction rolls everything back and is
counted as a rejected command.

**Tests.** `routes/contract.routes.test.ts` holds the route tests of the reads, the quote and the
delivery commit (the cycler, the shared demand, the gate, the week boundary and the locks), and
`routes/contracts.test.ts` checks their bodies against the contracts. Two deliveries for the last
units of a contract, and the creation of a week beside delivery commits, are tested in the
concurrency suite of section 4.16.
`application/contract/ensure-contract-week.test.ts` checks the order of the steps
against an in-memory store; `services/contract-week.test.ts` the sizing, the path, the
independence from the caller and the time, and the concurrency on Postgres;
`services/contract-week-open.test.ts` the event; `infra/player-connections.test.ts` and
`routes/player-connection.routes.test.ts` the connections and the count.

### 4.19 Net Worth Leaderboard

Roadmap item `P7-08`, as decided in [ADR-0012](adr/0012-net-worth-leaderboard.md) and revised with
the owner on 2026-12-17. One board ranks every player who has a station by score: the net worth,
counted at the `base_value_credits` of the config and never at a hub price, plus the player's
reputation ([ADR-0022](adr/0022-one-contract-a-week-and-reputation.md)). It is not the participation
leaderboard of a contract (ADR-0011, section 9). The net worth of each station is stored in
`station_net_worth`, written by the settle, the deliveries and the weekly bonus add the reputation to
the same row, and the board ranks those rows.

| Layer       | Where                                                                                              | What                                                                                                                                                                                                                                                                                                                                     |
| ----------- | -------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Domain      | `packages/domain/src/net-worth`                                                                    | `netWorthCalculator`, `stationNetWorthHoldings` (the holdings of a station aggregate) and `rankScores` (section 4.12).                                                                                                                                                                                                                   |
| Ports       | `application/ports/station-net-worths.ts`                                                          | `StationNetWorths` (`save`: upsert rows), `StationNetWorthRecount` (`run`, `lockNextBatch`, `readHoldings`: the recount of the world bootstrap) and `NetWorthBoardReader` (`read`: the top, the caller's row, the row of a station asked for and rank, the player count).                                                                |
| Application | `application/leaderboard/station-net-worth.ts`, `application/leaderboard/net-worth-leaderboard.ts` | `netWorthValuationFromCatalog`, `recordStationNetWorth` (count a saved state and store it, called by the settle and by the creation of a station), `recountStationNetWorths` (the bootstrap step); `readNetWorthLeaderboard` and `toNetWorthLeaderboardResponse` (rank the top with `rankScores`, build the response).                   |
| Adapters    | `infra/station-net-worths.ts`, `infra/station-net-worth-recount.ts`, `infra/net-worth-board.ts`    | `DrizzleStationNetWorths` (one `INSERT ... ON CONFLICT DO UPDATE`); `DrizzleStationNetWorthRecount` (a `READ COMMITTED` transaction per batch, the batch locks of `db/row-locks.ts`, and four statements that read the holdings of the batch); `DrizzleNetWorthBoard` (three statements in one read-only `REPEATABLE READ` transaction). |
| Services    | `services/leaderboard.service.ts`, `services/world-bootstrap.service.ts`                           | `createNetWorthLeaderboard`: the board reader and the clock of `computed_at`, with no cache. `bootstrapWorld` runs the recount as its eighth step with the catalog's valuation.                                                                                                                                                          |
| HTTP        | `routes/leaderboard.routes.ts`                                                                     | `GET /v1/leaderboard` (`docs/route.md`, section 1.11).                                                                                                                                                                                                                                                                                   |

**Writes.** The settle writes the station's row last in step 5, from the state it saved (section
6), so every read that settles, every command and every wake keeps it current under the station
lock. The creation of a station writes its first row (`createStationForPlayer`). No command writes
the net worth of another player's station: trades and deliveries move credits between the station's
own accounts and system accounts. A deleted player loses the row with the station.

**Read.** The board takes no lock, settles nothing and keeps no cache: each request reads the top
`NET_WORTH_LEADERBOARD_TOP_SIZE` rows through `station_net_worth_score_idx` (`score DESC,
player_id`), the caller's row with its rank (one more than the count of larger scores) and the
number of rows, from one snapshot. A station's factory output and burned resources since its last
settle (the quiet changes of ADR-0003, section 3) reach the board at its next settle, which the
wake bounds to about twelve hours while the worker runs. Credits in transit and goods on a
freighter are counted at commit, so an arrival or a return that no settle has applied yet changes
nothing.

**Recount.** The world bootstrap counts every row again at the config of the release, the reputation
from the contributions and their bonuses, in batches of
500 stations in ascending id, and creates the missing rows (ADR-0012, section 6). It takes no
station lock: in each batch it takes a key share lock on the stations (`keyShareStationBatch`),
inserts the missing rows, locks the batch's rows of `station_net_worth` (`lockStationNetWorthRows`)
and only then reads the holdings, so a settle that wrote a row first is waited for and read, and a
settle that comes later writes its own value after the batch. The deletion of a player would
conflict with both locks in an order that depends on the database, so it takes the station row
`FOR UPDATE` right after its station lock (`lockStationRowForDeletion`) and queues behind a batch
before it deletes anything.

**Tests.** `packages/domain/src/net-worth/net-worth.test.ts` checks the parts, the paid level, the
saturation, the holdings of an aggregate and the order, with property tests for the sum and for an
order that does not depend on the input; `application/leaderboard/*.test.ts` the valuation, the
record, the batches of the recount and the response; `application/settle-station.test.ts` that the
settle writes the row last; `services/station-net-worth.test.ts` on Postgres that the creation of a
station, a read, a wake and every command that changes holdings (build, upgrade, cancel,
production start and stop, mining launch, recall and return, trade commit and freighter return,
delivery) write the row; `services/net-worth-recount.test.ts` the recount over a fixed data set
(accounts, inventory, trips in every phase, buildings, a player without accounts), a stale row,
another valuation, a settle that holds a row while the recount runs, a settle that comes after
the recount locked the row, and the deletion of a player beside a batch;
`routes/leaderboard.routes.test.ts` the ranks from the table (shared ranks, ties by player id, the
caller below the top), that a change shows at once and that the read settles no station. The
invariant `netWorthViolations` (`test/invariants.ts`) checks that every station's row equals a
fresh count of its stored rows, in those tests and after the random run of the concurrency suite
(`routes/trade.concurrency.test.ts`).

### 4.20 Guided First Session

Roadmap item `P8-01`. The objectives of the first session are config (`gameconfig/objectives.json`,
`objectivesConfigSchema` of `@beltwork/game-config`), and an objective is done once the player's
journal holds an entry that its goal names. Nothing records progress apart from the journal, and
nothing in the game waits for an objective. The cleanup of old entries (section 4.8) keeps the entries
that complete the objectives of the config, so an objective stays done. An objective added to the
config later is judged on the entries that are left. The list leads to station upgrades, with a sale at a
hub as the way to turn a surplus into credits; no goal kind refers to a contract (decision D30).

The steps that open the contracts (`contract_steps` of the same file) work the same way. The shell
shows them once every objective is done, until the last one, the Trade Dock at the contract gate, is
done.

| Layer       | Where                                                        | What                                                                                                                                                                                                                                                                             |
| ----------- | ------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Game config | `packages/game-config/src/schemas/objectives.ts`             | The goal kinds, the text check against contract words (`CONTRACT_TERMS`), and five reference rules: references exist, goals are reachable, the lists follow the prerequisites, no upgrade goal of the first session reaches the contract gate, and the contract steps end at it. |
| Port        | `application/ports/objective-journal.ts`                     | `JournalEntryMatch` (the event types, metadata values that must be equal, metadata numbers with a lower bound) and `ObjectiveJournalReader` (`firstMatchedAt`).                                                                                                                  |
| Application | `application/objectives/objective-progress.ts`               | `journalEntryMatchOfGoal`, the journal entry of each goal kind, and `readObjectiveProgress`, the response.                                                                                                                                                                       |
| Adapter     | `infra/objective-journal.ts`                                 | `DrizzleObjectiveJournal`: one statement, the player's row with one scalar subquery per objective, the `min` of the `occurred_at` of the matching rows of `player_journal_entries`.                                                                                              |
| Services    | `services/objectives.service.ts`                             | `getObjectivesForPlayer`: the adapter and the objectives of the catalog.                                                                                                                                                                                                         |
| HTTP        | `routes/objectives.routes.ts`                                | `GET /v1/objectives` (`docs/route.md`, section 1.13).                                                                                                                                                                                                                            |
| Web         | `features/objectives`, `components/station/StationGuide.tsx` | The shell's list (`docs/web_architecture.md`, sections 7.10 and 10).                                                                                                                                                                                                             |

**No settle.** The route reads the journal as written, takes no lock and writes nothing. The entry
of an objective is written by the settle that applies its change, so an objective is done from the
next settle after that instant; the web client loads the list after the first station snapshot
and again after every refresh of the station snapshots, and each of them settles the station.

**Tests.** `packages/game-config/src/schemas/objectives.test.ts` checks the real list (radiators
before the refinery, and no objective that refers to a contract or a delivery) and the schema, and
`references.test.ts` the five rules; `application/objectives/objective-progress.test.ts` the match
of each goal kind and the response; `infra/objective-journal.test.ts` the matches on Postgres
against rows written with the settle's own journal records (the earliest entry, a level reached
later, a purchase-only trip and a contract reward that are not sales, another player's entries,
a value that is not a number); `routes/objectives.routes.test.ts` a construction that completes an
objective through the route and the settle; `routes/contracts.test.ts` the body against the
contract.

### 4.21 Live Updates

Roadmap item `P8-10`, decision D12, [ADR-0014](adr/0014-live-updates-over-server-sent-events.md).
The API pushes three kinds of change to the browsers over one Server-Sent Events stream per visible
tab, `GET /v1/stream` (`docs/route.md`, section 1.15): `journal` (rows were added to the player's
journal), `chat` (a message was posted to the world chat, section 4.22) and `chat_removed` (messages
of it were removed). A `journal` event
carries no game state: the browser loads the entries through their route. A `chat` event carries the
message and the id of the one before it, so the browser shows it without a request, and loads the
chat only when the stream opens or when that id shows that it missed a message.

| Layer     | Where                                          | What                                                                                                                                                                                                                                                                                                                                                                                               |
| --------- | ---------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Contracts | `packages/contracts/src/stream.ts`             | The route (`apiRoutes.stream.open`, a `stream` route on the `stream` budget), `streamEventSchemas` and `429 stream_limit_reached`.                                                                                                                                                                                                                                                                 |
| Adapters  | `infra/live-update-channel.ts`                 | The channel `beltwork_live_updates`, its JSON payloads (`encodeLiveUpdate`, `decodeLiveUpdate`) and `notifyLiveUpdate`, a `pg_notify` in the caller's transaction. `DrizzleStationJournal.append` sends `journal` for the player; `postChatMessage` sends `chat` with the message.                                                                                                                 |
| Adapters  | `infra/live-update-listener.ts`                | `PgLiveUpdateListener`: a dedicated `pg.Client`, outside the pool, that runs `LISTEN` when the first stream opens, hands each decoded notification on, and reports a lost connection once (`live_update_listener_lost`); the next opening connects again. It probes the connection with `SELECT 1` every `LIVE_UPDATE_LISTENER_PROBE_MS` (30 seconds), and a probe that fails or is late loses it. |
| HTTP      | `http/live-update-streams.ts`                  | `LiveUpdateStreams`, one per process in `AppServices.liveUpdateStreams` (`createLiveUpdateStreams`): the open streams, by player, their limits, the one heartbeat timer that checks all sessions with one query, `journal` to the player's streams, `chat` to all, with `is_own` true for its author only.                                                                                         |
| HTTP      | `http/server-sent-events.ts`                   | The wire format (`formatStreamEvent`, `formatStreamComment`, `formatStreamRetry`) and `sendEventStream`, which answers with the event stream headers.                                                                                                                                                                                                                                              |
| Route     | `routes/stream.routes.ts`                      | `GET /v1/stream`: `requireSessionOfPoll`, then `LiveUpdateStreams.open`.                                                                                                                                                                                                                                                                                                                           |
| Web       | `features/liveUpdates`, `hooks/useLiveFeed.ts` | `LiveUpdatesProvider` holds the `EventSource`; `useLiveFeed` stops the polls of a feed while the stream is open (the world chat uses it) (`docs/web_architecture.md`, sections 7.11 and 8.3).                                                                                                                                                                                                      |

**Delivery.** A notification is sent in the transaction of the write, so it is delivered when the
transaction commits, never when it rolls back, and once per payload per transaction. Both the API
and the worker write, and both are announced; only the API listens. A process connects its listener
when its first stream opens, so the worker and most tests never do.

**Lifecycle of a stream.** The route authenticates the cookie (`401`), the origin check and the
`stream` rate-limit budget run before it (section 4.7), and `LiveUpdateStreams.open` refuses a
stream over `STREAM_MAX_PER_PLAYER` or `STREAM_MAX_TOTAL` (`429 stream_limit_reached`). The stream
starts with `retry: 5000` (`STREAM_RETRY_MS`). Every `STREAM_HEARTBEAT_MS`, while any stream is
open, one timer sends each stream a comment and checks all their sessions with one query
(`findActiveSessionIds`), which records no connection of the player (a connection is a request of
the browser, section 4.18). A stream closes when its session is revoked, expired or deleted, or when
the check fails. It also closes when
the browser leaves, when the listener loses its connection (the notifications sent meanwhile are
lost, and the browser loads its data again when it opens a new stream), and when the server closes
(`preClose`).

**Tests.** `infra/live-update-channel.test.ts` the payloads; `infra/live-update-listener.test.ts`
the listener on a fake connection and on Postgres (committed and rolled-back transactions, one
delivery per payload, a terminated backend and the reconnection, the probe, a connection that
ends while it connects); `http/live-update-streams.test.ts`
the dispatch, the limits, the heartbeat and its session check, and
the closings; `http/server-sent-events.test.ts` the format; `http/security.test.ts` and
`http/rate-limit.test.ts` the origin check and the budget of the stream; `routes/stream.routes.test.ts`
the route over a listening server on Postgres (headers, the events of a trade commit for its player
and for another, the limit, a logout, a replaced session, a lost listener and a stream opened again,
the shutdown, no connection recorded at a heartbeat); `routes/contracts.test.ts` the `200`, the `429`s and the `401` against the contract.

### 4.22 World Chat

One conversation shared by every player (`docs/route.md`, section 1.16).

| Layer      | Where                                                                                | What                                                                                                                                                                                                                                                                                                 |
| ---------- | ------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Contracts  | `packages/contracts/src/chat.ts`                                                     | The routes, the message, the limits of a text and its normalization (`chatMessageBodySchema`), which the web client shares.                                                                                                                                                                          |
| Route      | `routes/chat.routes.ts`                                                              | The messages, the blocks and the reports, for any session, and the two routes of the publisher (`packages/contracts/src/chat-moderation.ts`), for the token of a report.                                                                                                                             |
| Service    | `services/chat.service.ts`                                                           | `listChatMessages` pages by message id. `postChatMessage` counts the attempt, has the text checked, stores the message under their current display name and sends it as the `chat` live update, in one transaction under the `chatPost` advisory lock (`docs/database.md`, section `chat_messages`). |
| Standing   | `services/chat-standing.service.ts`                                                  | The pace limit (`admitChatAttempt`), the bans (`banFromChat`, `requireNotBanned`) and the suspensions (`suspendFromChat`, `liftChatSuspension`) of each player, in `chat_standings`.                                                                                                                 |
| Blocks     | `services/chat-block.service.ts`                                                     | The players whose messages a player does not want to see, in `chat_blocks`.                                                                                                                                                                                                                          |
| Reports    | `services/chat-report.service.ts`                                                    | `reportChatMessage` stores a report and emails its link to the publisher, `viewReport` and `decideOnReport` answer the page behind the link.                                                                                                                                                         |
| Moderation | `application/ports/chat-moderator.ts`, `infra/chat-moderator.ts`                     | `AppServices.chatModerator`, which `postChatMessage` asks about each text: `JevChatModerator`, or `allowAllChatModerator` when the check is off.                                                                                                                                                     |
| Cleanup    | `services/chat-cleanup.service.ts`, `domain-events/handlers/chat-cleanup.handler.ts` | The bootstrap step that schedules `world.chat_messages.cleanup.v1`, and its handler, which deletes the messages older than `CHAT_MESSAGE_RETENTION_DAYS` and the reports older than `CHAT_REPORT_RETENTION_DAYS` every hour.                                                                         |
| Web        | `features/chat`, `components/chat`                                                   | The chat bar and panel of the shell (`docs/web_architecture.md`, section 7.12).                                                                                                                                                                                                                      |

**The check of a message.** `JevChatModerator` sends the text, and nothing about its author, to Jev,
the decision model of TypeSafe, which Runware serves, with TypeSafe's SDK. Jev answers three yes or no questions with a
probability each: is the message abusive, sexual, or advertising or a scam? The message is refused
when one reaches `CHAT_MODERATION_THRESHOLD`. The check runs before the transaction, so a slow answer
holds neither the `chatPost` lock nor a connection. A request may take 2.5 seconds and is sent once
more after a failure. When both fail the verdict is `unavailable`, and the message is not posted:
an unchecked message never appears. The same holds without an API key. A failure is logged as `chat_check_failed`, without the text.

**The pace limit and the bans.** Every message counts against its author's pace limit before the
check, so a player has at most `CHAT_POST_MAX` texts checked per `CHAT_POST_WINDOW_SECONDS`, whatever
the verdicts. A refused text bans its author from posting, each time for twice as long
(`docs/route.md`, section 1.16), and a banned player's messages are not checked at all. A check that
fails bans nobody. The rules are the same for guests, registered players and bots, but the messages
of bots are not checked, so the check never bans one. The publisher can suspend a bot like any player.

**Blocks and reports.** A block hides a player's messages in the client: the page of messages still
holds them, so that every reader pages alike, and lists the players the reader blocked. Messages and
blocks keep the author's id after a guest is deleted, so a block outlives a logout.

The first report of a message emails the publisher, at the address of the contact form, a link to
`/chat-report` with a random token, of which `chat_reports` holds the SHA-256. The token stands for a
session: whoever has it can remove the message, remove every message of its author, and stop the
author from posting for some days or for good, or let them again. There is no administrator account.
Opening the link changes nothing, so a mail scanner that follows it does no harm. Reports that
come while that email is on its way wait for it: when it fails, each of these players is told, and the
next report of the message sends one. The token is stored only once the email is sent. A decision holds the
`chatPost` lock, so a message on its way is removed or refused, and a removal sends `chat_removed`
to every stream.

A report names its author, never whether that is a bot, and every route here treats a bot like a
player.

The check belongs to the server, not to the request. `buildServer` takes a `chatModerator` option,
so a process that posts the game's own messages through a server of its own can pass
`allowAllChatModerator`. The API process passes none, and gets the one its environment sets.

**Tests.** `routes/chat-reports.routes.test.ts` the blocks, the reports, their email and the decisions
on Postgres; `routes/chat.routes.test.ts` the messages: paging, the pace limit under
simultaneous posts, the bans, the verdicts of the check, a renamed and a deleted author, the event on another player's stream and the
cleanup; `infra/chat-moderator.test.ts` the requests to Jev and its failures, against a local
stand-in; `infra/chat-moderator.live.test.ts` the verdicts of the real Jev on sample messages, with
`RUN_LIVE_TESTS=1` (not in CI); `packages/contracts/src/chat.test.ts` the normalization and the query.

### 4.23 Bot Players

[ADR-0015](adr/0015-bot-players.md) gives the reasons. The bots process (`src/bots.ts`) keeps the
number of active players above a floor. `packages/bots` holds how a bot behaves; the files below, in
`apps/api/src/bots/`, decide which bots exist, when each plays, and give it the live game.

| File                                                  | What                                                                                                                                                                          |
| ----------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `bots-server.ts`                                      | `buildBotsServer`: the API's server without the check of chat messages, which is for players only.                                                                            |
| `run-bots.ts`, `leader-lock.ts`                       | `runBots`: waits for the lead (a session-level advisory lock, `AdvisoryLockKey.botsLeader`), then steps the orchestrator every minute. A lost lock ends the sessions.         |
| `orchestrator.ts`                                     | `BotOrchestrator.step`: the due sessions at every step, the population loop and the deletion of old records once a day. The first step takes over what a crashed leader left. |
| `bot-population.ts`, `population-loop.ts`             | `planPopulation`, a pure function of what the database holds, and `reconcilePopulation`, which creates and retires.                                                           |
| `bot-schedule.ts`                                     | `planNextSession`: a pure function that draws the next session from the profile.                                                                                              |
| `bot-accounts.ts`, `bot-names.ts`                     | `createBot`, `signInBot` and the generator of pseudonyms.                                                                                                                     |
| `play-session.ts`                                     | `playSession`: runs `runBotSession` of `@beltwork/bots` with the ports below and stores the outcome.                                                                          |
| `game-api.ts`                                         | `GameApi`: any route contract as a request injected into the server, with the bot's cookie, a fresh idempotency key and an address of its own.                                |
| `bot-recorder.ts`, `ai-budget.ts`, `session-timer.ts` | The recorder of actions and calls, the daily budget of calls, and the waits that end when the process stops.                                                                  |
| `bot-store.ts`                                        | The SQL over the tables of the bots.                                                                                                                                          |
| `llm/`                                                | The language model behind the configured endpoint (`createLanguageModel`).                                                                                                    |
| `console/`                                            | The operator console, which also serves `GET /metrics` of this process.                                                                                                       |

**A session.** A bot whose `next_session_at` has passed plays when fewer than
`max_concurrent_sessions` do. `claimSession` moves `next_session_at` to the session after this one
and inserts the `bot_sessions` row in one transaction, so a crash loses no plan. A session that has
waited for more than 30 minutes, or fell due while no process ran, is planned again from the bot's
profile instead of being played late, so a restart brings no crowd online. The behaviour stores its
character, memory and strategy whenever they change, and an error in it ends the session as `failed`.

**Stopping.** On SIGTERM every wait of a session returns at once and tells the behaviour to end. The
sessions are stored as `interrupted` and the lock is released. A request to the model that is in
progress is waited for, up to `BOTS_LLM_TIMEOUT_MS`, which is why the Compose services allow 90
seconds. A process that is killed leaves `running` rows, which the next leader marks as `interrupted`.

**Log lines.** `bots_leading`, `bots_waiting_for_lead`, `bots_lead_ended`, `bots_lead_failed`,
`bots_model_not_configured`, `bots_step_failed` (with `part`), `bot_created`, `bot_retired` (with
`reason`), `bot_creation_completed`, `bot_profile_reassigned`, `bot_session_started`,
`bot_session_finished` (with `status` and `durationSeconds`), `bot_session_error`,
`bot_session_not_stored`, `bot_state_not_saved`, `bot_sessions_interrupted`, `bot_sessions_deleted`,
`bot_ai_call_failed`, `bot_ai_budget_unavailable` and `bot_record_failed`. None holds a prompt, an
answer or a chat message. The database holds those.

**Tests.** Each file has its unit or database tests beside it. `play-session.test.ts` plays a session
through the real server, `run-bots.test.ts` covers two processes and a lost lock, and
`src/bots.test.ts` starts the process.

### 4.24 Store and VIP

The store sells the products of `gameconfig/shop.json` through Stripe. The port is `PaymentProvider`
(`application/ports/payments.ts`), implemented by `StripePayments` (`infra/stripe-payments.ts`).
Stripe is called outside transactions only, through `askProvider` (`services/payment-provider.ts`).

- `services/checkout.service.ts` opens the checkout of any product: one unfinished checkout per
  player and product, which a second request returns.
- `services/shop.service.ts` holds the rules of the deals, `services/vip.service.ts` those of the
  subscription (checkout, cancel, what the store shows).
- `services/daily-gift.service.ts` holds the free daily gift, drawn by `drawDailyGift` of
  `@beltwork/domain`. It works while the store is off.
- `services/station-grant.service.ts` delivers goods and credits to a station, for a purchase and a
  daily gift.
- `services/purchase.service.ts` applies the webhook events. A paid deal gives its contents once.
- `services/purchase-confirmation.service.ts` emails the buyer what they bought and agreed to, after
  the transaction. It is sent once, and not again when the mail server fails (`email_failed`).
- `services/vip-subscription.service.ts` stores what Stripe says of a subscription and writes
  `stations.vip_until` after a settle, under the station lock.
- `services/account-deletion.service.ts` closes the open checkouts (`closeCheckout`) and ends the
  subscription of a player who deletes their account (section 4.25).

**Stores of the phone apps** ([ADR-0019](adr/0019-app-store-purchases.md)). The port is
`AppStoreProvider` (`application/ports/app-stores.ts`), implemented by `AppleStore`
(`infra/apple-store.ts`, Apple's own server library) and `GooglePlay` (`infra/google-play.ts`, the
REST API). `services/store-purchase.service.ts` handles what an app submits and what a store
notifies in the same way: it reads the transaction from the store, finds the order it names, applies
the state through `purchase.service.ts` and `vip-subscription.service.ts`, then confirms the delivery
to the store. These errors in the log need the operator:

- `store_purchase_without_order`: paid, but no order of the game is named. Google returns the money by
  itself; at Apple the buyer asks for it.
- `store_purchase_left_to_refund`: a second starter pack, one paid while another payment for it is under way, or one of a deleted player, which Google
  returns after three days.
- `subscription_without_player_goes_on`: Apple still charges a player who deleted their account.

**Subscription events.** Events come late, twice and out of order, so one only says that a
subscription changed: its state is read again from Stripe. The paid time is the end of the last paid
invoice's period, not of the subscription's: Stripe moves the latter on before it charges the
renewal. A failed renewal therefore gives no time, and VIP lasts `renewal_grace_hours` longer while a
renewal is due. A full refund of the last period ends VIP and the subscription at once, so Stripe does
not charge the next one. A partial refund ends nothing; a subscription cancelled at once gives no time
after that.

**Stripe endpoint.** `/v1/shop/webhook/stripe` must receive `checkout.session.completed`,
`checkout.session.async_payment_succeeded`, `checkout.session.async_payment_failed`,
`checkout.session.expired`, `charge.refunded`, `customer.subscription.created`,
`customer.subscription.updated`, `customer.subscription.deleted`, `invoice.paid` and
`invoice.payment_failed`. Events are applied, and a subscription can be cancelled, while
`SHOP_ENABLED` is `false`, as long as the Stripe secrets stay set.

**Tests.** `routes/shop.routes.test.ts`, `routes/daily-gift.routes.test.ts` and `routes/vip.routes.test.ts` the flows on Postgres with
`test/fakePayments.ts`, `routes/store-purchases.routes.test.ts` those of the phone stores with
`test/fakeAppStore.ts`; `infra/stripe-payments.test.ts`, `infra/apple-store.test.ts` and
`infra/google-play.test.ts` the requests to each provider and the reading of its answers.

### 4.25 Site, Emails and Accounts

**Emails.** The port is `EmailSender` (`application/ports/email.ts`), implemented by
`SmtpEmailSender` (`infra/smtp-email.ts`, nodemailer). `services.email` is `null` without a mail
server, and every route that needs one answers `503 email_unavailable`. `sendEmail`
(`services/email.service.ts`) logs a failure as `email_failed` with its codes only, never an address,
a subject or a text. Emails are plain text, and addresses are passed to nodemailer as objects, so a
typed value cannot add a recipient or a header. Only the API sends emails, outside transactions.

**Site.** `services/site.service.ts` answers `GET /v1/site` from the `LEGAL_*` settings and sends the
contact form to `CONTACT_EMAIL`. Nothing is stored. The legal pages of the web
app read the publisher from this route. The deploy workflow holds the live values.

**Password reset.** `services/password-reset.service.ts` stores the SHA-256 of a random 32-byte token
for one hour (`password_reset_tokens`). The email is sent after the answer, so that the answer tells
nothing about the account; one still being sent when the process stops is lost, and the player asks
again. Setting the password deletes the tokens and revokes every session of the player.

**Account deletion.** `services/account-deletion.service.ts` first stops the payments at Stripe and Google
(Apple's cannot be stopped), which no transaction can hold, then takes the station lock and checks the payments again: when a purchase
or a subscription appeared meanwhile, it starts over, at most three times. A bank payment that Stripe
is already processing cannot be stopped: when it arrives, the API logs
`purchase_paid_without_station`, and the operator refunds it by hand.

The code of a new Apple sign-in, which the iPhone app or the website sends, is exchanged at Apple before the deletion
(`infra/apple-sign-in.ts`), so a refused code deletes nothing. The token is revoked after it; a failure
of that is logged as `apple_access_not_revoked`.

**Tests.** `routes/site.routes.test.ts`, `routes/password-reset.routes.test.ts` and
`routes/account-deletion.routes.test.ts` the flows on Postgres with `test/fakeEmail.ts`;
`infra/smtp-email.test.ts` the messages as a mail server receives them.

### 4.26 Analytics

The game records its own statistics ([ADR-0021](adr/0021-analytics-in-the-database.md)).

- `resolveAuth` records the activity of the player (`recordPlayerActivity` of
  `infra/analytics-activity.ts`) on the platform that `http/platform.ts` tells. Its session query also
  reads the last recorded activity, so most requests write nothing. A failure is logged and the
  request goes on.
- `services/analytics.service.ts` schedules `world.analytics.capture.v1`, whose handler copies the
  milestones, trades, payments and progress every hour (`infra/analytics-capture.ts`).
- `deletePlayerUnderStationLock`, the only way a player is deleted, captures the player first and
  cuts the link to them.
- The dashboards read the views of the schema `analytics` as a database user of their own
  (`docs/deployment.md`, "Statistics").

### 4.27 Help Crates

Players send each other crates of goods ([ADR-0023](adr/0023-help-crates.md)).

- `packages/domain/src/help/crates.ts` draws the crates of a station tier and counts their reputation.
  `services/help.service.ts` seeds the draw, so the offers are not stored.
- `sendHelp` runs as an idempotent command of the sender that locks the receiver's station too
  (`lockStations` of `settleStationOfPlayerIdempotently`). `commitHelpTrip` of the domain takes the goods and the
  freighter.
- The station aggregate holds the crates on their way to it (`incomingCrates`, loaded by
  `infra/station-help-crates.ts`). The term `help-crate.ts` adds the goods at the arrival, and
  `scheduleNoLaterThan` moves the wake event of the station forward to it.
- `infra/open-help-request.ts` holds what an open request is, for the help routes and the map.

## 5. Persistence and Data Ownership

Current ownership summary:

- Station coordinates: `stations` (`x`, `y`)
- Building placement: `station_buildings.slot_index`
- Building identity/state: `station_buildings`
- Inventory: `station_inventory`
- Player journal history: `player_journal_entries`
- Map asteroids: `asteroid`
- Per-player scanned asteroid snapshots: `scanned_asteroids`
- Mining rig trips: `mining_operations`
- Sessions, Google and Apple identities and password reset links: `sessions`, `player_identities`,
  `password_reset_tokens`
- Credits: `accounts` (one balance per wallet, transit or system account) and `ledger_entries`
  (the append-only postings that make up each balance)
- Trade and delivery trips: `trade_trips` and `trade_trip_lines`, owned by the station
- Help crates: `help_requests` (one row per request, open, sent or expired)
- Responses of idempotent commands: `idempotency_keys` (one row per player and key, section 4.17)
- Hub state: `hubs` (one row per configured hub), `hub_commodities` (stock and parameters last
  applied) and `hub_trades` (what moved a stock or its price); names, operators and positions stay
  in `gameconfig/hubs.json`
- Contract state: `contract_weeks` (one row per week, with its cycler path), `contracts` (one per
  template and week) and `contract_contributions` (the leaderboards); the templates and the
  controller values stay in `gameconfig/contracts.json`
- Payments: `purchases` (one row per checkout) and `vip_subscriptions`; `stations.vip_until` is the VIP
  time they give, and the only part the simulation reads
- Connections: `players.last_seen_at` and `player_connection_days` (one row per player and UTC day
  on which they connected)
- Statistics: the `analytics_*` tables, which outlive the players and hold no link to a deleted one

Event processing ownership:

- `domain_events`: transient internal scheduler records for deferred execution
- `player_journal_entries`: player-facing history of completed events, kept for
  `JOURNAL_RETENTION_DAYS`

`factory_jobs` holds the factory job of each building (section 4.13). `docs/database.md` lists
every table, column, index and migration.

## 6. Station Settle Sequence

Decided in [ADR-0003](adr/0003-station-settlement.md) and built by roadmap Phase 1: the clock and
effective time (`P1-03`), event claiming (`P1-04`), the station lock (`P1-05`), the station
aggregate and repository (`P1-06`), the simulation (`P1-07a`) and the use case with the wake event
(`P1-07b`). The sequence covers building upgrades, factory jobs and, since `P5-09`, mining: the
simulation ends each mining phase at its own time, and the mining commands run as commands of the
sequence. A mining command also writes the asteroid units it moved, after its station save, in
the same transaction.

Every code path that reads or changes a station runs the same five steps in one database
transaction:

1. Lock the station row.
2. Load the station state.
3. Remove the factory jobs that the config no longer runs, then simulate from
   `last_simulated_at` to the effective time, in the domain.
4. Apply the command, if any, in the domain, then the factory start pass at the same instant. A
   command that needs rows outside the aggregate, such as the stock of a hub, reads and locks them
   first, after the simulation (`prepareCommand`). Asteroids are locked before the simulation, since
   a rig may arrive (`arrivalAsteroidIds`) and a waiting mining trip may start in it
   (`waitingTripAsteroidIds`).
5. Save the state and journal entries, and schedule one wake event at the wake instant
   (`nextWakeAt`): the next change that someone outside the station may see.

```mermaid
sequenceDiagram
    autonumber
    participant C as Caller (route or worker)
    participant S as settleStation use case
    participant DB as Postgres
    participant D as Domain (pure)

    C->>S: settle(stationId, effectiveAt, command?)
    Note over C,S: effectiveAt is the clock time for a request<br/>and the event due_at for a handler

    S->>DB: BEGIN
    S->>DB: SELECT ... FROM stations WHERE id = ? FOR NO KEY UPDATE
    Note over S,DB: Step 1. A second transaction for the same station waits here
    S->>DB: load buildings, factory jobs, inventory
    DB-->>S: state, lastSimulatedAt
    Note over S: settleAt = max(lastSimulatedAt, effectiveAt)

    S->>D: removeUnrunnableFactoryJobs(state, rules)
    D-->>S: runnable state
    S->>D: simulateStation(runnable state, lastSimulatedAt, settleAt, rules)
    D-->>S: settled state, journal entries

    opt a command was given
        S->>D: apply command to the settled state
        D-->>S: new state, or a typed error
        Note over S,DB: A typed error rolls back the whole transaction,<br/>the settle included
        S->>D: runStartPass(new state, rules)
        D-->>S: state with every pending job started or blocked
    end

    S->>D: nextWakeAt(state, rules), nextChangeAt(state, rules)
    D-->>S: wake instant and next change, or none

    S->>DB: save changed rows, last_simulated_at = settleAt,<br/>post transit releases dated at their arrival
    S->>DB: insert journal entries (occurred at their own instants)
    S->>DB: upsert the station.wake.v1 row due at the wake instant, or delete it
    S->>D: stationNetWorthHoldings(state), netWorthCalculator
    S->>DB: upsert the station's station_net_worth row
    S->>DB: COMMIT
    Note over S,DB: The station lock is released by the commit
    S-->>C: settled state
```

Rules that go with the sequence:

- **Station rules.** `rules` is the `StationRules` that `loadApiGameConfig` builds once at boot
  (`AppServices.stationRules`, section 4.6); the settle reads no config file. The base values and
  cost curves that the net worth is counted at come from the same load
  (`AppServices.netWorthValuation`).
- **The net worth comes last.** The last write of step 5 is the station's row of
  `station_net_worth`, counted from the state just saved (`recordStationNetWorth`, ADR-0012,
  section 4), so every settle and every command keeps the leaderboard's row of the station current.
  It reads no row. The settle takes no explicit lock after it, and a command then writes only rows
  that the locks it already holds cover, which the net worth recount of the world bootstrap relies
  on (section 4.19).
- **Jobs the config no longer runs.** A factory job whose blueprint was removed from the config,
  or now runs in another building type, is removed before the simulation (ADR-0006, Known gaps).
  The save compares the new state with the state as loaded, so it deletes the job's row. The
  inputs of a running cycle of such a job are lost.
- **Effective time.** A request uses the injected clock, read once. An event handler uses the
  event's `due_at`, so an event processed late gives the same state as one processed on time.
  Nothing in a service or handler reads the wall clock.
- **Time never moves back.** The settle works with `max(last_simulated_at, effectiveAt)`, so
  `last_simulated_at` only increases. A late event for a station that is already settled past its
  due time changes nothing.
- **Every command ends with the start pass.** After a command the settle runs `runStartPass` at
  the settle instant (ADR-0006, section 6): a job that the command placed as `pending` starts or
  is blocked, and a blocked job that the command let start (inputs given back by a stop, a storage
  level that raises the capacity) starts at once. So a stored state never holds a job that waits
  for the start pass, and no command has to remember it. A rig's cargo needs no command: since
  `P5-09` the return is a term of the simulation, which credits the cargo before the start pass
  of the same instant.
- **A rejected command saves nothing.** A typed error from the command rolls back the transaction,
  and the settle with it. The next settle computes the same state again.
- **One wake event.** Each station has at most one `station.wake.v1` row in `domain_events`, due
  at `nextWakeAt(state, rules)`: the next change (`nextChangeAt`) when someone outside the station
  may see it, otherwise the first later change that writes a journal entry or comes from a term
  that is not quiet, or the first change after the wake look-ahead (ADR-0003, section 3). The
  settle returns both instants, and the station snapshot sends the next change as
  `next_change_at`. The row has the fixed idempotency key
  `station.wake.v1:<stationId>` and is upserted on the existing unique index on
  `idempotency_key`. Its handler runs the same sequence with no command. A late or repeated wake changes nothing, because settling twice to the
  same instant changes nothing.
- **One station lock.** The lock is a `FOR NO KEY UPDATE` row lock on `stations` taken in step 1.
  It excludes other settles of the same station, but not inserts that reference the station,
  which `FOR UPDATE` would block. The `simulation_locks` table and the `requiresStationLock` flag
  are removed (done in `P1-05`).
- **Lock order.** Station row, then the station's `domain_events` rows, then mining operation
  rows, then asteroid rows. A transaction locks at most one station. The event processor
  therefore locks the station first and claims the event row second, and treats an event that is
  gone or no longer due as superseded. Phase 6 adds two kinds of row at the end of this order: the
  row of a trading hub (`withHubLock`, section 4.16) or of a contract week (`withCyclerLock`,
  section 4.18), at most one of them per transaction that holds a station lock, then system account
  rows of the ledger. The creation of a contract week, which holds no station lock and no hub lock,
  is the one transaction that locks two contract week rows, in the order of their `opens_at`. [ADR-0008](adr/0008-currency-and-ledger.md) defines the ledger,
  [ADR-0009](adr/0009-hub-markets.md) the hub market and
  [ADR-0011](adr/0011-delivery-contracts.md) the delivery contracts within it. The order governs acquiring a lock that the
  transaction does not hold yet. Rows covered by the station lock it already holds (the station
  row and the wake row among them) may be written at any point, so the save of step 5 comes last.
- **Station-local settling.** Step 3 reads only rows the station owns. A value that comes from the
  shared world (for example what a rig will mine, or the price of a trade) is fixed by a command and
  stored on a station row before the simulation uses it. The player's `wallet` and `transit`
  accounts are rows of the station too: step 5 posts the `transit_release` of an arrived trade trip
  to them through the ledger, which locks them without waiting, since only a holder of the station
  lock writes them.

**In the code.** `settleStation(deps, tx, request)` (`apps/api/src/application/settle-station.ts`)
runs the five steps in a caller's transaction, and `settleStationOfPlayer(deps, request, andThen)`
opens the transaction through the `StationTransactions` port, finds the player's station, settles
it and runs `andThen` in the same transaction before it commits. The use case is application code:
it reaches the database only through six ports (`application/ports/`), whose Drizzle adapters are
in `infra/` and are built once by `createStationPorts` (`app-services.ts`):

| Port                  | Step | Adapter                                                         | What it does                                                                                                                           |
| --------------------- | ---- | --------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| `StationTransactions` | 1    | `DrizzleStationTransactions` (`infra/station-transactions.ts`)  | Opens a transaction (`db.transaction`) and takes the station lock in it (`withStationLock`).                                           |
| `StationRepository`   | 2, 5 | `DrizzleStationRepository` (`infra/station.repository.ts`)      | Loads the aggregate and saves the rows that differ (section 4.13).                                                                     |
| `AsteroidLocks`       | 2, 5 | `DrizzleAsteroidLocks` (`infra/asteroid-locks.ts`)              | Locks and reads the asteroids whose units may move, then writes those that changed, with the player's scan.                            |
| `StationJournal`      | 5    | `DrizzleStationJournal` (`infra/station-journal.ts`)            | Appends `player_journal_entries` rows, mapped from the simulation's entries by `toStationJournalRecord`.                               |
| `StationWakeSchedule` | 5    | `DrizzleStationWakeSchedule` (`infra/station-wake-schedule.ts`) | Upserts the station's wake row at `nextWakeAt`, resetting its processing columns, or deletes it (`docs/database.md`, `domain_events`). |
| `StationNetWorths`    | 5    | `DrizzleStationNetWorths` (`infra/station-net-worths.ts`)       | Upserts the station's row of `station_net_worth` (section 4.19).                                                                       |

A command is a `StationCommand`, a pure function `(settled, at) => state` applied at the settle
instant, which the settle follows with the start pass. The build, upgrade, cancel and production commands
are of this kind (sections 4.4 and 4.4a), and so, since `P5-09`, are the mining launch and
recall: `asteroidIds` of the request names the asteroids they need, the settle locks them with those
of the arrivals and of the waiting trips, and the command changes the operations and the asteroids of the state, so the
rigs away that the power rules read and the next phase end in the wake row follow it. Event handlers settle in the processor's transaction, which holds the station lock already
(`settleEventStation`, `services/domain-events/settle-before-handling.ts`). Between the load and the
save only pure code runs, which is what the repository's `save` relies on.

`services/station-settlement.ts` builds the use case's dependencies from `AppServices`
(`settleStationDeps`): the six ports, the station rules, the net worth valuation, the game catalog
for the journal text, and the histogram
`beltwork_station_settle_duration_seconds` (section 4.14), which records every settle by trigger
and result. `application/settle-station.test.ts` tests the use case against in-memory ports, and
`services/settle-station.test.ts` against Postgres through the routes and the processor.

The station and mining commands do not call `settleStationOfPlayer` directly but
`settleStationOfPlayerIdempotently` (`application/idempotent-command.ts`, section 4.17), which is
`settleStationOfPlayer` for a request without an `Idempotency-Key`. With a key it takes the
station lock itself, reads the key before the settle, and stores the response after `andThen`, in
the same transaction.

## 7. Future Work

Every item of the [roadmap](roadmap.md) is built. What the MVP leaves out on purpose is listed in
its section 15, and the questions that remain for the owner, the known engineering follow-ups among
them, in its section 16.
