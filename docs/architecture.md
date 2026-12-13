# Beltwork Architecture (Current Implementation)

This document reflects the currently implemented web + API behavior in this repository.

## 1. Goals and Constraints

### Goals

- Playable station and map loop with authentication and persistent state.
- Server-authoritative snapshots for station and map.
- Simple, testable architecture for iterative feature delivery.

### Current Constraints

- No websocket/push updates.
- API is authoritative; frontend refreshes by query/mutation responses.
- Build and upgrade flows for station buildings are temporary and free/instant.
- Factory production is not implemented yet. The `factory_jobs` table exists in the schema for a
  later phase, but no route or service reads or writes it.

## 2. Runtime Components

- `apps/web`: React + TypeScript SPA.
- `apps/api`: Fastify + TypeScript API.
- `packages/game-config` (`@beltwork/game-config`): Zod schemas, the typed `GameCatalog`,
  cross-file reference checks and the loader for `gameconfig/*.json`. Used by the API. It may
  import only `zod` and Node built-ins (enforced by ESLint) and holds no game rules.
- `packages/contracts` (`@beltwork/contracts`): Zod schemas and inferred types for every HTTP
  request, response and error body, and one contract per route (`apiRoutes`). Used by the API; the
  web client will use it too (roadmap item `P0-09b`). It may import only `zod` (enforced by
  ESLint) and holds no logic beyond wire decoding: the transforms and refinements a schema needs
  to turn raw JSON, path or query values into typed values (such as the comma-separated journal
  filters).
- `postgres`: persistent storage for game/auth state.

## 3. Frontend Architecture

### 3.1 Authenticated Shell and Routes

Authenticated routes are mounted under one shell (`StationLayout` + `StationProvider` + journal notification provider):

- `/station`: station canvas home
- `/journal`: player journal history
- `/map`: map canvas
- `/account`: account settings

Unauthenticated route:

- `/login`

Additional behavior:

- `/` redirects to `/station` when authenticated, else `/login`.
- `/station/*` unknown subpaths render a station-area not-found view.
- Legacy prefixed/nested route variants are removed from the canonical route set.

### 3.2 Station Page

The station home is a full-screen canvas scene:

- Background image: `public/assets/page/station_map.png`
- Fixed slot layout: 10 slots
- Camera interactions: pan/zoom with clamped boundaries to image extents
- Slot interactions:
  - hover/select by slot hit detection
  - selected slot opens right-side panel
- Rendering model:
  - occupied slots render building sprite
  - empty slots render `empty_platform.png`
  - hover highlights the sprite/platform, not borders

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

- `Upgrade` on building panels (temporary free/instant).
- `Go to Map` on scanner/mining docks panels.
- Storage panel shows station inventory.

### 3.3 Map Page

Map is a full-screen canvas with entity renderers and right-side panel:

- Camera pan/zoom is clamped to API world bounds.
- Background draws world border rectangle (no origin cross lines).
- Entities: stations and asteroids.
- Asteroids support scan action via API (`POST /v1/asteroids/:id/scan`).

### 3.4 Journal Page

Journal is a dedicated authenticated page that:

- fetches `GET /v1/journal/events`
- renders completed player-facing events with filters and cursor pagination
- formats timestamps in the player browser locale/timezone
- derives white/blue/orange UI styling from backend importance values
- stays separate from shell-wide completion banners

### 3.5 Frontend State Model

State is managed through `StationProvider` / `useStationState`:

- Station snapshot (`/v1/station`) drives station inventory/buildings/buildables.
- Map snapshot (`/v1/map`) drives map entities and bounds.
- Mutations (`build`, `upgrade`, `scan`) refresh local state from API responses.
- Successful shell refreshes, due-event refreshes, and station actions increment a shared refresh revision.
- Shell-wide completion banners poll the journal endpoint after those refreshes and show new journal entries for 8 seconds.

No `react-query` usage in the current implementation.

## 4. Backend Architecture

### 4.1 API Surface (Implemented)

Session/Auth:

- `GET /v1/session/bootstrap`
- `POST /v1/session/start-now`
- `POST /v1/auth/login`
- `POST /auth/login` (alias)
- `POST /v1/auth/google`
- `POST /v1/settings/account`
- `POST /v1/settings/account/google-link`
- `POST /v1/session/logout`

Station:

- `GET /v1/station`
- `POST /v1/station/buildings`
- `PATCH /v1/station/buildings/:buildingId`

Journal:

- `GET /v1/journal/events`

Map:

- `GET /v1/map`
- `POST /v1/asteroids/:id/scan`

Mining:

- `POST /v1/mining/operations`
- `PATCH /v1/mining/operations/:operationId`

Health:

- `GET /live`
- `GET /ready`

Current journal route behavior:

- optional filter query params: `date_range`, `importance`, `event_type`
- optional cursor query param: `cursor`
- newest-first paged response with `next_cursor`

### 4.2 HTTP Contracts

Every route has a contract in `@beltwork/contracts` (`apiRoutes`, grouped by area): its method,
path, the schemas of the inputs it reads (`params`, `query`, `body`) and the response schema of
each status code it sends. `docs/route.md` names the contract and schemas of every route.

- Registration: `registerApiRoutes` (`routes/index.ts`) calls one `register*Routes` per area.
  Each handler is registered with `registerContractRoute` (`http/contract-route.ts`), which takes
  the method and path from the contract and runs, in this order, before the handler:
  1. Session, for routes registered with `requireSession(services)` (`http/session.ts`): no
     valid session cookie answers `401 unauthorized`, before any input is read. The type of
     `registerContractRoute` only accepts this option on a contract that declares that response.
  2. Input: `parseRouteInputs` (`http/validation.ts`) parses the inputs the contract declares, in
     the order `params`, `query`, `body`. Any failure answers `400 invalid_payload`
     (`invalidPayload(details)`) whose `details` are the Zod issues of every invalid input, in
     that order. Inputs the contract does not declare are not read.
- Handlers: `ContractRouteHandler<Route, Auth>` receives `(request, reply, input)`, where `input`
  holds the parsed `params`, `query` and `body` (`RouteInputs<Route>`) and the session as
  `auth`. Its return type is the `200` body of the contract or a reply already sent:
  `reply.code(404).send(body)` only compiles with a body of the 404 schema, and returning an error
  body without its status does not compile (`http/contract-route.test.ts` holds
  `@ts-expect-error` cases for both). Rules that span inputs and services (the email and password
  pair of account settings, journal cursor decoding) stay in the handler.
- Output: services return the contract types (`StationSnapshotResponse`, `MapSnapshotResponse`,
  `JournalEventsResponse`, `AuthProfile`). `types/api.ts` keeps only API-internal types (server
  options, `AppServices`, auth helpers). Responses are not validated at runtime.
- Errors: every error code is listed once in `API_ERROR_CODES` (`ApiErrorCode`), and route
  contracts pick the codes of each status from it. Each route maps its service error codes to
  statuses in its handler (`switch` on the code). A code that the contract does not declare for that command is rethrown and answers
  `500`. Roadmap item `P0-10` moves this mapping to one error handler.
- Contract test: `routes/contracts.test.ts` checks that the registered routes are exactly
  `apiRoutes`, then drives every route through `app.inject` and parses each real response with the
  schema of its status. Its last test fails when a declared response, one per status and error
  code, is never exercised, unless it is listed with the reason it cannot be produced over HTTP
  today (`UNREACHABLE_RESPONSES`, `KNOWN_BROKEN_RESPONSES`). That test reads what the others
  recorded, so it skips itself, with a message, when another test of the file was filtered out or
  failed.
- Build: like `@beltwork/game-config`, the package exports its sources under the
  `@beltwork/source` condition (typecheck, Vitest, `tsx`) and its compiled `dist/` to Node. Both
  Docker images copy its manifest before `npm ci`; the API image builds it and copies its `dist/`.

### 4.3 Station Snapshot Contract

`GET /v1/station` (and the station build/upgrade and mining responses) returns
`stationSnapshotResponseSchema`:

- root `id`, `x`, `y`
- `inventory[]`
- `buildings[]` with `slot_index`
- `buildable_buildings[]`
- `mining_rig_capacity`
- `active_mining_operations[]`

Placement is read from `station_buildings.slot_index`; there is no `stations.building_layout` in current contract.

### 4.4 Station Build/Upgrade Rules (Current Temporary Rules)

Build (`POST /v1/station/buildings`):

- input: `{ building_type, slot_index }`
- slot must be `1..10`
- slot must be empty
- only one building per type per station
- buildable types currently restricted to 8 station building ids
- created instantly at level 1 (free)

Upgrade (`PATCH /v1/station/buildings/:buildingId` with `{ action: 'upgrade' }`):

- building must belong to current player station
- increments level by 1 instantly (free)

Concurrency safety:

- build flow executes in transaction and locks station row (`FOR UPDATE`).

### 4.5 Map Contract

`GET /v1/map` returns:

- `world_bounds { min_x, max_x, min_y, max_y }`
- `stations[]`
- `asteroids[]`

Asteroids can be scanned per player; scanned rows include additional details such as
`name`, `yield_multiplier`, `composition`, and scanned snapshot metadata.

### 4.6 Game Config

Balancing data lives in `gameconfig/*.json` and is described file by file in
`gameconfig/README.md`.

- Loading: `apps/api/src/index.ts` calls `loadApiGameConfig` (`apps/api/src/game-config.ts`)
  once, before the server is built. It reads every file from `GAME_CONFIG_DIR` (default: the
  repository's `gameconfig/`), validates each against its schema, runs the cross-file reference
  rules, and builds the `GameCatalog`: its data is deeply frozen and its id indexes have no
  mutating methods. It then reads the settings the API looks up by name, which fails when one is
  missing: `miningDockRigConfig` (`mining-config.service.ts`) gives the `mining_docks` rig and
  rig slot scaling.
- Failure: any issue stops the process before it listens. Every issue is printed to standard
  error as `file at path: message`, and the process exits with code 1.
- Injection: the result, `ApiGameConfig`, is passed to `buildServerWithServices` and reaches
  services and domain event handlers as `AppServices.catalog` and `AppServices.miningDockRig`. No
  module reads config files or recomputes these settings on its own, and nothing is cached at
  module level. Small pure projections, such as `mapRules` (`map/config.ts`), turn catalog data
  into the shapes services use.
- Tests: `apps/api/src/test/testGameConfig.ts` loads the repository config once per test file
  with the same loader; `createTestServices` and `buildTestServer` inject it.
- CLI: `npm run config:validate` runs the same validation without the API, with `tsx` on the
  package sources, so the CLI is not compiled into `dist/`. The asteroid
  generation script (`npm run asteroids:generate`) loads the catalog the same way as the API.
- Build: the package exports its TypeScript sources under the `@beltwork/source` export
  condition. API typechecking (`tsconfig.test.json`), Vitest and `tsx` (dev server and scripts)
  use that condition, so they need no build of the package. The API production build
  (`tsconfig.json`) and the Node runtime use the package's compiled `dist/`, so
  `npm run build` builds `packages/*` before `apps/*`. The API Docker image copies the package
  `dist/` and `gameconfig/`.

## 5. Persistence and Data Ownership

Current ownership summary:

- Station coordinates: `stations` (`x`, `y`)
- Building placement: `station_buildings.slot_index`
- Building identity/state: `station_buildings`
- Inventory: `station_inventory`
- Player journal history: `player_journal_entries`
- Map asteroids: `asteroid`
- Per-player scanned asteroid snapshots: `scanned_asteroids`

Event processing ownership:

- `domain_events`: transient internal scheduler records for deferred execution
- `player_journal_entries`: retained player-facing history of completed events

Migration path used in this branch:

- `0004`: added temporary `stations.building_layout`
- `0005`: backfilled `station_buildings.slot_index`, enforced constraints, dropped `building_layout`

## 6. Future Work (Not Implemented Yet)

- Factory production (blueprint selection, production cycles, routes) backed by `factory_jobs`.
- Full event-driven worker loop with durable processing of due domain events.
- Cost/time-based building upgrade economy replacing temporary instant/free behavior.
