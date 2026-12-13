# Route Reference

This document describes the current API and frontend route contracts in the repository.

## 1. API Routes (Implemented)

Every API route has a contract in `packages/contracts` (`@beltwork/contracts`). The contract gives
the method, the path, the Zod schema of each input the route reads, and the Zod schema of the body
for each status code it sends. The API registers each handler at the method and path of its
contract (`registerContractRoute`, `apps/api/src/http/contract-route.ts`), validates the inputs
with the contract schemas, and types each reply by status code. Every type below is inferred from
the schema of the same name (`stationSnapshotResponseSchema` gives `StationSnapshotResponse`).

Every route handles a request in the same order:

1. A route that returns `401 unauthorized` checks the session cookie first. Without a valid
   session it answers `401 unauthorized`, even when the inputs are also invalid.
2. The inputs the contract declares are validated in the order path parameters, query, body.
   When any is invalid the route answers `400 invalid_payload`, and `details` lists the issues of
   every invalid input, in that order. With a single invalid input, `details` holds exactly the Zod
   issues of that input. Inputs a route does not declare are ignored.
3. The handler runs and answers `200`, or one of the other statuses its contract declares.

The **Contract** column names the entry in `apiRoutes`. The schemas are exported from the
package root. The contract test `apps/api/src/routes/contracts.test.ts` checks that the served
routes are exactly the routes of `apiRoutes`, and that real responses parse with these schemas.

Notation in the **Errors** columns: `status code`, several codes for one status separated by `|`.
`401 unauthorized` is listed once per table when every route of the table returns it.

## 1.1 Health

Contracts: `apiRoutes.health` (`packages/contracts/src/health.ts`).

| Method | Path     | Contract | Purpose                     | 200 body                  | Other responses                |
| ------ | -------- | -------- | --------------------------- | ------------------------- | ------------------------------ |
| `GET`  | `/live`  | `live`   | Liveness probe.             | `livenessResponseSchema`  | none                           |
| `GET`  | `/ready` | `ready`  | Readiness (database) probe. | `readinessResponseSchema` | `503` `notReadyResponseSchema` |

`GET /ready` answers `503 { "status": "not_ready" }` when the database check fails. This body is
not the error envelope of section 3.

## 1.2 Session and Account

Contracts: `apiRoutes.auth` (`packages/contracts/src/auth.ts`). Every `200` body is
`authenticatedSessionResponseSchema` (`{ "authenticated": true, "profile": AuthProfile }`),
except the two routes that say otherwise.

| Method | Path                               | Contract           | Purpose                                           | Body schema                    | Errors                                                                                                                                                                     |
| ------ | ---------------------------------- | ------------------ | ------------------------------------------------- | ------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET`  | `/v1/session/bootstrap`            | `sessionBootstrap` | Resolve auth state from the session cookie.       | none                           | none. `200` body: `sessionBootstrapResponseSchema` (`{ "authenticated": false }` or the authenticated body)                                                                |
| `POST` | `/v1/session/start-now`            | `startNow`         | Create guest player, station and session.         | none                           | `404 player_not_found`                                                                                                                                                     |
| `POST` | `/v1/auth/login`                   | `login`            | Email and password login.                         | `loginRequestSchema`           | `400 invalid_payload`, `401 invalid_credentials`, `404 player_not_found`                                                                                                   |
| `POST` | `/auth/login`                      | `loginAlias`       | Alias for `/v1/auth/login`.                       | `loginRequestSchema`           | same as `/v1/auth/login`                                                                                                                                                   |
| `POST` | `/v1/auth/google`                  | `googleSignIn`     | Google sign-in, creating the player if needed.    | `googleIdTokenRequestSchema`   | `400 invalid_payload`, `401 invalid_google_token \| google_email_not_verified`, `404 player_not_found`                                                                     |
| `POST` | `/v1/settings/account`             | `accountSettings`  | Rename, or save email and password.               | `accountSettingsRequestSchema` | `400 invalid_payload`, `401 unauthorized`, `404 player_not_found`, `409 email_already_used`                                                                                |
| `POST` | `/v1/settings/account/google-link` | `googleLink`       | Link a Google identity to the current account.    | `googleIdTokenRequestSchema`   | `400 invalid_payload`, `401 unauthorized \| invalid_google_token \| google_email_not_verified`, `404 player_not_found`, `409 google_identity_in_use \| email_already_used` |
| `POST` | `/v1/session/logout`               | `logout`           | Revoke the session, if any, and clear the cookie. | none                           | none. `200` body: `logoutResponseSchema` (`{ "ok": true }`)                                                                                                                |

`AuthProfile` (`authProfileSchema`): `id`, `display_name`, `auth_type` (`guest`, `local` or
`google`), `email`, `google_linked`, `google_linked_email`. `email` and `google_linked_email` are
empty strings when the player has none.

`POST /v1/settings/account` takes `display_name`, `email` and `password`, all optional. `email`
and `password` must be sent together; otherwise the route answers `400 invalid_payload` with the
single detail `{ "message": "email and password must be provided together" }`.

Known bug: `409 email_already_used` (account settings, Google link) is declared but not sent
today. `isUniqueViolation` does not see the PostgreSQL error that Drizzle wraps, so a taken email
answers `500`. The contract test asserts that `500` in two tests named `... answer(s) 500 instead
of 409 email_already_used ...` and lists both responses in `KNOWN_BROKEN_RESPONSES`; PR #5
(`fix/unique-violation-detection`) fixes the bug, and those tests then expect the `409`.

## 1.3 Station

Contracts: `apiRoutes.station` (`packages/contracts/src/station.ts`). Every route returns
`401 unauthorized` without a session. Every `200` body is `stationSnapshotResponseSchema`.

| Method  | Path                                | Contract          | Purpose                                                 | Input schemas                                                                    | Errors                                                                                                                                                 |
| ------- | ----------------------------------- | ----------------- | ------------------------------------------------------- | -------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `GET`   | `/v1/station`                       | `getStation`      | Return the station snapshot of the current player.      | none                                                                             | `404 station_not_found`                                                                                                                                |
| `POST`  | `/v1/station/buildings`             | `createBuilding`  | Build in an empty slot (free and instant for now).      | body `createStationBuildingRequestSchema`                                        | `400 invalid_payload \| unsupported_building_type \| invalid_slot_index`, `404 station_not_found`, `409 slot_occupied \| building_type_already_exists` |
| `PATCH` | `/v1/station/buildings/:buildingId` | `upgradeBuilding` | Start an upgrade (free, finalised by a deferred event). | params `stationBuildingParamsSchema`, body `upgradeStationBuildingRequestSchema` | `400 invalid_payload`, `404 station_not_found \| building_not_found`, `409 building_already_upgrading`                                                 |

### Station Build Request

`POST /v1/station/buildings` (`createStationBuildingRequestSchema`). `slot_index` is an integer
from 1 to 10 (`STATION_SLOT_COUNT`). `400 invalid_slot_index` is declared because the station
service still checks the slot, but it cannot be sent: the body schema rejects the same values
first, with `400 invalid_payload`.

```json
{
  "building_type": "fusion_reactor",
  "slot_index": 1
}
```

### Station Upgrade Request

`PATCH /v1/station/buildings/:buildingId` (`upgradeStationBuildingRequestSchema`). A
`buildingId` that is not a UUID answers `404 building_not_found`.

```json
{
  "action": "upgrade"
}
```

### Station Snapshot Response Shape

`stationSnapshotResponseSchema`, used by:

- `GET /v1/station`
- `POST /v1/station/buildings`
- `PATCH /v1/station/buildings/:buildingId`
- `POST /v1/mining/operations`
- `PATCH /v1/mining/operations/:operationId`

```json
{
  "id": "station-uuid",
  "x": 1234,
  "y": 5678,
  "inventory": [{ "resource_key": "metals", "amount": 100 }],
  "buildings": [
    {
      "id": "building-uuid",
      "building_type": "mining_docks",
      "level": 2,
      "status": "upgrading",
      "upgrade_finish_at": "2026-01-01T00:01:00.000Z",
      "slot_index": 1
    }
  ],
  "buildable_buildings": [{ "id": "life_support", "name": "Life Support" }],
  "mining_rig_capacity": 1,
  "active_mining_operations": [
    {
      "id": "operation-uuid",
      "asteroid_id": "asteroid-uuid",
      "status": "mining",
      "phase_started_at": "2026-01-01T00:00:00.000Z",
      "phase_finish_at": "2026-01-01T00:05:00.000Z",
      "return_origin_progress": null,
      "quantity": 0,
      "quantity_target": 600,
      "cargo_capacity": 600,
      "estimated_asteroid_remaining_units": 850,
      "asteroid_remaining_units_at_mining_start": 900
    }
  ]
}
```

Notes:

- `id`, `x`, `y` are root fields. Slot ownership is represented in `buildings[].slot_index`.
- `buildings[].status` is `idle` or `upgrading`; `upgrade_finish_at` is set only while upgrading.
- `active_mining_operations[].status` is `flying_to_destination`, `mining` or `returning`.
  `return_origin_progress` is set only while returning.
- Timestamps are UTC ISO 8601 strings as produced by `Date.prototype.toISOString()`.

## 1.4 Map and Asteroids

Contracts: `apiRoutes.map` (`packages/contracts/src/map.ts`). Both routes return
`401 unauthorized` without a session.

| Method | Path                     | Contract       | Purpose                                                     | Input schemas                 | 200 body                     | Errors                                          |
| ------ | ------------------------ | -------------- | ----------------------------------------------------------- | ----------------------------- | ---------------------------- | ----------------------------------------------- |
| `GET`  | `/v1/map`                | `getMap`       | World bounds, stations and asteroids for the map view.      | none                          | `mapSnapshotResponseSchema`  | none                                            |
| `POST` | `/v1/asteroids/:id/scan` | `scanAsteroid` | Store or refresh the player's scan snapshot of an asteroid. | params `asteroidParamsSchema` | `asteroidScanResponseSchema` | `400 invalid_payload`, `404 asteroid_not_found` |

### Map Snapshot Response Shape

`mapSnapshotResponseSchema`. An asteroid is either `unscannedMapAsteroidSchema` (position only)
or `scannedMapAsteroidSchema`, told apart by `is_scanned`. A scanned asteroid adds `template_id`,
`scanned_remaining_units`, `scanned_at`, and `name`, `yield_multiplier` and `composition` from the
asteroid template (left out when the template is no longer in the config).

```json
{
  "world_bounds": {
    "min_x": 0,
    "max_x": 10000,
    "min_y": 0,
    "max_y": 10000
  },
  "stations": [{ "id": "station-uuid", "name": "Commander", "x": 1234, "y": 5678 }],
  "asteroids": [
    { "id": "ast-uuid", "x": 2222, "y": 3333, "is_scanned": false },
    {
      "id": "ast-uuid-2",
      "x": 4444,
      "y": 5555,
      "is_scanned": true,
      "name": "Metal-Rich Fragment",
      "yield_multiplier": 1.15,
      "composition": { "metals": 0.7, "conductors": 0.15, "carbon_materials": 0.1, "water": 0.05 },
      "template_id": "metal_rich",
      "scanned_remaining_units": 999,
      "scanned_at": "2026-01-01T00:00:00.000Z"
    }
  ]
}
```

### Asteroid Scan Response Shape

`asteroidScanResponseSchema`:

```json
{
  "scanned": true,
  "asteroid_id": "ast-uuid",
  "remaining_units": 999,
  "scanned_at": "2026-01-01T00:00:00.000Z"
}
```

## 1.5 Mining

Contracts: `apiRoutes.mining` (`packages/contracts/src/mining.ts`). Both routes return
`401 unauthorized` without a session, and answer with `stationSnapshotResponseSchema`.

| Method  | Path                                 | Contract          | Purpose                                    | Input schemas                                                                   | Errors                                                                                                                      |
| ------- | ------------------------------------ | ----------------- | ------------------------------------------ | ------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------- |
| `POST`  | `/v1/mining/operations`              | `startOperation`  | Send a mining rig to an asteroid.          | body `startMiningOperationRequestSchema`                                        | `400 invalid_payload`, `404 station_not_found \| asteroid_not_found`, `409 no_available_mining_rig`                         |
| `PATCH` | `/v1/mining/operations/:operationId` | `recallOperation` | Recall a rig that is flying out or mining. | params `miningOperationParamsSchema`, body `recallMiningOperationRequestSchema` | `400 invalid_payload`, `404 station_not_found \| asteroid_not_found \| operation_not_found`, `409 operation_not_recallable` |

`POST /v1/mining/operations` takes `{ "asteroid_id": "<uuid>" }`. `PATCH
/v1/mining/operations/:operationId` takes `{ "action": "recall" }`. On recall,
`404 asteroid_not_found` is a defensive check that cannot be sent today: the asteroid of an
operation that is not complete cannot be deleted (`mining_operations.asteroid_id` has no
`ON DELETE`).

## 1.6 Journal

Contracts: `apiRoutes.journal` (`packages/contracts/src/journal.ts`).

| Method | Path                 | Contract     | Purpose                                          | Input schemas                    | 200 body                      | Errors                                    |
| ------ | -------------------- | ------------ | ------------------------------------------------ | -------------------------------- | ----------------------------- | ----------------------------------------- |
| `GET`  | `/v1/journal/events` | `listEvents` | Page through the player's journal, newest first. | query `journalEventsQuerySchema` | `journalEventsResponseSchema` | `400 invalid_payload`, `401 unauthorized` |

Query parameters, all optional and each given at most once:

- `date_range`: `all` (default), `24h`, `7d` or `30d`.
- `importance`: comma-separated list of `info`, `important`, `warning`.
- `event_type`: comma-separated list of `station.building.upgrade.finalize.v1`,
  `station.mining.rig.arrived.v1`, `station.mining.rig.returned.v1`.
- `cursor`: the `next_cursor` of a previous page. A cursor that cannot be decoded answers
  `400 invalid_payload` with the detail `{ "code": "custom", "path": ["cursor"], "message": "Invalid journal cursor" }`.

The response holds up to 20 `events` (`id`, `event_type`, `importance`, `description`,
`occurred_at`) and `next_cursor`, which is `null` on the last page.

## 2. Frontend Route Contract (Implemented)

| Path         | Auth Required | Purpose                                               |
| ------------ | ------------- | ----------------------------------------------------- |
| `/`          | Conditional   | Redirects to `/station` (auth) or `/login` (no auth). |
| `/login`     | No            | Sign in / Start now entry page.                       |
| `/station`   | Yes           | Station canvas home page.                             |
| `/station/*` | Yes           | Station-area not-found for unknown station subpaths.  |
| `/journal`   | Yes           | Player journal history.                               |
| `/map`       | Yes           | World map canvas page.                                |
| `/account`   | Yes           | Account settings page.                                |

Canonical authenticated routes are `/station`, `/journal`, `/map`, `/account`.

Legacy path notes:

- Legacy prefixed and nested route variants are removed from the canonical route set.

## 3. Error Responses

Routes send their own errors in one envelope, `apiErrorResponseSchema`
(`packages/contracts/src/errors.ts`):

```json
{ "error": "<code>", "details": [] }
```

- `error` is a stable, machine-readable code, one of `API_ERROR_CODES` (type `ApiErrorCode`). Each
  route contract narrows it to the codes listed in section 1 for each status
  (`apiErrorSchema([...codes])`), so every error body a route declares is an `ApiErrorResponse`
  (checked by `packages/contracts/src/routes.test.ts`).
- `details` is present only with `400 invalid_payload` (`invalidPayloadErrorSchema`). It lists the
  Zod issues of the rejected input: each has a `message`, and usually a `code` and a `path`
  (`apiErrorDetailSchema`).

The status of each code is chosen in the route handlers under `apps/api/src/routes`. Exceptions to
the envelope:

- `GET /ready` answers `503 { "status": "not_ready" }`.
- Errors raised by Fastify before a handler runs are not part of any contract and use Fastify's
  own shape (`statusCode`, `error` as the HTTP reason phrase, `message`, and a `FST_ERR_*` `code`
  for body errors): an unknown route (`404`), a malformed JSON body or an empty body sent with
  `content-type: application/json` (`400`).
- Unexpected errors answer `500` in Fastify's shape, with the error message. For a failed query
  that message includes the SQL and its parameters. Roadmap item `P0-10` replaces this with
  `500 internal_error` and no detail.
