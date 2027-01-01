# Route Reference

This document describes the current API and frontend route contracts in the repository.

## 1. API Routes (Implemented)

Every API route has a contract in `packages/contracts` (`@beltwork/contracts`). The contract gives
the method, the path, the Zod schema of each input the route reads, and the Zod schema of the body
for each status code it sends. The API registers each handler at the method and path of its
contract (`registerContractRoute`, `apps/api/src/http/contract-route.ts`), validates the inputs
with the contract schemas, and types each reply by status code. Every type below is inferred from
the schema of the same name (`stationSnapshotResponseSchema` gives `StationSnapshotResponse`).

Every route handles a request in the same order. Before any of these steps, a `POST`, `PUT`,
`PATCH` or `DELETE`, or the opening of the live update stream (section 1.15), whose `Origin` header
is not the web app's answers `403 origin_not_allowed` (section 3.2), and every response carries the
API's security headers ([`docs/security.md`](security.md)).

1. A route that returns `429 rate_limited` checks the request budget of the client first (section
   1.2). Over budget, it answers `429 rate_limited`, before the session or any input is read.
2. A route that returns `401 unauthorized` checks the session next: the cookie, or the bearer token of a phone app. Without a valid
   session it answers `401 unauthorized`, even when the inputs are also invalid. With one, the
   request counts as a connection of its player, for the daily active players that size the
   delivery contracts (D32): the player's last connection date and the row of the UTC day are
   recorded before the route does its own work, at most once every `LAST_SEEN_THROTTLE_SECONDS`
   (300 by default) on one day (`docs/database.md`, `players` and `player_connection_days`). A
   request more than `AWAY_SUMMARY_MIN_ABSENCE_SECONDS` after the last connection also starts the
   "While you were away" summary (section 1.6).
   A `GET` with the header `x-player-idle: 1` (a page that nobody uses), `GET /v1/map/ships` and
   `GET /v1/stream` record no connection.
3. The inputs the contract declares are validated in the order path parameters, query, body,
   then, on an idempotent command (section 1.10), the `Idempotency-Key` header. When any is invalid
   the route answers `400 invalid_payload`, and `details` lists the issues of every invalid input,
   in that order. With a single invalid input, `details` holds exactly the Zod issues of that
   input. Inputs a route does not declare are ignored.
4. The handler runs and answers `200`, or one of the other statuses its contract declares. The
   only status below `400` other than `200` is the `304` of a conditional `GET` (section 1.7).

Between steps 1 and 2, Fastify reads the body of every `POST`, `PUT`, `PATCH` and `DELETE` request
that sends one,
so a malformed JSON body answers `400 invalid_payload` even on a route that needs a session or
reads no body (section 3.2). A client over its budget gets `429 rate_limited` instead: the body is
not read.

The **Contract** column names the entry in `apiRoutes`. The schemas are exported from the
package root. The contract test `apps/api/src/routes/contracts.test.ts` checks that the served
routes are exactly the routes of `apiRoutes`, and that real responses parse with these schemas.
The one route of the end-to-end stack is outside `apiRoutes`, in `testRoutes`, because no other
API serves it (section 1.14).

Notation in the **Errors** columns: `status code`, several codes for one status separated by `|`.
`401 unauthorized` is listed once per table when every route of the table returns it.

## 1.1 Health

Contracts: `apiRoutes.health` (`packages/contracts/src/health.ts`).

| Method | Path       | Contract  | Purpose                                   | 200 body                       | Other responses                |
| ------ | ---------- | --------- | ----------------------------------------- | ------------------------------ | ------------------------------ |
| `GET`  | `/live`    | `live`    | Liveness probe.                           | `livenessResponseSchema`       | none                           |
| `GET`  | `/ready`   | `ready`   | Readiness probe: database and migrations. | `readinessResponseSchema`      | `503` `notReadyResponseSchema` |
| `GET`  | `/metrics` | `metrics` | Metrics, in the Prometheus text format.   | `metricsResponseSchema` (text) | `401 unauthorized`             |

`GET /ready` answers `200 { "status": "ready" }` when the database answers and has the latest
migration of the code's journal (a later one is accepted). Otherwise it answers
`503 { "status": "not_ready", "reason": "..." }` (`notReadyReasonSchema`): `database_unreachable`
when the database does not answer, `migrations_pending` when it lacks a migration, and
`check_failed` when the check itself fails (the journal cannot be read, for example). This body is
not the error envelope of section 3.

`GET /metrics` answers the metrics of the API process as `text/plain; version=0.0.4`, not JSON
(`docs/architecture.md`, section 4.14, lists them). When `METRICS_TOKEN` is set, which production
requires, a request without `Authorization: Bearer <METRICS_TOKEN>` gets `401 unauthorized`; no
session is involved. The worker serves the same route on `WORKER_METRICS_PORT`, outside the API.

Every response carries `X-Request-Id`, the id of the request in the API's logs, except the answer
to a request the HTTP parser refuses (section 3), which never becomes a request. A request may send
its own `X-Request-Id` (1 to 128 letters, digits, `-`, `_`, `.` or `:`); any other value is
replaced with a new UUID.

## 1.2 Session and Account

Contracts: `apiRoutes.auth` (`packages/contracts/src/auth.ts`). Every `200` body is
`authenticatedSessionResponseSchema` (`{ "authenticated": true, "profile": AuthProfile }`),
except the routes that say otherwise.

| Method | Path                               | Contract               | Purpose                                                     | Body schema                    | Errors                                                                                                                                                                                         |
| ------ | ---------------------------------- | ---------------------- | ----------------------------------------------------------- | ------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET`  | `/v1/session/bootstrap`            | `sessionBootstrap`     | Resolve auth state from the session.                        | none                           | none. `200` body: `sessionBootstrapResponseSchema` (`{ "authenticated": false }` or the authenticated body)                                                                                    |
| `POST` | `/v1/session/start-now`            | `startNow`             | Create guest player, station and session.                   | none                           | `404 player_not_found`, `429 rate_limited`                                                                                                                                                     |
| `POST` | `/v1/auth/login`                   | `login`                | Email and password login.                                   | `loginRequestSchema`           | `400 invalid_payload`, `401 invalid_credentials`, `404 player_not_found`, `429 rate_limited`                                                                                                   |
| `POST` | `/auth/login`                      | `loginAlias`           | Alias for `/v1/auth/login`.                                 | `loginRequestSchema`           | same as `/v1/auth/login`                                                                                                                                                                       |
| `POST` | `/v1/auth/google`                  | `googleSignIn`         | Google sign-in, creating the player if needed.              | `idTokenRequestSchema`         | `400 invalid_payload`, `401 invalid_google_token \| google_email_not_verified`, `404 player_not_found`, `429 rate_limited`                                                                     |
| `POST` | `/v1/auth/apple`                   | `appleSignIn`          | Sign in with Apple, creating the player if needed.          | `idTokenRequestSchema`         | `400 invalid_payload`, `401 invalid_apple_token`, `404 player_not_found`, `429 rate_limited`                                                                                                   |
| `POST` | `/v1/settings/account`             | `accountSettings`      | Rename, pick a portrait, or save email and password.        | `accountSettingsRequestSchema` | `400 invalid_payload`, `401 unauthorized \| invalid_credentials`, `404 player_not_found`, `409 email_already_used`, `429 rate_limited`                                                         |
| `POST` | `/v1/settings/account/google-link` | `googleLink`           | Link a Google identity to the current account.              | `idTokenRequestSchema`         | `400 invalid_payload`, `401 unauthorized \| invalid_google_token \| google_email_not_verified`, `404 player_not_found`, `409 google_identity_in_use \| email_already_used`, `429 rate_limited` |
| `POST` | `/v1/settings/account/apple-link`  | `appleLink`            | Link an Apple identity to the current account.              | `idTokenRequestSchema`         | `400 invalid_payload`, `401 unauthorized \| invalid_apple_token`, `404 player_not_found`, `409 apple_identity_in_use \| email_already_used`, `429 rate_limited`                                |
| `POST` | `/v1/auth/password-reset/request`  | `requestPasswordReset` | Email a link to set a new password.                         | `passwordResetRequestSchema`   | `400 invalid_payload`, `429 rate_limited`, `503 email_unavailable`. `200` body: `{ "ok": true }`, whether or not an account has the email                                                      |
| `POST` | `/v1/auth/password-reset`          | `resetPassword`        | Set a new password with the token of the link, and sign in. | `passwordResetSchema`          | `400 invalid_payload \| invalid_reset_token`, `404 player_not_found`, `429 rate_limited`                                                                                                       |
| `POST` | `/v1/settings/account/delete`      | `deleteAccount`        | Delete the player and their station for good.               | `deleteAccountRequestSchema`   | `400 invalid_payload`, `401 unauthorized \| invalid_credentials \| invalid_apple_token`, `429 rate_limited`, `503 payments_unavailable`. `200` body: `{ "ok": true }`                          |
| `POST` | `/v1/session/logout`               | `logout`               | Revoke the session, if any, and clear the cookie.           | none                           | `429 rate_limited`. `200` body: `logoutResponseSchema` (`{ "ok": true }`)                                                                                                                      |

Rate limit: a route contract that names a rate-limit budget (`rateLimit`, `RATE_LIMIT_BUDGETS`)
declares `429 rate_limited` (`rateLimitedErrorSchema`), and the API limits exactly those routes
(`apps/api/src/http/rate-limit.ts`). Every route that changes state names one, and so does the
live update stream. There are five budgets, each counted per client IP address and apart from the
others, in the memory of the API process:

- `auth`: the routes that sign in, create a guest or change credentials (every route of this table
  except `sessionBootstrap`, `requestPasswordReset` and `logout`), `AUTH_RATE_LIMIT_MAX` requests (default 20) per
  `AUTH_RATE_LIMIT_WINDOW_MS` (default 60 000 ms);
- `trade`: the hub quote and the trip commit (section 1.9) and the delivery quote (section 1.12),
  `TRADE_RATE_LIMIT_MAX` requests (default 120) per `TRADE_RATE_LIMIT_WINDOW_MS` (default
  60 000 ms) ([ADR-0013](adr/0013-market-abuse-guards.md), section 5);
- `write`: every other route that changes state: `logout` above, the station commands (section
  1.3), the production commands (section 1.3a), the asteroid scan (section 1.4), the mining
  commands (section 1.5) and the posts, blocks and decisions on reports of the world chat (section 1.16), `WRITE_RATE_LIMIT_MAX` requests (default 300) per
  `WRITE_RATE_LIMIT_WINDOW_MS` (default 60 000 ms);
- `email`: the routes that send an email: `requestPasswordReset` above and the two forms of the site
  (section 1.18), `EMAIL_RATE_LIMIT_MAX` requests (default 5) per `EMAIL_RATE_LIMIT_WINDOW_MS`
  (default 600 000 ms, ten minutes);
- `report`: the reports of chat messages (section 1.16), `REPORT_RATE_LIMIT_MAX` requests (default 20) per `REPORT_RATE_LIMIT_WINDOW_MS` (default 600 000 ms, ten minutes);
- `stream`: the opening of the live update stream (section 1.15), `STREAM_RATE_LIMIT_MAX` openings
  (default 30) per `STREAM_RATE_LIMIT_WINDOW_MS` (default 60 000 ms).

Every request counts, invalid and unauthenticated ones included. Responses of these routes carry
`x-ratelimit-limit`, `x-ratelimit-remaining` and `x-ratelimit-reset` of their budget; a `429` also
carries `retry-after`, in seconds.

`AuthProfile` (`authProfileSchema`): `id`, `display_name`, `auth_type` (`guest`, `local`,
`google` or `apple`), `email`, `has_password`, `google_linked`, `google_linked_email`, `apple_linked`,
`apple_linked_email`, `portrait`. The emails are empty strings when the player has none. Apple's is
often a relay address, for a player who hides their own. `portrait` is the commander
portrait, from 1 to `COMMANDER_PORTRAIT_COUNT` (16): the one the player picked (`players.portrait`),
a random one stored when the account is created (guests, Google and Apple sign-ups and bots alike); players created before that get the one a hash of their id gives.

`POST /v1/settings/account` takes `display_name`, `email`, `password`, `current_password` and
`portrait`, all optional. A player who has a password must send it as `current_password` with a new
email and password, or the answer is `401 invalid_credentials`.
A `portrait` outside 1 to `COMMANDER_PORTRAIT_COUNT` answers `400 invalid_payload`. `email`
and `password` must be sent together; otherwise the route answers `400 invalid_payload` with the
single detail `{ "message": "email and password must be provided together" }`. A saved password
has `PASSWORD_MIN_LENGTH` (8) to `PASSWORD_MAX_LENGTH` (128) characters of any kind, kept as typed
(`newPasswordSchema`); a shorter or longer one answers `400 invalid_payload`. Sign-in checks only
that a password is sent, so a password saved before this rule still signs in. A sign-in with an
email that has no account, or an account without a password, hashes the password all the same,
so `401 invalid_credentials` takes as long in every case.

Session rotation: a session token is never carried across a sign-in or a change of credentials.

- A phone app (`Origin` in `APP_ORIGINS`) gets no cookie. Where this section says cookie, the answer
  has the token in the `x-session-token` header, or `ended` after a logout or a deletion, and the app
  sends it as `Authorization: Bearer <token>` (ADR-0018).
- `start-now`, `login`, its alias, `google` and `apple` sign the browser in with a new session and revoke the
  session its cookie held before, if any. The player of that old session is kept.
- `accountSettings` with an email and a password answers with a new session cookie and revokes
  every other session of the player, on every device. A rename alone keeps the session and sends
  no cookie.
- `googleLink` and `appleLink` answer with a new session cookie and revoke the request's session when they link
  the identity, and keep the session when the identity was already the player's.
- `google` or `apple` with an email that belongs to a player without this Google or Apple account hands
  the player over: the provider proves the email, which the player never did. The password, the other
  Google and Apple accounts, the reset links and every session of the player end. When the player has
  an account of the other provider with the same email, that proof exists already: the new account
  joins it, and nothing ends.
- `sessionBootstrap` extends the session to 30 days again, at most once a day, and then sends the same
  cookie again.
- `resetPassword` revokes every session of the player and answers with a new session cookie.

Password reset. `requestPasswordReset` answers `{ "ok": true }` before it looks the account up, so
neither the answer nor its time tells whether the email has one; `503 email_unavailable` means only
that the server has no mail server. An account gets at most one email per 2 minutes. The link is
`<WEB_APP_URL>/reset-password#token=<token>`: the token is in the fragment, which reaches no server.
It works for one hour and once, and stops working when the player saves an email and a password or
uses another link. A player who only used Google may set a password this way, and still signs in with
Google. A used, expired or unknown token answers `400 invalid_reset_token`.

Sign in with Apple. Only the iPhone app offers it. An Apple account whose email Apple does not prove, or
does not give, signs in without one, and always leads to the same player. A server without the
`APPLE_SIGN_IN_*` settings answers `401 invalid_apple_token`. A player with an account who hides their
email from Apple gets a second one, since nothing tells that they are the same person. To join both, they
delete the second and link Apple to the first.

Account deletion. A player who has a password must send it, or the answer is
`401 invalid_credentials`. The API first closes the player's open payment forms at Stripe and ends a
subscription that would renew, at once and without a refund. When Stripe does not answer, the route
answers `503 payments_unavailable` and deletes nothing, though a subscription that already ended
stays ended. Then it deletes the player, their station and their chat messages in one transaction and
clears the cookie. With `apple_authorization_code`, a fresh one of Sign in with Apple that only the iPhone app has, it also ends the game's access to the player's Apple account. A code that Apple refuses answers `401 invalid_apple_token` and deletes nothing; the app then asks again or sends none. What stays, without the player, is in `docs/database.md`, "Foreign Keys".

## 1.3 Station

Contracts: `apiRoutes.station` (`packages/contracts/src/station.ts`). Every route returns
`401 unauthorized` without a session. Every `200` body is `stationSnapshotResponseSchema`. The three
| `PUT` | `/v1/station/course` | `setCourse` | Send the station drifting towards a place on the map, or stop it. | body `setStationCourseRequestSchema` | `400 invalid_payload`, `404 station_not_found`, `409 thrusters_required`, `422 idempotency_key_reused`, `429 rate_limited` |
commands, `createBuilding`, `updateBuilding` and `discardGoods`, are idempotent: they take an optional
`Idempotency-Key` header and also return `422 idempotency_key_reused` (section 1.10).

| Method   | Path                                    | Contract             | Purpose                                                                              | Input schemas                                                                   | Errors                                                                                                                                                                                                                                                                                                                                                                                 |
| -------- | --------------------------------------- | -------------------- | ------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET`    | `/v1/station`                           | `getStation`         | Settle the station and return its snapshot.                                          | none                                                                            | `404 station_not_found`                                                                                                                                                                                                                                                                                                                                                                |
| `POST`   | `/v1/station/buildings`                 | `createBuilding`     | Start a construction in an empty slot.                                               | body `createStationBuildingRequestSchema`                                       | `400 invalid_payload \| unsupported_building_type \| invalid_slot_index`, `404 station_not_found`, `409 slot_occupied \| building_type_already_exists \| prerequisite_not_met \| construction_queue_full \| vip_required \| insufficient_resources`, `422 idempotency_key_reused`, `429 rate_limited`                                                                                  |
| `PATCH`  | `/v1/station/buildings/:buildingId`     | `updateBuilding`     | Upgrade a building to its next level, or cancel its running construction or upgrade. | params `stationBuildingParamsSchema`, body `updateStationBuildingRequestSchema` | `400 invalid_payload`, `404 station_not_found \| building_not_found`, `409 building_under_construction \| building_already_upgrading \| max_level_reached \| prerequisite_not_met \| life_support_level_too_low \| construction_queue_full \| vip_required \| insufficient_resources \| construction_not_running \| needed_by_queue`, `422 idempotency_key_reused`, `429 rate_limited` |
| `DELETE` | `/v1/station/construction-queue/:jobId` | `cancelWaitingBuild` | Take a waiting construction or upgrade out of the queue, with a full refund.         | params `jobId`                                                                  | `400 invalid_payload`, `404 station_not_found \| queue_item_not_found`, `409 needed_by_queue`, `422 idempotency_key_reused`, `429 rate_limited`                                                                                                                                                                                                                                        |
| `POST`   | `/v1/station/inventory/discard`         | `discardGoods`       | Throw goods of the inventory away for nothing, which frees storage.                  | body `discardGoodsRequestSchema`                                                | `400 invalid_payload`, `404 station_not_found`, `409 insufficient_inventory`, `422 idempotency_key_reused`, `429 rate_limited`                                                                                                                                                                                                                                                         |

Every route of this section settles the station before it answers (ADR-0003): in one transaction
it locks the station, brings it to the clock time, applies the command if there is one, saves the
result with the journal entries of what happened in between, and moves the station's wake event
to its wake instant, the next change that someone outside the station may see
(`docs/architecture.md`, section 6). A read therefore writes: an upgrade whose
finish has passed is complete in the response, and its journal entry is dated at the finish, even
when no worker ran. The same holds for a construction. A command that answers an error has written
nothing, the settle included. A construction or an upgrade that finished before the request counts
as complete, so the same building can be upgraded again at once.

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

The build starts the construction of the building at level 0 (ADR-0005). The checks run in this
order. The service makes the first before the settle; the others are made in the settle, at the
clock time, by the command (`buildStationBuilding` in
`packages/domain/src/station/commands/build.ts`):

1. `building_type` is a building of `gameconfig/buildings.json` whose `enabled` flag is set, or
   `400 unsupported_building_type`;
2. the station has no building of this type, built or under construction, or
   `409 building_type_already_exists`;
3. no building stands in the slot, or `409 slot_occupied`;
4. the station meets every prerequisite (`unlock_prereqs.buildings_required`, a building under
   construction counts as level 0), or `409 prerequisite_not_met`;
5. no construction or upgrade runs on the station (one job per station, decision D4), or
   `409 construction_queue_full`;
6. the inventory holds the cost of level 1 (`base_build_cost`), or `409 insufficient_resources`.

On success the cost leaves the inventory at once, and the building finishes
`base_build_time_sec` (rounded up to a whole second) after the order. The first settle at or after
that instant raises it to level 1 and writes a journal entry of type
`station.building.construction.completed.v1`, dated at the finish. Credits are never part of the
cost (decision D8). Two builds of one station run one after the other under the station lock, so
the second sees the first's construction and debit: they cannot both spend the same resources.

### Station Upgrade Request

`PATCH /v1/station/buildings/:buildingId` with the body `upgradeStationBuildingRequestSchema`, one
of the two actions of `updateStationBuildingRequestSchema` (the other is the cancel below). A
`buildingId` that is not a UUID answers `404 building_not_found`.

```json
{
  "action": "upgrade"
}
```

The upgrade starts the construction of the building's next level (ADR-0005), by the same rules as
a build. The checks run in this order, in the settle, at the clock time, by the command
(`upgradeStationBuilding` in `packages/domain/src/station/commands/upgrade.ts`):

1. the station has a building with this id, or `404 building_not_found`;
2. the building runs no job of its own: not under construction (`409 building_under_construction`)
   and not upgrading (`409 building_already_upgrading`);
3. the next level is not above the building's `max_level`, or `409 max_level_reached`;
4. the station meets every prerequisite of the new level (`unlock_prereqs` and the `upgrade_prereqs`
   up to it), or `409 prerequisite_not_met`;
5. for a factory (the refinery or the assembler), the next level is not above the level that life
   support allows, or `409 life_support_level_too_low`: the stat that
   `station_constraints.factory_gate_stat` names at the level of life support, rounded down, which
   is the level of life support today. A station without built life support allows no factory
   level. The gate reads levels only, so dry life support still allows its level, and life support
   that is upgrading allows the level it has. The snapshot names the gate before the request, in
   the factory's `next_level.life_support_gate`;
6. no construction or upgrade of another building runs on the station (decision D4), or
   `409 construction_queue_full`;
7. the inventory holds the cost of the next level, or `409 insufficient_resources`.

A building whose type is no longer `enabled` in `gameconfig/buildings.json` can still be upgraded:
the flag only governs new buildings. The cost and the time of level `n` are `base_build_cost` and
`base_build_time_sec` times `upgrade_curve.cost_multiplier_per_level ^ (n - 1)` and
`upgrade_curve.time_multiplier_per_level ^ (n - 1)`, each rounded up to a whole unit or second.
From the `from_level` of each of its `level_extra_costs` on, the cost also holds that entry's
resources, such as `station_parts` from level 5 of most buildings (`gameconfig/README.md`). A
level that raises a stat named by one of its `stat_increase_costs` also holds that entry's
resources, such as the `rig_kits` of each level of the mining docks that adds a rig slot (levels
3 and 7, roadmap item `P5-07`). The station must hold them too. The snapshot shows the cost and the time as the building's
`next_level`. On
success the cost leaves the inventory at once, and the building keeps its level until the
finish. The first settle at or after that instant raises the level by one and writes a journal
entry of type `station.building.upgrade.finalize.v1`, dated at the finish. Credits are never part of the cost
(decision D8). Two upgrades of one station run one after the other under the station lock, so the
second sees the first's running upgrade and debit.

### Construction Queue

While a job runs, the build and upgrade orders of a VIP wait behind it, up to `vip.waiting_builds`
of `gameconfig/shop.json`. Beyond that the answer is `409 construction_queue_full`. For anyone else
nothing changes: the same order answers `409 construction_queue_full`, or `409 vip_required` when
the body holds `"queue": true`, which says that the player asked to wait.

- The order is checked against the station as the jobs before it will leave it, and an upgrade is
  for the level after the last one that runs or waits for its building.
- The cost leaves the inventory when the player queues. The time is fixed when the job starts, at
  the exact finish of the one before it. A job starts also when VIP has ended meanwhile.
- A waiting construction reserves its slot and its building type.
- `DELETE /v1/station/construction-queue/:jobId` cancels a waiting job with a full refund. A job
  that has started, or that another cancel removed, answers `404 queue_item_not_found`.
- A cancel, of the running job or of a waiting one, answers `409 needed_by_queue` when a later job
  could then no longer start. Otherwise the cancel of the running job starts the next one at once.

### Station Cancel Request

`PATCH /v1/station/buildings/:buildingId` with the body `cancelStationBuildingRequestSchema`. A
`buildingId` that is not a UUID answers `404 building_not_found`.

```json
{
  "action": "cancel"
}
```

The cancel stops the building's running construction or upgrade and gives its full cost back
(ADR-0005). The checks run in this order, in the settle, at the clock time, by the command
(`cancelStationConstruction` in `packages/domain/src/station/commands/cancel.ts`):

1. the station has a building with this id, or `404 building_not_found`;
2. the building runs a construction or an upgrade, or `409 construction_not_running`. A job that
   finished before the request has completed in the settle, so cancelling it also answers `409`
   and refunds nothing.

On success the cost of the level the job would have reached is added back to the inventory in
full, whatever the station's storage use (ADR-0007, section 8). The refund is computed from
`gameconfig/buildings.json` with the same rule as the debit, so it equals the debit unless the
config changed the cost of that level between the two requests. A cancelled construction removes
the building: its slot is free, its type may be built again, and its row is deleted. A cancelled
upgrade leaves the building at its level, idle, with its factory job if it has one. Either way the
construction queue (decision D4) is free again, the settle runs the factory start pass, which the
refund may unblock (ADR-0006, section 6), and the station's wake event moves to its wake instant
(ADR-0003, section 3), or is deleted when there is none. A building whose type is no longer `enabled` can still be
cancelled. Two cancels of one station run one after the other under the station lock, so only the
first refunds: the second answers `404 building_not_found` for a cancelled construction and
`409 construction_not_running` for a cancelled upgrade.

### Station Move Request

`PATCH /v1/station/buildings/:buildingId` with the body `moveStationBuildingRequestSchema`. A
`buildingId` that is not a UUID answers `404 building_not_found`.

```json
{
  "action": "move",
  "slot_index": 9
}
```

The building takes the slot, and whatever holds the slot, a building or a waiting construction, takes
the building's old one (`moveStationBuilding` in `packages/domain/src/station/commands/move.ts`). It
costs nothing and changes nothing else: constructions, upgrades, factory jobs, the queue and trips go
on. A building may move while it is constructed or upgraded. A move to its own slot changes nothing.
A slot outside 1 to 10 answers `400 invalid_payload`.

### Station Course Request

`PUT /v1/station/course` with the body `setStationCourseRequestSchema`, the place where the player
dropped the station, in whole map units:

```json
{
  "x": 2400,
  "y": 8000
}
```

The station drifts there in a straight line, from where it is now and at the speed of its thrusters, in
place of the course it had (ADR-0020). The course may end before the place, at the first spot where the
station may park: `course` of the answer says where. The place where the station is stops it. Without
the water that it needs, the station waits (`course.started_at` is `null`) and goes on by itself.
Without built Station Thrusters the answer is `409 thrusters_required`.

`drift` of the snapshot has what a client needs to show a course before it is set: the speed, the
longest distance, what it burns and the distances that a parking spot keeps. It is `null` without
built thrusters. `courseEnd` of `@beltwork/domain` gives the end.

### Discard Goods Request

`POST /v1/station/inventory/discard` with the body `discardGoodsRequestSchema`, a resource and a
whole number of units of at least 1:

```json
{
  "resource_key": "metals",
  "amount": 200
}
```

The units leave the inventory for good and nothing is paid for them. It is the way out for a station
over its storage capacity (ADR-0007, section 8) with goods that no hub buys. The command
(`discardGoods` in `packages/domain/src/station/commands/discard.ts`) runs in the settle, at the
clock time. `amount` is the most to discard: the station may have burned or used some units since the
client read its snapshot, so it discards what it holds when that is less, and answers
`409 insufficient_inventory` only when it holds none (or the resource does not exist).

The settle then runs the factory start pass, so a job that waited for storage may start (ADR-0006,
section 6), and the journal gets a `station.inventory.discarded.v1` entry (`info`, such as
`Discarded Metals x200.`) with the units that left.

### Station Snapshot Response Shape

`stationSnapshotResponseSchema`, used by:

- `GET /v1/station`
- `POST /v1/station/buildings`
- `PATCH /v1/station/buildings/:buildingId`
- `PUT /v1/station/course`
- `POST /v1/station/inventory/discard`
- `PUT /v1/station/buildings/:buildingId/production`
- `DELETE /v1/station/buildings/:buildingId/production`
- `POST /v1/mining/operations`
- `PATCH /v1/mining/operations/:operationId`

```json
{
  "id": "station-uuid",
  "x": 1234,
  "y": 5678,
  "course": null,
  "inventory": [{ "resource_key": "metals", "amount": 100 }],
  "buildings": [
    {
      "id": "building-uuid",
      "building_type": "mining_docks",
      "level": 2,
      "status": "upgrading",
      "upgrade_started_at": "2025-12-31T23:53:30.000Z",
      "upgrade_finish_at": "2026-01-01T00:01:00.000Z",
      "slot_index": 1,
      "factory_job": null,
      "next_level": {
        "level": 3,
        "cost": [
          { "resource_key": "metals", "amount": 218 },
          { "resource_key": "conductors", "amount": 52 },
          { "resource_key": "carbon_materials", "amount": 77 }
        ],
        "duration_sec": 450,
        "unmet_prerequisites": [],
        "effects": [],
        "life_support_gate": null
      }
    },
    {
      "id": "building-uuid-3",
      "building_type": "refinery",
      "level": 2,
      "status": "idle",
      "upgrade_started_at": null,
      "upgrade_finish_at": null,
      "slot_index": 3,
      "factory_job": {
        "blueprint_id": "refine_metal_plates",
        "status": "running",
        "blocked_reason": null,
        "target_cycles": null,
        "cycles_completed": 4,
        "cycle_started_at": "2026-01-01T00:03:11.328Z",
        "cycle_finish_at": "2026-01-01T00:04:50.535Z",
        "slowdown_reason": "too_hot"
      },
      "next_level": {
        "level": 3,
        "cost": [
          { "resource_key": "metals", "amount": 175 },
          { "resource_key": "conductors", "amount": 63 },
          { "resource_key": "carbon_materials", "amount": 50 }
        ],
        "duration_sec": 404,
        "unmet_prerequisites": [],
        "effects": [],
        "life_support_gate": { "allowed_level": 2 }
      }
    },
    {
      "id": "building-uuid-4",
      "building_type": "fusion_reactor",
      "level": 1,
      "status": "idle",
      "upgrade_started_at": null,
      "upgrade_finish_at": null,
      "slot_index": 4,
      "factory_job": null,
      "next_level": {
        "level": 2,
        "cost": [
          { "resource_key": "metals", "amount": 128 },
          { "resource_key": "conductors", "amount": 48 },
          { "resource_key": "carbon_materials", "amount": 32 }
        ],
        "duration_sec": 261,
        "unmet_prerequisites": [],
        "effects": [{ "kind": "power_generation_w", "current": 120000, "next": 153600 }],
        "life_support_gate": null
      }
    },
    {
      "id": "building-uuid-2",
      "building_type": "assembler",
      "level": 2,
      "status": "idle",
      "upgrade_started_at": null,
      "upgrade_finish_at": null,
      "slot_index": 5,
      "factory_job": {
        "blueprint_id": "assemble_station_parts",
        "status": "completed",
        "blocked_reason": null,
        "target_cycles": 5,
        "cycles_completed": 5,
        "cycle_started_at": null,
        "cycle_finish_at": null,
        "slowdown_reason": null
      },
      "next_level": {
        "level": 3,
        "cost": [
          { "resource_key": "metals", "amount": 237 },
          { "resource_key": "conductors", "amount": 119 },
          { "resource_key": "carbon_materials", "amount": 79 }
        ],
        "duration_sec": 555,
        "unmet_prerequisites": [],
        "effects": [],
        "life_support_gate": { "allowed_level": 2 }
      }
    }
  ],
  "buildable_buildings": [
    {
      "id": "refinery",
      "name": "Refinery",
      "cost": [
        { "resource_key": "metals", "amount": 70 },
        { "resource_key": "conductors", "amount": 25 },
        { "resource_key": "carbon_materials", "amount": 20 }
      ],
      "duration_sec": 200,
      "unmet_prerequisites": [{ "building_type": "life_support", "level": 1, "current_level": 0 }]
    }
  ],
  "mining_rig_capacity": 1,
  "docks_mining_rate_units_per_min": 65.4,
  "mining_rig": { "cargo_units": 250, "move_speed_units_per_min": 300 },
  "freighter_capacity": 0,
  "active_mining_operations": [
    {
      "id": "operation-uuid",
      "asteroid_id": "asteroid-uuid",
      "status": "mining",
      "started_at": "2025-12-31T23:56:00.000Z",
      "phase_started_at": "2026-01-01T00:00:00.000Z",
      "phase_finish_at": "2026-01-01T00:05:00.000Z",
      "return_origin_progress": null,
      "quantity": 0,
      "quantity_target": 600,
      "cargo_capacity": 600,
      "estimated_asteroid_remaining_units": 850,
      "asteroid_remaining_units_at_launch": 250,
      "mining_rate_units_per_min": 75.21,
      "travel_ms": 240000
    }
  ],
  "status": {
    "power": { "generation_w": 120000, "demand_w": 37920, "factor_permille": 1000 },
    "heat": { "production_mhps": 6660, "dissipation_mhps": 3600, "factor_permille": 540 },
    "storage": { "used_cm3": 80000, "capacity_cm3": 60000000, "over_capacity": false },
    "burned_resources": [
      {
        "resource_key": "water",
        "rate_millionths_per_ms": 80,
        "dry": false,
        "dry_at": "2026-01-01T00:20:50.000Z"
      }
    ],
    "life_support_dry": false,
    "efficiency_permille": 540,
    "slowdown_reason": "too_hot",
    "allowed_factory_level": 2
  },
  "next_change_at": "2026-01-01T00:01:00.000Z",
  "tier": {
    "tier": 1,
    "name": "Outpost",
    "total_levels": 4,
    "min_total_levels": 0,
    "next": { "name": "Settlement", "min_total_levels": 12 }
  }
}
```

The `status` of the example is illustrative: the example lists only some of the station's
buildings, so its figures are not the sums of the buildings shown. The running cycle of the
refinery at level 2 (a speed of 1.12) lasts `ceil(60 * 1000 * 1000 / (1.12 * 540)) = 99 207` ms at
the station factor of 540.

Notes:

- `id`, `x`, `y` are root fields. Slot ownership is represented in `buildings[].slot_index`.
- `inventory` is ordered by `resource_key`. `amount` is a whole number of units, at least 0
  (ADR-0004).
- `buildings` is ordered by `slot_index`. `status` is `constructing`, `idle` or `upgrading`;
  `upgrade_started_at` and `upgrade_finish_at` are set only while constructing or upgrading, to the
  order and to the instant the building reaches its next level, the time of that level after the
  order. A building under construction has `level` 0.
- `next_level` is the level after the building's `level`, with what reaching it takes, in the
  fields of a buildable entry (`cost`, `duration_sec`, `unmet_prerequisites`). Its `cost` lists
  the resources of `base_build_cost` first, then those that only the building's
  `level_extra_costs` add at that level, such as `station_parts`, then those that only its
  `stat_increase_costs` add because that level raises their stat, such as the `rig_kits` of a
  mining docks level that adds a rig slot. While the building
  is constructing or upgrading it is the level the running job reaches, whose cost was taken at
  the order; otherwise it is the level an upgrade would start. It is `null` when the building is at
  its `max_level` or when its type is no longer in `gameconfig/buildings.json`. It also carries:
  - `effects`: each stat that the building gives its station, a station constraint
    ([ADR-0007](adr/0007-station-constraints.md)) or the cargo of its mining rigs, as `{ kind, current, next }`, at its current
    level (0 while it is under construction) and at the next one, in this order of kinds:
    `power_generation_w` (a generator's generation while supplied with water, in whole watts),
    `heat_dissipation_mhps` (thousandths of a heat unit per second), `storage_capacity_cm3` (whole
    cubic centimetres), `factory_level_gate` (the highest factory level that life support
    allows) and `rig_cargo_units` (the units each mining rig carries home at most). Empty for a
    building that gives none, such as a factory. Today the reactor, the radiators, storage, life
    support and the mining docks give one each.
  - `life_support_gate`: `{ allowed_level }` when the building is a factory and the next level is
    above the level that life support allows (check 5 of the upgrade above, which answers
    `409 life_support_level_too_low`), and `null` otherwise. It is a field of the next level, like
    `unmet_prerequisites`, because it is a condition of reaching that level: a building at its
    maximum level has no next level and no gate to show, and the same field would serve any later
    gate on a level.
- `factory_job` is the building's factory job ([ADR-0006](adr/0006-factory-jobs.md)), or `null`
  when it has none. `status` is `running` (a cycle is in progress: its inputs are taken, and its
  outputs arrive at `cycle_finish_at`), `blocked` (the next cycle cannot start, for the
  `blocked_reason` `storage_full` or `missing_inputs`) or `completed` (a batch ran all its cycles;
  the job stays until it is replaced or stopped). `blocked_reason` is set only while `blocked`, and
  `cycle_started_at` and `cycle_finish_at` only while `running`. `target_cycles` is the number of
  cycles of a batch job, `null` for a continuous one, and `cycles_completed` counts the cycles
  that ended. `slowdown_reason` is the `slowdown_reason` of `status` below for a `running` or
  `blocked` job, and `null` for a `completed` one, which starts no cycle. It speaks of the job's
  next cycle: a running cycle keeps the duration of the factor at its start, which may have had
  another reason or none. Section 1.3a starts and stops a job.
- `buildable_buildings` lists the buildings of `gameconfig/buildings.json` whose `enabled` flag is
  set and that the station does not have yet, in config order. Each entry carries what its
  construction takes: `cost` (the resources of level 1, `{ resource_key, amount }`, in the order
  of `base_build_cost`, never credits), `duration_sec` (whole seconds to level 1) and
  `unmet_prerequisites` (each prerequisite the station does not meet yet, as
  `{ building_type, level, current_level }`; a building under construction counts as level 0).
  Whether the station holds the cost and whether its construction queue is free are read from
  `inventory` and `buildings`.
- `construction_queue` and `mining_queue` hold what waits, in the order it starts, with a `position`
  from 1: `jobs[]` (`building_id`, `building_type`, `slot_index` and the `level` to reach) and
  `trips[]` (`asteroid_id`). `capacity` is how much may wait at once, `0` without VIP. For a VIP,
  and while a job waits, `next_level` and `buildable_buildings` describe an order that comes after
  every job of the queue, and a type that waits is not buildable.
- `mining_rig_capacity` is the number of rigs the station's `mining_docks` level allows, `0`
  without mining docks or while they are under construction. A launch answers `409 no_available_mining_rig` when
  `active_mining_operations` already holds that many.
- `freighter_capacity` is the number of freighters the station's `trade_dock` level allows, `0`
  without a Trade Dock or while it is under construction. `GET /v1/hubs` gives the same number as
  `max_active_freighters`.
- `docks_mining_rate_units_per_min` is the units a rig launched now mines in one minute before the
  asteroid's yield multiplier: the rig's `mining_speed_units_per_min` times the docks'
  `mining_rate_multiplier` at their level, to the millionth (`65.4` at level 2). `null` without
  mining docks or while they are under construction. A launch multiplies it by the asteroid's
  `yield_multiplier` of `GET /v1/map` and rounds the product to the millionth: that is the
  operation's `mining_rate_units_per_min`.
- `mining_rig` is the rig the docks send out, from the docks in `gameconfig/buildings.json`:
  `cargo_units`, the units it carries at most at the docks' level (their `rig_cargo_units` stat, `250`
  at level 2), and `move_speed_units_per_min`, its flight speed in map units per minute, from
  `operational_rules.rig`, times `ship_speed_multiplier` of `gameconfig/shop.json` while the station
  is VIP. `null` without mining
  docks or while they are under construction. With the rate above, the position of the station
  and an asteroid of `GET /v1/map`, a client previews a launch with `previewMiningTrip` of
  `@beltwork/domain`, which gives what the launch reserves and how long the trip takes (roadmap
  item `P5-06`).
- Each of `active_mining_operations` carries `travel_ms`, the one-way flight time between the
  station and the asteroid in whole milliseconds, fixed at launch. With `phase_finish_at`,
  `quantity_target` and `mining_rate_units_per_min` it dates the instant the rig is home if
  nothing recalls it (`miningOperationHomeAt` of `@beltwork/domain`).
- `status` holds the station's constraint figures at the instant of the snapshot
  ([ADR-0007](adr/0007-station-constraints.md), computed by `stationStatus` in
  `packages/domain/src/station/status.ts`):
  - `power`: `generation_w` and `demand_w` in whole watts, and `factor_permille`,
    `min(1000, floor(1000 * generation / demand))` (section 4). A dry reactor generates its
    baseline.
  - `heat`: `production_mhps` and `dissipation_mhps` in thousandths of a heat unit per second, and
    `factor_permille`, `min(1000, floor(1000 * dissipation / production))` (section 5).
  - `storage`: `used_cm3` and `capacity_cm3` in whole cubic centimetres, and `over_capacity`
    (section 8). Above capacity factory cycles do not start and a launch answers
    `409 storage_full`. A use above `Number.MAX_SAFE_INTEGER` is sent as that bound, still over
    capacity.
  - `burned_resources`: each resource that the station's buildings burn (section 6), by
    `resource_key`, with the total `rate_millionths_per_ms`, whether it is `dry`, and `dry_at`, the
    instant it runs dry at that rate if nothing else takes or adds it. `dry_at` is `null` while it
    is dry, and for an instant after the year 9999, which a timestamp cannot name (a station that
    holds billions of units).
  - `life_support_dry`: built life support lacks a resource it burns.
  - `efficiency_permille`: the station efficiency factor of section 7, the share of full speed at
    which a cycle that starts now runs, never below the configured floor.
  - `slowdown_reason`: `null` at full speed, otherwise `no_water` while life support is dry,
    `low_power` while the power factor is not above the heat factor, and `too_hot` while it is.
  - `allowed_factory_level`: the highest level that life support allows a factory, 0 without built
    life support.
- `active_mining_operations` lists the operations whose `completed_at` is `null`, oldest launch
  first. `status` is `flying_to_destination`, `mining` or `returning`, and `phase_started_at` and
  `phase_finish_at` bound the current phase. `quantity_target` is the haul: the units the launch
  reserved on the asteroid, `min(cargo_capacity, units left)`, or after a recall the units mined
  by then ([ADR-0010](adr/0010-mining-reservation.md)). `quantity` is the units mined: it stays
  `0` during the `mining` phase and is written at its end, or by a recall while mining; the web
  app computes the live cargo from the phase times. `cargo_capacity` is the rig's cargo.
  `estimated_asteroid_remaining_units` is the player's current scan of the asteroid, or without
  one the scan stored at launch, or `null`. `asteroid_remaining_units_at_launch` is the units the
  asteroid had left just after this launch's reservation, `0` when it took the last ones, and
  `null` only for an operation launched before the reservation existed.
  `mining_rate_units_per_min` is the units the rig mines in one minute, fixed at launch (roadmap
  item `P5-02`): the mining phase lasts `quantity_target` at that rate, whatever happens to the
  docks during the trip. `return_origin_progress` is set only while returning: the fraction of the
  full trip the rig flies home, below 1 when it was recalled on the way out. The columns behind
  these fields are in `docs/database.md` (`mining_operations`).
- `next_change_at` is the instant at which the station next changes without a command (`null`
  when nothing will): the end of a running factory cycle, the finish of a construction or an
  upgrade, the end of a mining phase, the arrival or the return of a trade trip, the instant a
  burned resource runs dry, the instant burning brings an over-capacity station within its
  capacity, or the end of the 30-minute hold of a journal condition that has cleared (roadmap item
  `P4-07`), whichever comes first. What the snapshot shows goes stale then, so a client that shows
  it asks for a new one at that instant, as the web app does (`useStationState`). The station's
  wake event may be due later ([ADR-0003](adr/0003-station-settlement.md), section 3). It is
  also `null` when the next change is after the year 9999, which a timestamp cannot name: a
  station whose only next change is the dry instant of a hoard of billions of units, whose
  `dry_at` is `null` for the same reason.
- `tier` is the station's visual tier, its name, the sum of the built levels (`total_levels`) and the `next` tier, `null` at the last one (`station_tiers` of `gameconfig/buildings.json`):
  the highest tier whose `min_total_levels` the sum of the built levels of its buildings reaches
  (`stationTier` of `@beltwork/domain`; a building under construction adds nothing). It picks the
  station's image and the value of its help crates (section 1.19): there is still no station level (ADR-0005).
- Timestamps are UTC ISO 8601 strings as produced by `Date.prototype.toISOString()`.

## 1.3a Production

Contracts: `apiRoutes.production` (`packages/contracts/src/production.ts`). Both routes return
`401 unauthorized` without a session, and every `200` body is `stationSnapshotResponseSchema`
(section 1.3). Both are idempotent: they take an optional `Idempotency-Key` header and also return
`422 idempotency_key_reused` (section 1.10). They apply the commands of
[ADR-0006](adr/0006-factory-jobs.md), section 7, in the settle sequence of section 1.3, and the
settle then runs the factory start pass at the same instant.

| Method   | Path                                           | Contract          | Purpose                                                             | Input schemas                                                             | Errors                                                                                                                                                                                                                                                                                        |
| -------- | ---------------------------------------------- | ----------------- | ------------------------------------------------------------------- | ------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `PUT`    | `/v1/station/buildings/:buildingId/production` | `startProduction` | Start a factory job in a building without an active one.            | params `stationBuildingParamsSchema`, body `startProductionRequestSchema` | `400 invalid_payload \| invalid_batch_count`, `404 station_not_found \| building_not_found \| blueprint_not_found`, `409 blueprint_not_runnable_in_building \| building_under_construction \| building_level_too_low \| factory_job_active`, `422 idempotency_key_reused`, `429 rate_limited` |
| `DELETE` | `/v1/station/buildings/:buildingId/production` | `stopProduction`  | Stop the building's job and return the inputs of its running cycle. | params `stationBuildingParamsSchema`                                      | `400 invalid_payload`, `404 station_not_found \| building_not_found \| factory_job_not_found`, `422 idempotency_key_reused`, `429 rate_limited`                                                                                                                                               |

A `buildingId` that is not a UUID answers `404 building_not_found`, like a building of another
station.

### Start Production Request

`PUT /v1/station/buildings/:buildingId/production` (`startProductionRequestSchema`). `mode` is
`continuous` (the job runs until it is stopped) or `batch` (the job runs
`batch_count` cycles, then is `completed`). `batch_count` is required for a batch and is a whole
number of at least 1; above `global_rules.max_batch_cycles` of `gameconfig/blueprints.json` (1000)
it answers `400 invalid_batch_count`.

```json
{ "blueprint_id": "refine_metal_plates", "mode": "batch", "batch_count": 20 }
```

The start checks, in this order: the building belongs to the player's station
(`404 building_not_found`), the blueprint exists (`404 blueprint_not_found`), it runs in this
building type (`409 blueprint_not_runnable_in_building`, also for a building that runs no
blueprint), the building is built (`409 building_under_construction` at level 0), its level is at
least the blueprint's `building_level_min` (`409 building_level_too_low`; a building keeps its
level while it upgrades), it has no running or blocked job (`409 factory_job_active`: stop that job
first), and the batch size (`400 invalid_batch_count`).

A completed job gives way to the new one. The new job starts its first
cycle at once when the station holds its inputs and is within its storage capacity, and is
`blocked` otherwise. A start is never refused for missing inputs.

### Stop Production

`DELETE /v1/station/buildings/:buildingId/production` takes no body. It removes the building's
job (`404 factory_job_not_found` when there is none). The inputs of a running cycle come back in
full and its outputs are not produced; stopping a `completed` job only clears it. The inputs that
come back may let another `blocked` job start in the same request.

## 1.4 Map and Asteroids

Contracts: `apiRoutes.map` (`packages/contracts/src/map.ts`). Every route returns
`401 unauthorized` without a session.

| Method | Path                       | Contract            | Purpose                                                                                                         | Input schemas                       | 200 body                       | Errors                                                                                                                           |
| ------ | -------------------------- | ------------------- | --------------------------------------------------------------------------------------------------------------- | ----------------------------------- | ------------------------------ | -------------------------------------------------------------------------------------------------------------------------------- |
| `GET`  | `/v1/map`                  | `getMap`            | World bounds, stations, hubs, asteroids and the week's Aldrin Cycler for the map view.                          | query `mapQuerySchema`              | `mapSnapshotResponseSchema`    | `400 invalid_payload`                                                                                                            |
| `GET`  | `/v1/map/ships`            | `getMapShips`       | The other players' mining rigs and freighters that are away, and their stations' places.                        | query `mapShipsQuerySchema`         | `mapShipsResponseSchema`       | `400 invalid_payload`                                                                                                            |
| `GET`  | `/v1/stations/:id/profile` | `getStationProfile` | The owner of a station of the map: portrait, leaderboard rank and score, last connection.                       | params `stationProfileParamsSchema` | `stationProfileResponseSchema` | `400 invalid_payload`, `404 station_not_found`                                                                                   |
| `POST` | `/v1/asteroids/:id/scan`   | `scanAsteroid`      | Store or refresh the player's scan snapshot of an asteroid that the map lists, within the station's scan range. | params `asteroidParamsSchema`       | `asteroidScanResponseSchema`   | `400 invalid_payload`, `404 station_not_found \| asteroid_not_found`, `409 scanner_required \| out_of_range`, `429 rate_limited` |

### Map Query

`mapQuerySchema` has one optional parameter, `bbox` (`mapBoundingBoxSchema`): four integer map
coordinates separated by commas, in the order `min_x,min_y,max_x,max_y`, such as
`GET /v1/map?bbox=0,0,2500,2500`. With it, `stations` and `hubs` hold only the entries
whose position lies inside the box, bounds included. Without it, they hold the whole world. The box
does not cut `asteroids`: they drift, and the server does not compute where they are for this read.
`world_bounds` is always the whole world. The route answers `400 invalid_payload` when `bbox` does
not have four values, when a value is not a 32-bit signed integer (the range of the `x` and `y`
columns), when a minimum is above its maximum, or when the parameter is given more than once.
`stations` leaves out the stations of players who have not connected for 30 days
(`inactive_stations.hide_after_days` of `gameconfig/map.json`). The request of a player who comes
back puts their own station on the map again, at the valid position closest to where it was or had drifted to, before
the route does its work. The box filters every station alike: the reader's own station is in
`stations` only when it lies inside the box. Its position is always in `GET /v1/station`.

A station on a course drifts slowly in a straight line. Its `course` has the end (`to_x`, `to_y`), the
speed in map units per hour and `started_at`, when the station was at `x`, `y`; `started_at` is
`null` while it waits there for supplies, and `course` is `null` while it is parked. `GET /v1/station`
gives the same four fields. A client works out the position with `stationPositionAt` of
`@beltwork/domain`. The box and `scan_area` use the position at the time of the read.

Each station has its `help_request`, the crate its player waits for (section 1.19), or `null`. It also carries its `tier`, the number of its visual tier as `GET /v1/station` gives it
(section 1.3), which the map uses to pick the station's image. The read sums each station's built
levels in a subquery of its one query.

`asteroids` holds the asteroids that are not depleted, and a depleted one while a mining
operation that has not completed targets it. A launch that reserves an asteroid's last units
depletes it at once (ADR-0010), so without that rule the asteroid, the rig drawn over it and the
panel with its recall button would vanish for the whole trip. The asteroid leaves the map when its
last operation completes. `POST /v1/asteroids/:id/scan` follows the same rule (`isOnMap` in
`infra/map-asteroids.ts`): it scans every asteroid the map lists, a depleted one with
`remaining_units` 0, and answers `404 asteroid_not_found` for a depleted asteroid that the map no
longer lists.

An asteroid drifts in a straight line at a constant speed, and comes back in on the opposite side when
it leaves the map. The map gives its course and not its position: `x` and `y` are where it was at
`positioned_at`, `occupied_until` is when the rig that mines there now, of any station, leaves, or
`null` without one (ADR-0017), and `drift` is its velocity on each axis in map units per hour. A client computes
where it is at any instant with `driftAt` of `@beltwork/domain`. The server computes it only for the
actions that depend on it: the range check of a scan and the flight time of a mining launch, and
when it places a station or a new asteroid. It never stores the result.

`hubs` holds the trading hubs of `gameconfig/hubs.json` (decision D10), in the order of the file,
each with its `id`, `name`, `operator` (`mars` or `moon`) and position. They are fixed map entities
of the config, so the map reads them without a query. Their stocks, prices, distance and trip time
are not on the map: `GET /v1/hubs` serves them (section 1.9), and the web map reads both.

`scan_area` is where the reader's station can scan (decision D18): the disk of radius
`range_units` around the station, edge included. The radius is the `scan_range_units` stat of the
station's built Scanner and Survey at its level (`scan_rules.scan_range_stat` of
`asteroids.json`). A client tells which asteroids lie in that disk from where they have
drifted to. `scan_area` is `null`, and no asteroid can be scanned, when the reader has no station or no built scanner (one
under construction does not scan). The `bbox` does not cut `scan_area`. The map does not settle
the station, so it reads the scanner level of the station's last settle: an upgrade that has
finished since shows at the next settle (`GET /v1/station`, any station command, the station's
wake event). The scan settles first, so it is never refused for that lag.

`cycler` is the Aldrin Cycler of the contract week that contains the request's clock time
(ADR-0011, section 2): `week_id`, the week's `opens_at` and `closes_at`, and `path`, its stored
`entry` and `exit` points (`cyclerPathSchema`, the `cycler_path` of `GET /v1/contracts`). It has no
position: the cycler is at `entry` at `opens_at`, at `exit` at `closes_at` and moves in a straight
line at constant speed in between, so a client computes where it is at any instant with
`cyclerPosition` of `@beltwork/domain`. The `bbox` does not cut it. Every player sees it, a guest
and a station without a Trade Dock too. From `closes_at` on, the route answers the cycler of the
next week. When the week of the current time has no row yet, the route first creates the week, its
cycler and its contracts, as `GET /v1/contracts` does (section 1.12), so a stopped worker does not
hide them. `cycler` is `null` only when that week has no row and a later week has one, which only a
server whose clock is behind another's can meet.

The route reads the map with one query for the stations, joined to their owners' names, one query
for the asteroids, joined to the reader's own scans, one query for the reader's station and its
scanner buildings, and one short transaction that reads the current week's row, and takes the
hubs from the game config (`getMapSnapshot` in `apps/api/src/services/map.service.ts`). The number
of queries does not grow with the number of stations, players, hubs or asteroids. The route takes
no lock and writes nothing, except the creation of a week that has no row, in a transaction of its
own.

### Map Ships

`GET /v1/map/ships` lists the mining rigs and freighters of the other players that are away, for a map
that is open: the web client reads it every 20 seconds. The reader's own are in `GET /v1/station` and
`GET /v1/trade/trips`. Each of `ships` has its `id`, the `station_id` it left, its `destination` (an `asteroid`,
a `hub`, or the `meeting_point` of a delivery trip with the cycler or of a help crate with another station), `launched_at`, `home_at`, and
`outbound_ms` and `return_ms`, the length of each whole flight. The share of the way it is from its
station at an instant is the least of 1, the time since `launched_at` over `outbound_ms`, and the time
until `home_at` over `return_ms`. That holds for a rig recalled on its way out too, which turns where
the last two meet. `home_at` assumes that nothing recalls the rig, so a later read may change it. The time a
rig spends at its asteroid can be told from these fields, as from watching it.

Each of `stations` has the `id`, `x`, `y` and `course` of another player's station, as in `GET /v1/map`,
so an open map follows a course that its player sets, changes or ends (ADR-0020).

The first read sends no parameter and gets every ship that is away and every other station (`is_full`). Each response has a
`cursor`, which the client sends back as `since`: the next response then holds only the ships and
stations that changed, each replacing the one with its `id`. The client drops a ship once its `home_at` is past, so
the response tells of a rig that came home only when that was before its earlier `home_at`: one that
was recalled or turned back. A cursor older than 5 minutes gets everything again.
A settle writes the row of its station, so `stations` also holds some that stayed where they were.

A change is recognised by the number of the transaction that wrote its row (PostgreSQL's `xmin`), and
the cursor holds the oldest transaction still open at the read. `updated_at` would miss changes: a
wake event settles its station at the time it was due, however late it runs. So a late or failed
request loses nothing, and at worst a change is sent twice. Two cases are left
to the times that the client has: the ships of a station that is deleted fly on until they are home,
and so does a rig that turned back when its station is settled more than 6 hours after it came home. A
transaction that stays open for long makes each response repeat what was written since it began.

Each of `stations` also has the `help_request` of `GET /v1/map`, `null` once the crate is sent or the
request withdrawn. Nothing tells of one that expires: the client drops it at its `expires_at`.

The response never says what a ship carries, nor anything that tells a bot from a player. The ships of
a station that the map hides are left out. The route is four queries (the cursor, the rigs, the freighters and the stations), takes no lock and
writes nothing. It does not record a connection of the player (ADR-0014, Consequences), so a map left
open does not count as an active player. It settles no station: it works from the stored times, since a stored phase is late until its
station is next settled.

### Station Profile

`GET /v1/stations/:id/profile` tells any player who owns a station of the map, for the panel of the
selected station. It answers `404 station_not_found` for a station that the map hides. The response
holds `station_id`, `display_name`, `portrait`, `standing` (the `rank` and `score` of
the owner on the leaderboard, section 1.11, or `null` while they are not on it),
`last_seen_at` (the last recorded connection, `null` before the first) and `is_online`. A connection is
recorded at most once every `LAST_SEEN_THROTTLE_SECONDS` (default 300), so a player counts as online
until two of those periods have passed since the last one. An open live stream does not count
(section 1.15). The route is one query, takes no lock and writes nothing.

### Asteroid Scan

`POST /v1/asteroids/:id/scan` is the use case `scanAsteroid` (`application/scan-asteroid.ts`). It
settles the player's station at the clock time, as a command does, so a scanner whose
construction or upgrade has finished scans at its new level. Then it checks, in this order, that
the map lists the asteroid (`404 asteroid_not_found`), that the station has a built scanner
(`409 scanner_required`), and that the asteroid lies within the scan range
(`409 out_of_range`), and stores the player's scan with the units that no mining operation holds,
dated at the settle instant. A player without a station gets `404 station_not_found`. A refusal
stores nothing and rolls the settle back. A scan stays valid once stored: a later launch needs
the scan, not the range.

### Map Snapshot Response Shape

`mapSnapshotResponseSchema`. A hub is `mapHubSchema`, and the cycler `mapCyclerSchema`. An asteroid is either `unscannedMapAsteroidSchema` (its
course only) or `scannedMapAsteroidSchema`, told apart by `is_scanned`. A scanned asteroid adds `template_id`,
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
  "stations": [
    {
      "id": "station-uuid",
      "name": "Commander",
      "x": 1234,
      "y": 5678,
      "course": null,
      "help_request": null
    }
  ],
  "hubs": [
    { "id": "ares_depot", "name": "Ares Freight Depot", "operator": "mars", "x": 8400, "y": 1800 }
  ],
  "asteroids": [
    {
      "id": "ast-uuid",
      "x": 2222,
      "y": 3333,
      "positioned_at": "2026-01-01T00:00:00.000Z",
      "occupied_until": null,
      "drift": { "x": 24.5, "y": -31.2 },
      "is_scanned": false
    },
    {
      "id": "ast-uuid-2",
      "x": 1500,
      "y": 5500,
      "positioned_at": "2026-01-01T00:00:00.000Z",
      "occupied_until": null,
      "drift": { "x": -18.1, "y": 12.4 },
      "is_scanned": true,
      "name": "Metal-Rich Fragment",
      "yield_multiplier": 1.15,
      "composition": { "metals": 0.7, "conductors": 0.15, "carbon_materials": 0.1, "water": 0.05 },
      "template_id": "metal_rich",
      "scanned_remaining_units": 999,
      "scanned_at": "2026-01-01T00:00:00.000Z"
    }
  ],
  "scan_area": { "x": 1234, "y": 5678, "range_units": 1200 },
  "cycler": {
    "week_id": "week-uuid",
    "opens_at": "2027-01-04T00:00:00.000Z",
    "closes_at": "2027-01-11T00:00:00.000Z",
    "path": { "entry": { "x": 0, "y": 3000 }, "exit": { "x": 10000, "y": 6000 } }
  }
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

Contracts: `apiRoutes.mining` (`packages/contracts/src/mining.ts`). Every route returns
`401 unauthorized` without a session, and answers with `stationSnapshotResponseSchema`. All are
idempotent: they take an optional `Idempotency-Key` header and also return
`422 idempotency_key_reused` (section 1.10).

| Method   | Path                                 | Contract            | Purpose                                    | Input schemas                                                                   | Errors                                                                                                                                                                                                                                                                 |
| -------- | ------------------------------------ | ------------------- | ------------------------------------------ | ------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `POST`   | `/v1/mining/operations`              | `startOperation`    | Send a mining rig to an asteroid.          | body `startMiningOperationRequestSchema`                                        | `400 invalid_payload`, `404 station_not_found \| asteroid_not_found`, `409 no_available_mining_rig \| vip_required \| scan_required \| asteroid_exhausted \| asteroid_has_rig \| storage_full \| insufficient_power`, `422 idempotency_key_reused`, `429 rate_limited` |
| `DELETE` | `/v1/mining/queue/:tripId`           | `cancelWaitingTrip` | Take a waiting trip out of the queue.      | params `tripId`                                                                 | `400 invalid_payload`, `404 station_not_found \| queue_item_not_found`, `422 idempotency_key_reused`, `429 rate_limited`                                                                                                                                               |
| `PATCH`  | `/v1/mining/operations/:operationId` | `recallOperation`   | Recall a rig that is flying out or mining. | params `miningOperationParamsSchema`, body `recallMiningOperationRequestSchema` | `400 invalid_payload`, `404 station_not_found \| asteroid_not_found \| operation_not_found`, `409 operation_not_recallable`, `422 idempotency_key_reused`, `429 rate_limited`                                                                                          |

`POST /v1/mining/operations` takes `{ "asteroid_id": "<uuid>" }`. A launch checks, in this order,
that the station has a free rig (`409 no_available_mining_rig`), that the asteroid exists
(`404 asteroid_not_found`), that the player has scanned it (`409 scan_required`, decision D18;
any stored scan counts, however old, and another player's does not), that it has a unit left to
reserve (`409 asteroid_exhausted`), that no other rig of the station flies there or mines there
(`409 asteroid_has_rig`), and
that the settled station is not over its storage capacity (`409 storage_full`, ADR-0007,
section 8): its inventory takes more room than its storage building holds, and a station without
storage has no room at all. Last, while `station_constraints.launch_power_check` is true in
`buildings.json`, it checks that the settled station generates at least the power that its
buildings other than the factories would draw with the new rig away (`409 insufficient_power`,
ADR-0007, section 10). The docks draw more for each rig away, the new one included (roadmap item
`P5-07`). A reactor generates power while it has water and a lower baseline once it is dry, and
config keeps that baseline above the draw of those buildings with one rig away, so the check
refuses the first rig only to a station without a built reactor. It can refuse a dry station a
further rig: with the current config, a second rig of docks at level 10. The asteroid checks come before the capacity, so an asteroid that can give no haul is
reported as such whatever the station holds. A rig that is already out is never stopped by the
capacity or by power, and its cargo arrives in full. The launch reserves its haul on the
asteroid, `min(rig cargo, units left)`, and the asteroid's units drop at once
([ADR-0010](adr/0010-mining-reservation.md)). It also fixes the operation's mining rate: the
docks' rate of the station snapshot times the asteroid template's `yield_multiplier`, which sets
how long the rig mines, not how much. One rig mines an asteroid at a
time, for all players ([ADR-0017](adr/0017-one-rig-per-asteroid.md)): a rig that arrives while another
one mines gives its reservation back and flies home empty, with the return reason
`destination_occupied`. `PATCH /v1/mining/operations/:operationId` takes
`{ "action": "recall" }`; the recall gives the units its rig has not mined back to the asteroid.

While every rig is out, the launch of a VIP waits for one, up to `vip.waiting_trips_per_rig` of
`gameconfig/shop.json` for each rig of the docks; beyond that it answers
`409 no_available_mining_rig`. Without VIP the answer is the same, or `409 vip_required` with
`"queue": true` in the body. The asteroid must exist, be scanned and have units left when the trip is
queued, but nothing is reserved. A rig of the station may still be on the asteroid, but only one trip
may wait for each asteroid (`409 asteroid_has_rig`); it starts when that rig has left. When a rig is home and has unloaded, the oldest trip starts at that
instant, with every check of a launch and the reservation. A trip that a check refuses is dropped,
with a `station.mining.trip.dropped.v1` journal entry that says why, and the next one is tried.
`DELETE /v1/mining/queue/:tripId` cancels a waiting trip; one that has started or was dropped
answers `404 queue_item_not_found`.

On recall,
`404 asteroid_not_found` is a defensive check that cannot be sent today: an asteroid that a
mining operation references cannot be deleted (`mining_operations.asteroid_id` has no
`ON DELETE`). A recall of an operation that is `returning` answers
`409 operation_not_recallable`; one that has completed, or belongs to another station, answers
`404 operation_not_found`. The settle that runs first ends every phase that is due, so a rig
whose return is already over when the recall arrives counts as completed, and a rig whose
arrival is overdue is recalled while mining, with the units it mined since. Both routes settle the station first, in the transaction of the
command, as the station routes do (section 1.3), and a refused command rolls the settle back.
`docs/architecture.md` section 4.11 describes what a launch and a recall do, and how the
simulation ends each phase at its own time.

## 1.6 Journal

Contracts: `apiRoutes.journal` (`packages/contracts/src/journal.ts`).

| Method | Path                            | Contract          | Purpose                                                                      | Input schemas                       | 200 body                        | Errors                                                        |
| ------ | ------------------------------- | ----------------- | ---------------------------------------------------------------------------- | ----------------------------------- | ------------------------------- | ------------------------------------------------------------- |
| `GET`  | `/v1/journal/events`            | `listEvents`      | Page through the player's journal, newest first.                             | query `journalEventsQuerySchema`    | `journalEventsResponseSchema`   | `400 invalid_payload`, `401 unauthorized`                     |
| `GET`  | `/v1/journal/away-summary`      | `awaySummary`     | Settle the station and read the "While you were away" summary, if one waits. | none                                | `awaySummaryResponseSchema`     | `401 unauthorized`                                            |
| `POST` | `/v1/journal/away-summary/seen` | `awaySummarySeen` | Mark the waiting summary as seen, when the player closes it.                 | body `awaySummarySeenRequestSchema` | `awaySummarySeenResponseSchema` | `400 invalid_payload`, `401 unauthorized`, `429 rate_limited` |

Query parameters, all optional and each given at most once:

- `date_range`: `all` (default), `24h`, `7d` or `30d`.
- `importance`: comma-separated list of `info`, `important`, `warning`.
- `event_type`: comma-separated list of the types of the journal event type registry
  (`JOURNAL_EVENT_TYPE_REGISTRY` in `packages/contracts/src/journal.ts`):
  `station.building.construction.completed.v1`, `station.building.upgrade.finalize.v1`,
  `station.mining.rig.arrived.v1`, `station.mining.rig.returned.v1`,
  `station.mining.trip.dropped.v1`, `station.trade.trip.committed.v1`, `station.trade.trip.arrived.v1`,
  `station.trade.trip.returned.v1`, `station.contract.delivery.committed.v1`,
  `station.contract.reward.received.v1`, `station.contract.delivery.returned.v1`,
  `station.inventory.discarded.v1`,
  `station.factory.first_cycle.finished.v1`, `station.factory.batch.finished.v1`,
  `station.factory.blocked.v1`,
  `station.constraint.slowdown.v1`, `station.constraint.over_capacity.v1`,
  `station.constraint.supply.v1`, `shop.purchase.received.v1`, `shop.gift.received.v1`, `station.vip.started.v1`,
  `station.vip.ended.v1` and `station.relocated.v1`. Any other value answers
  `400 invalid_payload`.
- `cursor`: the `next_cursor` of a previous page. A cursor that cannot be decoded answers
  `400 invalid_payload` with the detail `{ "code": "custom", "path": ["cursor"], "message": "Invalid journal cursor" }`.

The response holds up to 20 `events` (`id`, `event_type`, `importance`, `description`,
`occurred_at`) and `next_cursor`, which is `null` on the last page. Entries are deleted after
`JOURNAL_RETENTION_DAYS` (default 90), except the first one that completes each objective.

`GET /v1/journal/events` reads the stored entries and settles nothing. An entry of a change that is due
but not yet settled appears once the station is settled: by its wake event, or by the next read
of `GET /v1/station` or command, with the change's own `occurred_at`. A completed construction has
the event type `station.building.construction.completed.v1`. A completed upgrade keeps the event
type `station.building.upgrade.finalize.v1`.

Factory jobs write an entry when they change, not at each cycle, so a long absence of a job
that has its inputs gives a few entries however many cycles ran (ADR-0006). A job, continuous or batch, that ends its first cycle writes
`station.factory.first_cycle.finished.v1` (`info`, such as `Refinery finished its first cycle of
Metal Plating.`), except a batch of one cycle. A batch that runs the last cycle of its target writes
`station.factory.batch.finished.v1` (`important`, such as `Refinery finished its batch of Metal
Plating: 3 cycles.`), dated at the end of that cycle. A job that becomes blocked, or whose blocked
reason changes, writes `station.factory.blocked.v1` (`warning`, such as `Refinery stopped Metal
Plating: missing inputs.` or `... storage is full.`), dated at the instant of the start pass that
blocked it, which may be the instant of the command that placed the job. A job that stays blocked
writes no second entry, and one that resumes and blocks again within 30 minutes of its last wait
writes none either (roadmap item `P4-07`). Once a job that blocked more than once has not blocked
for 30 minutes, it writes one `info` entry of the same type, dated at the end of those 30
minutes, which counts the waits, such as `Assembler stopped Emergency Coolant Pack 216 times for
missing inputs; the last wait ended 30 minutes ago.` So a factory that waits for a slower one at
almost every cycle writes two entries, not one per cycle.

The station constraints write the same kind of pair (roadmap item `P4-07`, ADR-0007, section 9):
a `warning` when a condition begins and an `info` entry of the same type once it has stayed
cleared for 30 minutes, which says how many times it came back in between. A condition that comes
back within the 30 minutes writes no new warning.

| Event type                            | Warning when                                                                               | Example of the warning                                                              |
| ------------------------------------- | ------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------- |
| `station.constraint.slowdown.v1`      | The station efficiency factor drops below full speed while a factory job is not completed. | `Factories slowed to 51.7% speed: too hot.`                                         |
| `station.constraint.over_capacity.v1` | The inventory needs more room than the storage capacity.                                   | `Storage is over capacity: factories and mining launches wait until there is room.` |
| `station.constraint.supply.v1`        | A resource that a built building burns runs out, one entry per resource.                   | `The station ran out of Water.`                                                     |

The `info` entries read, for example, `Factories are no longer slowed down. It slowed down 3 times
since the first warning.`

A station that was hidden for inactivity and could not keep its place when its player came back
writes one `station.relocated.v1` entry (`warning`), such as `The station moved 120 units during your
long absence: its old place was no longer available.`

A help crate writes `station.help.sent.v1` (`info`) for its sender and `station.help.answered.v1` (`important`) for its
receiver when it leaves, `station.help.received.v1` (`important`) when it arrives, and
`station.help.returned.v1` (`important`) when the freighter is home.

The store writes `important` entries: `shop.purchase.received.v1` when the contents of a deal reach the
station, `station.vip.started.v1` when VIP starts and `station.vip.ended.v1` when it ends. A renewal
writes none. A daily gift writes an `info` entry `shop.gift.received.v1`, such as `Daily gift received:
Water x14.`

### "While you were away" Summary

Roadmap item `P8-02`. A summary waits for the player after an absence: the authentication step
(section 1, step 2) treats a request that comes more than `AWAY_SUMMARY_MIN_ABSENCE_SECONDS` (1800
by default) after the player's stored last connection as a return, and records that last connection
as `players.away_since`. While a summary waits, a further return keeps the earlier start, so one
summary covers both absences. A first connection is no return. The
requests that a tab left open sends on its own are no connections (section 1, step 2), so they do
not end the absence. The web shell reads the summary when it mounts and when the player comes back
to the page.

`GET /v1/journal/away-summary` answers `{ "summary": null }` when no summary waits. Otherwise it
settles the player's station up to the clock's time, as `GET /v1/station` does, so the entries of
changes that came due during the absence are written, and answers `{ "summary": { ... } }` with:

- `since`: the last connection before the absence; `until`: the clock's time of the read. The
  journal entries counted are those dated after `since` and at or before `until`, so an absence longer
  than `JOURNAL_RETENTION_DAYS` counts only the entries that are left.
- `entry_count`: the number of those entries, of every type.
- `resources_mined`: `{ resource_key, amount }` per resource, the cargo of the mining rigs that came
  home (`station.mining.rig.returned.v1`).
- `buildings_completed`: `{ building_type, level }` per building type, the highest level a
  construction (level 1) or an upgrade reached.
- `factory_batches`: `{ blueprint_id, batches, cycles }` per blueprint, the batches that finished
  and their cycles in all. Production outside a batch writes no entry, so it is not counted.
- `hub_trips`: `arrivals`, the freighters that reached a hub; `proceeds_credits`, the sale proceeds
  those arrivals moved to the wallet; `goods_received`, the goods bought that came home.
- `deliveries`: `meetings`, the freighters that met the Aldrin Cycler; `reward_credits`, the
  contract rewards those meetings moved to the wallet; `goods_delivered`, the goods of those trips,
  from the entries of their commits, whenever the commit was.
- `help_received`: `{ resource_key, amount }` per resource, the goods of the help crates that arrived
  (`station.help.received.v1`).
- `warnings`: `count`, the `warning` entries, and `latest`, the newest five
  (`AWAY_SUMMARY_WARNING_LIMIT`), newest first, in the shape of a journal event.
- `contracts`: each contract the player delivered to whose week closed after `since` and at or
  before `until`, read from the contract rows, since a contract's close writes no journal entry:
  `contract_id`, `hub_id`, `resource_id`, `closed_at`, `demand_units`, `committed_units`, `filled`,
  `reward_per_unit_credits`, `own_units`, `own_reward_credits` (`own_units` times the reward per
  unit), `reputation_bonus`, `rank` and `total_contributors`.

Every list is sorted by its key (contracts by close, then hub and resource), and an empty list
means nothing of that kind. Reading changes nothing: the summary waits until it is marked seen.

`POST /v1/journal/away-summary/seen` with `{ "since": "<the summary's since>" }` clears the waiting
summary and answers `{ "cleared": true }`. When no summary waits, or the waiting one has another
`since` (the player left and came back again after the summary was read), it changes nothing and
answers `{ "cleared": false }`. Sending it twice is harmless, so the route reads no
`Idempotency-Key`. A `since` that is not an ISO date-time answers `400 invalid_payload`.

### Presence

Contract: `apiRoutes.presence` (`packages/contracts/src/presence.ts`).

| Method | Path           | Contract | Purpose                             | Input schemas | 200 body | Errors                                 |
| ------ | -------------- | -------- | ----------------------------------- | ------------- | -------- | -------------------------------------- |
| `POST` | `/v1/presence` | `record` | Tell that the player uses the page. | none          | `{}`     | `401 unauthorized`, `429 rate_limited` |

The web client sends it once a minute while somebody uses the page. Like every command it records the
player's connection, and with it their play session (ADR-0021). It does nothing else.

## 1.7 Catalog

Contracts: `apiRoutes.catalog` (`packages/contracts/src/catalog.ts`).

| Method | Path          | Contract     | Purpose                                                                                                       | 200 body                | Other responses                                  |
| ------ | ------------- | ------------ | ------------------------------------------------------------------------------------------------------------- | ----------------------- | ------------------------------------------------ |
| `GET`  | `/v1/catalog` | `getCatalog` | Resources, building types and blueprints of the game data, the largest batch and the default price tolerance. | `catalogResponseSchema` | `304` with no body (`notModifiedResponseSchema`) |

The route needs no session: the catalog is the same for every player. It is built from the game
config that the API validated at boot, and it does not change while the process runs. It is not
rate-limited: the body is built once at boot, so a request reads nothing from the database.

The body has three lists, each in the order of its config file, and two numbers:

- `resources` (`catalogResourceSchema`): `id`, `name`, `icon` and `tags` (`raw`, `component`,
  `advanced_component`).
- `buildings` (`catalogBuildingSchema`): `id`, `name`, `icon`, `description`, `max_level` and
  `enabled` (`false` for a type players may not build).
- `blueprints` (`catalogBlueprintSchema`): `id`, `name`, `icon`, `description`, `building_id`
  (the building type that runs it), `min_building_level`, `inputs` and `outputs` (lines of
  `resource_id` and a whole `amount` per cycle) and `base_duration_sec` (one cycle before the
  building's speed is applied, ADR-0006).
- `max_batch_cycles`: `global_rules.max_batch_cycles` of `gameconfig/blueprints.json`, the largest
  `batch_count` that `PUT /v1/station/buildings/:buildingId/production` accepts (section 1.3a), so
  a client bounds its batch input without repeating the config value.
- `default_price_tolerance_permille`: `default_price_tolerance_permille` of `gameconfig/hubs.json`,
  the price tolerance in thousandths that a client applies by default to the estimate of a trade
  line to set its `limit_total_credits` (section 1.9, ADR-0009, section 3). The API applies no
  tolerance of its own.

`icon` is the asset id of the generated image, such as `res_metals`; the web client serves it from
`/assets/icons/<family folder>/<icon>.png`. The response is a projection of the config: costs,
power, heat, level scaling and image prompts are not part of it, nor is the blueprint `mode`,
which ADR-0006 removes (the player chooses the mode when starting a job).

Caching: every answer carries `ETag`, a strong entity tag (the SHA-256 of the body, in base64url,
between double quotes), and `Cache-Control: no-cache`, so a cache keeps the body but revalidates
it before each use. A request whose `If-None-Match` header holds the current tag, alone, in a list
or in its weak form `W/"..."`, or holds `*`, gets `304 Not Modified` with no body and the same
`ETag` and `Cache-Control`. A `HEAD` request is answered the same way. Any other `If-None-Match` gets the `200`. A deploy that changes the
catalog changes the tag.

## 1.8 Wallet

Contracts: `apiRoutes.wallet` (`packages/contracts/src/wallet.ts`).

| Method | Path                 | Contract      | Purpose                                                 | Input schemas                    | 200 body                      | Errors                                                            |
| ------ | -------------------- | ------------- | ------------------------------------------------------- | -------------------------------- | ----------------------------- | ----------------------------------------------------------------- |
| `GET`  | `/v1/wallet`         | `getWallet`   | The player's balance and credits in transit.            | none                             | `walletResponseSchema`        | `401 unauthorized`, `404 wallet_not_found`                        |
| `GET`  | `/v1/wallet/entries` | `listEntries` | Page through the player's ledger entries, newest first. | query `walletEntriesQuerySchema` | `walletEntriesResponseSchema` | `400 invalid_payload`, `401 unauthorized`, `404 wallet_not_found` |

Credits are whole numbers ([ADR-0008](adr/0008-currency-and-ledger.md)). `GET /v1/wallet` answers
`balance_credits`, what the player can spend (their `wallet` account), and `in_transit_credits`,
what a commit has credited and the arrival of its trip has not released yet (their `transit`
account). Both are at least zero. A new player starts with the `starting_credits` of
`gameconfig/new-station.json` (0 today) in the wallet and nothing in transit. The route settles the station
first, as `GET /v1/station` does (section 1.3), and reads the balances in the same transaction.
The settle moves the credits a trade trip left in transit to the wallet at the trip's arrival,
with a `transit_release` entry dated then, so the first read after the arrival shows them in the
wallet, whether or not the wake event ran first.

`GET /v1/wallet/entries` takes one optional query parameter, `cursor`: the `next_cursor` of a
previous page, given at most once. A cursor that cannot be decoded answers `400 invalid_payload`
with the detail `{ "code": "custom", "path": ["cursor"], "message": "Invalid wallet entries cursor" }`.
The response holds up to 50 `entries` of the player's wallet and transit accounts, newest first
(by `effective_at`, then by `id`), and `next_cursor`, which is `null` on the last page. Each entry
(`walletEntrySchema`) has:

- `id`: the entry's id, a whole number that grows with insertion;
- `transaction_id`: the ledger transaction it belongs to, shared by every entry written for one
  cause (a starting grant, a trip commit);
- `account`: `wallet` or `transit`;
- `kind`: the entry kind, one of `starting_grant`, `shop_grant`, `daily_gift`, `hub_sale`, `contract_reward`, `hub_purchase`,
  `commission`, `transit_release`;
- `tag`: `faucet`, `sink` or `transfer`, the tag of the kind (ADR-0008, section 4);
- `amount_credits`: the signed change of the account, positive when credits reached it, never zero;
- `effective_at`: the effective time of the command or settle that wrote it.

A new player gets a `starting_grant` when the config sets starting credits, the buyer of a pack a `shop_grant`, and a daily gift of credits is a `daily_gift`. A trade trip commit (section 1.9) writes `hub_sale`,
`commission` and `hub_purchase` entries, and the arrival of its trip a `transit_release`. The
contract items of roadmap Phase 6 write `contract_reward`. The other side of each movement (the treasury, a hub or a contract account)
is not shown.

Both routes answer `404 wallet_not_found` for a player who has no wallet: a player created before
migration `0011_wallet_ledger` (roadmap section 3.8). Every player created since has one.

## 1.9 Hubs and Trade

Contracts: `apiRoutes.hub` (`packages/contracts/src/hub.ts`) and `apiRoutes.trade`
(`packages/contracts/src/trade.ts`).

| Method | Path                                            | Contract          | Purpose                                                                    | Input schemas                                                            | 200 body                        | Errors                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| ------ | ----------------------------------------------- | ----------------- | -------------------------------------------------------------------------- | ------------------------------------------------------------------------ | ------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET`  | `/v1/hubs`                                      | `listHubs`        | The trading hubs, their positions, stocks and price estimates.             | none                                                                     | `hubsResponseSchema`            | `401 unauthorized`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| `POST` | `/v1/hubs/:hubId/quotes`                        | `createQuote`     | Price a trip at one hub, binding nobody.                                   | params `hubQuoteParamsSchema`, body `tradeQuoteRequestSchema`            | `tradeQuoteResponseSchema`      | `400 invalid_payload`, `401 unauthorized`, `404 station_not_found \| hub_not_found`, `409 trade_dock_required \| commodity_not_traded \| hub_stock_limit \| zero_proceeds`, `429 rate_limited`                                                                                                                                                                                                                                                                                                                        |
| `GET`  | `/v1/hubs/:hubId/commodities/:resource/history` | `getPriceHistory` | The spot price of one hub commodity over a time range.                     | params `hubPriceHistoryParamsSchema`, query `hubPriceHistoryQuerySchema` | `hubPriceHistoryResponseSchema` | `400 invalid_payload`, `401 unauthorized`, `404 hub_not_found`, `409 commodity_not_traded`                                                                                                                                                                                                                                                                                                                                                                                                                            |
| `POST` | `/v1/trade/trips`                               | `commitTrip`      | Commit a trip to a hub or a delivery trip to the cycler, send a freighter. | body `tradeTripRequestSchema`, `Idempotency-Key` header                  | `tradeTripCommitResponseSchema` | `400 invalid_payload`, `401 unauthorized`, `404 station_not_found \| hub_not_found \| wallet_not_found \| contract_not_found`, `409 trip_mixed_destination \| trade_dock_required \| no_free_freighter \| cargo_capacity_exceeded \| insufficient_inventory \| storage_full \| commodity_not_traded \| hub_stock_limit \| zero_proceeds \| price_moved \| insufficient_funds \| contract_locked \| contract_closed \| contract_demand_limit \| cycler_out_of_reach`, `422 idempotency_key_reused`, `429 rate_limited` |
| `GET`  | `/v1/trade/trips`                               | `listTrips`       | The player's active trips and the most recent completed ones.              | none                                                                     | `tradeTripsResponseSchema`      | `401 unauthorized`, `404 station_not_found`                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |

`GET /v1/hubs` lists every hub of `gameconfig/hubs.json`, in the order of the file
([ADR-0009](adr/0009-hub-markets.md)), and the player's Trade Dock. It takes no lock and writes
nothing: it reads the player's station position, the stored level of its Trade Dock and the stored
hub commodities, so it never waits for a trade, and it does not settle the station (a Trade Dock
whose construction or upgrade finished after the station's last settle counts from that settle on,
as in a quote). Each hub (`hubSchema`) has:

- `id`, `name`, `operator` (`mars` or `moon`), `x` and `y`, from the config;
- `distance_units`: the straight-line distance from the player's station, in map units, or `null`
  when the player has no station;
- `leg_duration_ms`: how long one leg of a trip from the player's station to the hub lasts at the
  speed of the Trade Dock's freighter, VIP included (the return leg lasts as long), the `leg_duration_ms` a quote
  for the hub answers, or `null` when the player has no station;
- `commodities`: the commodities the hub trades, in the order of the config. A commodity is listed
  once the world bootstrap has stored it; one that the config no longer lists is not shown.

Each commodity (`hubCommoditySchema`) is an estimate that binds nobody (ADR-0009, section 3). It is
the stored stock priced with the parameters last applied by the world bootstrap, so its prices stay
exact for as long as nobody trades that commodity at that hub, however much time passes:

- `resource_id` and `hub_buys`: false for a good the hub sells and never buys;
- `stock_units`, `target_stock_units` and `max_stock_units`: the stock, which may lie above
  `max_stock_units` after a change of parameters, against its target and its maximum;
- `base_price_credits`, `elasticity` and `spread`: the other pricing parameters last applied. With
  the two stocks and `hub_buys`, they let a client price exact lines with the hub pricing of
  `@beltwork/domain` (`quoteTrip`), as a quote does, without a request per keystroke. Such a price
  is an estimate like the others;
- `spot_price_credits`, `bid_price_credits` and `ask_price_credits`: the spot price at the stock,
  and what the hub pays and charges per unit for a very small trade, in credits per unit, not
  rounded. `bid_price_credits` is `null` when the hub does not buy the commodity;
- `price_range`: `lowest_bid_credits`, the bid at `max_stock_units` (the least the hub ever pays
  for a unit, `null` when it does not buy the commodity), and `highest_ask_credits`, the ask at a
  stock of zero (the most it ever charges);
- `max_sale_units`: the most a player can still sell to the hub, `max_stock_units - stock_units`,
  zero when the stock is at or above its maximum and always zero when `hub_buys` is false;
- `max_purchase_units`: the most a player can still buy, the whole stock.

It also has the market statistics of the 24 hours before the request
(`HUB_MARKET_STATS_WINDOW_MS`), read from the hub's history (`hub_trades`) in the same transaction.
These are the only fields that change while nobody trades, as trades leave the window:

- `spot_price_24h_ago_credits`: the spot price in force 24 hours ago, the one stored with the last
  row of the history at or before that instant, or the base price the commodity was seeded at when
  it has no such row (a commodity is seeded at its target stock, where the spot price is the base
  price);
- `spot_price_change_24h_credits`: `spot_price_credits` minus `spot_price_24h_ago_credits`,
  negative when the price fell;
- `traded_units_24h`: the units sold to and bought from the hub after that instant, up to the
  request, both sides together. A trade at exactly the start of the window sets the opening price
  and is not counted.

The body also has `trade_dock` (`hubTradeDockSchema`): what the player's Trade Dock gives at its
stored level, or `null` when the player has no station or no built Trade Dock, which a trip needs
(`409 trade_dock_required`):

- `level`: the stored level;
- `commission_rate`: the commission rate of a sale at that level, the floor `min_commission_rate`
  applied, the `commission_rate` a quote answers;
- `cargo_units`: the units one leg of a trip carries at most;
- `max_active_freighters`: how many trips can be away at once.

The quotes and trades below use the same prices, from `@beltwork/domain`.

### Price History

`GET /v1/hubs/:hubId/commodities/:resource/history` returns the spot price of the commodity
`resource` at the hub `hubId` over a time range that ends at the time of the request (roadmap item
`P6-08`). It needs a session, takes no lock and writes nothing, and it does not depend on the
player. The query parameter `range` (`hubPriceHistoryQuerySchema`) is one of the keys of
`HUB_PRICE_HISTORY_RANGES`; without it the range is `24h`:

| `range` | Length   | Bucket width |
| ------- | -------- | ------------ |
| `24h`   | 24 hours | 1 hour       |
| `7d`    | 7 days   | 6 hours      |
| `30d`   | 30 days  | 1 day        |

A spot price changes only at a trade or at a change of parameters, never with time, so it is a
step function. The answer (`hubPriceHistoryResponseSchema`) has `hub_id`, `resource_id`, `range`,
`from` and `to` (the range, `to` being the time of the request), `bucket_ms`, and `points`, each
with `at`, `spot_price_credits` and `source`:

- one point per row of the hub's history after `from` and up to `to`, with the spot price stored
  with the row, never computed again: `source` `sale` or `purchase` for a trade, and two points
  with `source` `retune` for a change of parameters, the price before it and then the price after
  it;
- one point per bucket boundary, with `source` `boundary`, carrying the price of the last row at
  or before it forward (or, with no such row, the base price the commodity was seeded at). The
  boundaries are `from`, every multiple of the bucket width since the Unix epoch between `from`
  and `to` (the full UTC hours for `24h`, UTC midnight for `30d`), and `to`. A range without a
  trade is therefore a flat line at the last price.

The points are in time order. At one instant the rows of the history come first, in commit order,
and the boundary after them, so a boundary shows the price after every row of its instant. The
first point is the boundary at `from` and the last the boundary at `to`, whose price equals the
`spot_price_credits` of `GET /v1/hubs`. A retune does not change the points before it: their
prices are stored, and a later request only adds points.

Refusals: `400 invalid_payload` for an unknown `range` or one given twice, `404 hub_not_found` for
a hub that `gameconfig/hubs.json` does not list, and `409 commodity_not_traded` for a commodity the
hub does not trade now (one the config does not list for the hub, or one the world bootstrap has
not stored), as for a quote.

### Trade Quote

`POST /v1/hubs/:hubId/quotes` prices a trip of one freighter to the hub `hubId`
([ADR-0009](adr/0009-hub-markets.md), sections 3 and 8). It takes no lock, writes nothing and
does not settle the station. The body is `{ "lines": [...] }`, at least one line, each with
`resource_id`, `side` (`sale` or `purchase`) and `quantity` (a whole number of at least 1). A
trip trades a commodity at most once: a second line for the same `resource_id` answers
`400 invalid_payload` with the path `["lines", index, "resource_id"]`.

The answer (`tradeQuoteResponseSchema`) has `hub_id`, `commission_rate` (the rate of a sale at
the station's Trade Dock level, never below `min_commission_rate`), `leg_duration_ms` (the
flight time of one leg; a trip takes two), the totals `gross_proceeds_credits`,
`commission_credits`, `net_proceeds_credits` and `purchase_cost_credits`, and one entry per line:

- `resource_id`, `side`, `quantity`;
- `total_credits`: the proceeds of a sale, rounded down, or the cost of a purchase, rounded up,
  before commission, and `average_unit_price_credits`, that total over the quantity, not rounded;
- `commission_credits`: the commission of a sale, rounded up; zero for a purchase;
- `max_quantity`: the largest quantity of this side the hub can take now, `max_stock` minus the
  stock for a sale and the stock for a purchase;
- `stock_after_units` and `spot_price_after_credits`: the hub's stock and spot price after the line.

The lines are priced one after another on the stored stocks, so the same request gives the same
answer until someone trades at that hub, however much time passes. A commit with the same lines
right after the quote gets the same totals.

Refusals: `404 hub_not_found` for a hub that `gameconfig/hubs.json` does not list,
`404 station_not_found`, `409 trade_dock_required` for a station without a built Trade Dock,
`409 commodity_not_traded` for a commodity the hub does not list or, on a sale, one whose
`hub_buys` is false, then the refusals of the hub that the commit gives, in its order and with the
same details (below): `409 hub_stock_limit` and `409 zero_proceeds`. `max_quantity` of a priced
line is the stock limit, the only cap on a line ([ADR-0013](adr/0013-market-abuse-guards.md)).

### Trade Trip Commit

`POST /v1/trade/trips` commits a trip and sends a freighter. It is an idempotent command
(section 1.10). A trip goes to one hub or to the week's Aldrin Cycler, never to both. This section
is the trip to a hub; the delivery trip to the cycler, with the body
`{ "destination": "cycler", "lines": [...] }`, is in section 1.12. A trip to a hub with a delivery
line, or to the cycler with a sale or a purchase line, answers `409 trip_mixed_destination` before
anything is read.

The body of a trip to a hub is `{ "hub_id": "...", "lines": [...] }`, with the optional
`"destination": "hub"`, and the lines of a quote, each
with a required `limit_total_credits`: the least proceeds the player accepts for a sale, or the
most they pay for a purchase, before commission. A client usually sends the `total_credits` of a
quote, or a margin around it.

In one transaction, the route locks and settles the station, checks it, locks the hub, prices
every line again on the stock it finds under the lock, at the commission rate of the dock's level,
and refuses the trip when a line is worse than its limit. Otherwise the price is final (D19):

- the goods sold leave the inventory at once;
- the hub pays the gross proceeds into the player's `transit` account (`hub_sale`) and takes the
  commission back (`commission`); a purchase is paid first from those net proceeds and then from
  the wallet (`hub_purchase`); the ledger entries are dated at the commit (`GET /v1/wallet/entries`);
- the hub's stock moves now, so the next quote or commit at that hub, by anyone, is priced on it;
- the freighter reaches the hub at `arrive_at`, when the credits left in transit move to the
  wallet, and is home at `return_at` with the goods bought, which then reach the inventory. Both
  happen at their times whether or not the player is online (the settle and its wake event,
  section 1.3);
- the journal gets a `station.trade.trip.committed.v1` entry (`Trade launch`).

The answer (`tradeTripCommitResponseSchema`) is `{ "trip": ..., "wallet": ... }`: the trip as
committed and the balances after the commit, as `GET /v1/wallet` gives them. The trip is one of
`freighterTripSchema`, told apart by `destination`. A trip to a hub (`tradeTripSchema`) has `id`,
`destination` (`hub`), `hub_id`, `phase` (`outbound`, `returning` or `completed`),
`launched_at`, `arrive_at`, `return_at`, `transit_credits` (what the arrival releases) and its
lines, each with `resource_id`, `side`, `quantity`, `total_credits` and `commission_credits`.

Refusals, the first that applies, in this order; none changes any row:

1. `409 trip_mixed_destination` (a delivery line), then `404 hub_not_found` (no such hub in the
   config), `404 station_not_found`, and
   `404 wallet_not_found` for a player created before the ledger (section 1.8).
2. The station, before the hub is locked: `409 trade_dock_required` (no built Trade Dock),
   `409 no_free_freighter` (as many trips away as the dock's `max_active_freighters`),
   `409 cargo_capacity_exceeded` (the units sold, or the units bought, exceed the freighter's
   cargo on that leg), `409 insufficient_inventory` (the station lacks goods it sells) and
   `409 storage_full` (the goods bought would not fit in the storage, counting the inventory
   left after the sale and the goods every trip still away brings home).
3. The hub: `404 hub_not_found` when the world bootstrap has not created the configured hub
   yet, then `409 commodity_not_traded`, then `409 hub_stock_limit`, then `409 zero_proceeds`
   ([ADR-0013](adr/0013-market-abuse-guards.md)), then `409 price_moved`. No cap limits a line or
   a player beyond the stock limits and the freighter's cargo.
4. The wallet: `409 insufficient_funds` when the net proceeds and the wallet together cannot pay
   the purchases.

**Details.** Three refusals carry `details`, one entry per line, with `message`, `path`
(`["lines", index]`), `resource_id` and `quantity`, and `side` for all but `zero_proceeds`. A line is
never filled in part, and the whole trip is refused, also its valid lines:

- `409 hub_stock_limit` (`hubStockLimitErrorSchema`) lists every line that would take the stock
  above `max_stock` (a sale) or below zero (a purchase), with `max_quantity`, the largest
  quantity of that side that fits now.
- `409 zero_proceeds` (`zeroProceedsErrorSchema`) lists every sale line whose proceeds, once the
  commission is taken, would be zero credits.
- `409 price_moved` (`priceMovedErrorSchema`) lists every line of the trip with its fresh
  `total_credits`, `commission_credits`, the `limit_total_credits` sent, and `moved`, true for a
  line worse than its limit. The client can show the new price and commit again.

### Trade Trips

`GET /v1/trade/trips` settles the station, as `GET /v1/station` does, and answers
`{ "trips": [...] }`: every trip of the player's station that is not `completed`, and the 20 most
recent completed ones, newest launch first. It lists the trips to hubs and the delivery trips to
the Aldrin Cycler (section 1.12) and the help crates for other stations (section 1.19) alike, each a `freighterTripSchema` told apart by `destination`,
because each one takes a freighter of the Trade Dock.

## 1.10 Idempotent Commands

A command a client may need to send again, because it does not know whether the first request ran
(the connection dropped, a proxy answered `504`), is marked `idempotent: true` in its contract.
Today these are `POST /v1/station/buildings`, `PATCH /v1/station/buildings/:buildingId`,
`PUT /v1/station/course`, `POST /v1/station/inventory/discard`, `PUT` and `DELETE /v1/station/buildings/:buildingId/production`, `POST /v1/mining/operations`,
`PATCH /v1/mining/operations/:operationId` and `POST /v1/trade/trips`. Each later command
route is idempotent from its first version (roadmap, section 3.7).

Such a route reads the optional `Idempotency-Key` header (`IDEMPOTENCY_KEY_HEADER`,
`packages/contracts/src/idempotency.ts`): 1 to 255 visible ASCII characters, with no space
(`idempotencyKeySchema`). The client chooses a new key for each command it means to run once, and
sends the same key only to repeat that command. An invalid key answers `400 invalid_payload`, with
the path `["headers", "idempotency-key"]` in `details`. Other routes ignore the header.

The header is optional, by decision. Without it the command runs as on any other route: once per
request, with no protection against a repeated request. The API cannot tell a client that never
sends a request twice from one that forgot the key, and a required key would only make such a
client send a new random key with each attempt, which protects nothing. So the key is the
client's promise that it may repeat the request, and a client that repeats a command must send
one. The web client sends one with every command (see the end of this section).

A key belongs to the player of the session. The API identifies the request a key was sent with by
a fingerprint: the SHA-256 of the method, the path pattern, and the path parameters, query and body
as the contract parsed them, in a canonical JSON with sorted keys
(`apps/api/src/http/idempotency.ts`). In the transaction of the command, after it has taken the
station lock (ADR-0003):

- A key the player has not used runs the command. When it succeeds, its `200` body is stored under
  the key in the same transaction (`idempotency_keys`, `docs/database.md`).
- A key stored with the same fingerprint answers `200` with the stored body, byte for byte, and
  runs nothing: the station is neither settled nor changed, so the body shows the station as it was
  after the first request.
- A key stored with another fingerprint (another route, other path parameters or another body)
  answers `422 idempotency_key_reused` and runs nothing.

Two requests with one key that arrive together wait for each other on the station lock, and the
second finds the key of the first. A command that answers an error stores nothing, because its
transaction rolls back: the key stays unused, and a request that repeats it runs the command
again. The API keeps a key for `IDEMPOTENCY_KEY_RETENTION_HOURS` (24 by default) after its command
ran; the hourly cleanup event deletes it after that time (`docs/architecture.md`, section 4.17), so
a key may be honoured for up to an hour longer, and for as long as the worker is stopped. A key sent again after it was deleted runs the
command again.

A stored body is checked against the `200` schema of the route before it is sent again
(`idempotentRequest`). A deploy that adds a required field to a response therefore makes the replay
of a key stored before it answer `500 internal_error`, until the cleanup deletes the key:
`next_change_at` of the station snapshot (roadmap item `P3-08`) was such a change. This is accepted
until the first public deployment, since no stored key outlives a development database; after it,
a new response field must be optional for the retention of the keys, or the stored bodies migrated.

The web client sends a new key with each command and repeats the request with the same key after
a network failure or a `502`, `503` or `504` (`docs/web_architecture.md`, section 7.4).

## 1.11 Leaderboard

Contracts: `apiRoutes.leaderboard` (`packages/contracts/src/leaderboard.ts`).

| Method | Path              | Contract         | Purpose                                                  | Input schemas                          | 200 body                            | Errors                                    |
| ------ | ----------------- | ---------------- | -------------------------------------------------------- | -------------------------------------- | ----------------------------------- | ----------------------------------------- |
| `GET`  | `/v1/leaderboard` | `getLeaderboard` | Every player ranked by score, with the caller's own row. | query `netWorthLeaderboardQuerySchema` | `netWorthLeaderboardResponseSchema` | `400 invalid_payload`, `401 unauthorized` |

This is the leaderboard of [ADR-0012](adr/0012-net-worth-leaderboard.md), one board of
all players. It ranks the score of
[ADR-0022](adr/0022-one-contract-a-week-and-reputation.md): the net worth plus the points of the
reputation with Mars and the Moon. The participation leaderboard of each delivery contract (ADR-0011, section 9) is a
different board, read with `GET /v1/contracts/:contractId/leaderboard` (section 1.12). The
response holds:

- `computed_at`: when the board was read, the clock time of the request;
- `player_count`: the players on the board, every player whose station has a stored net worth;
- `entries`: the top of the board in rank order, at most `NET_WORTH_LEADERBOARD_TOP_SIZE` (50)
  rows, each with `rank`, `station_id`, `display_name`, `score` and `is_own`, which marks the
  caller's row. Players with the same score share a rank and the next rank skips as many places
  ("1, 2, 2, 4"); within a shared rank the rows are ordered by player id. No player id is shown.
  `station_id` leads to the station on the map; it is `null` while the map hides the station
  (section 1.4);
- `own`: the caller's row wherever it stands, with the parts of their net worth in whole credits:
  `credits` (wallet and transit account), `inventory_credits`, `freighter_cargo_credits` (goods
  bought at a hub that are on a freighter) and `buildings_credits` (the construction cost of every
  level of every building, including a level under construction), and `reputation_score`, what their
  reputation adds to the score. `own` is `null` for a caller who
  is not on the board: a player without a station, or whose station has no stored net worth yet
  (one that the previous release created during a rollout, until its next settle);
- `focus`: with the optional query parameter `station`, a station id, the row of that station's
  owner in the shape of an entry, wherever it stands. It is `null` without the parameter, and for
  a station that is hidden from the map, unknown or not on the board.

Goods and building costs count at the `base_value_credits` of each resource, never at a hub price.
The route reads the net worth that the last settle of each station stored (`station_net_worth`,
`docs/database.md`): it settles no station, takes no lock and writes nothing, so a station's
factory output since its last settle shows from its next one, and every command shows at once
(ADR-0012, sections 4 and 5). It keeps no cache: each request reads the top through the board
index, the caller's row and rank (one more than the number of larger scores) and the player
count, from one snapshot.

## 1.12 Delivery Contracts

Contracts: `apiRoutes.contract` (`packages/contracts/src/contract.ts`) and the delivery side of
`apiRoutes.trade.commitTrip`. The design is [ADR-0011](adr/0011-delivery-contracts.md). Every
player, a guest too, may read the contracts and deliver to them; a delivery needs a Trade Dock of
at least `min_trade_dock_level` (`gameconfig/contracts.json`, decision D30).

Each contract has its own participation leaderboard (ADR-0011, section 9), which ranks the players
who delivered to that contract by units. It is not the leaderboard of section 1.11
(`GET /v1/leaderboard`, ADR-0012), which ranks every player.

| Method | Path                                    | Contract         | Purpose                                                                       | Input schemas                                                                    | 200 body                            | Errors                                                                                                                                                                                                 |
| ------ | --------------------------------------- | ---------------- | ----------------------------------------------------------------------------- | -------------------------------------------------------------------------------- | ----------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `GET`  | `/v1/contracts`                         | `listContracts`  | A contract week, the path of its cycler and its contracts, with leaderboards. | query `contractsQuerySchema`                                                     | `contractsResponseSchema`           | `400 invalid_payload`, `401 unauthorized`, `404 contract_week_not_found`                                                                                                                               |
| `GET`  | `/v1/contracts/:contractId/leaderboard` | `getLeaderboard` | Page through a contract's leaderboard.                                        | params `contractLeaderboardParamsSchema`, query `contractLeaderboardQuerySchema` | `contractLeaderboardResponseSchema` | `400 invalid_payload`, `401 unauthorized`, `404 contract_not_found`                                                                                                                                    |
| `POST` | `/v1/contracts/quotes`                  | `createQuote`    | Estimate a delivery trip to the cycler for a commit now, binding nobody.      | body `deliveryQuoteRequestSchema`                                                | `deliveryQuoteResponseSchema`       | `400 invalid_payload`, `401 unauthorized`, `404 station_not_found \| contract_not_found`, `409 contract_locked \| contract_closed \| contract_demand_limit \| cycler_out_of_reach`, `429 rate_limited` |

### Contracts

`GET /v1/contracts` reads a contract week without a lock and writes nothing, but for one case:
when the week of the current time has no row yet, it creates the week, its cycler and its
contracts first, as the weekly event would (`ensureContractWeek`), so a stopped worker does not
hide them. The optional query `week` is a UTC date (`YYYY-MM-DD`) of any day of the wanted week;
without it the route answers the week of the current time. A past week is only read: one without
a row answers `404 contract_week_not_found`, and so does a week after the current one. An invalid
date answers `400 invalid_payload`.

The answer (`contractsResponseSchema`) has:

- `week`: `id`, `opens_at` (Monday at 00:00 UTC), `closes_at` (seven days later), `current` (true
  for the week of the current time, the only one that takes deliveries) and `cycler_path`, the
  `entry` and `exit` points of the cycler on the map. The cycler moves from the entry at `opens_at`
  to the exit at `closes_at` in a straight line at constant speed;
- `station`, for the current week and a player with a station, else `null`: `position`, where
  the station is on the map, `freighter_speed_units_per_min`, the speed of the Trade Dock's
  freighter (one speed at every level, and a higher one while the station is VIP), from which a client computes a delivery trip at any
  instant of the week with `meetCycler` of `@beltwork/domain`, as the quote does, `last_delivery_at`,
  the latest commit instant at which a freighter from the station still meets the cycler before
  `closes_at` (`null` when no instant of the week is early enough), and `closest_approach_at`, the
  instant at which the cycler passes nearest to the station, where a trip is shortest;
- `delivery_gate`: `min_trade_dock_level`, the caller's stored `trade_dock_level` (zero without a
  Trade Dock) and `station_may_deliver`, whether that level reaches the gate;
- `contracts`, ordered by hub and resource, each with `id`, `hub_id` (the issuer, whose contract
  account pays), `resource_id`, `reward_per_unit_credits`, `demand_units`, `budget_credits`, all
  fixed for the week, the progress `committed_units` (counted at commit, so it rises long before
  the freighters meet the cycler) and `filled_at` (the commit that reached the demand, or `null`),
  `total_contributors`, `reputation_bonus_places` (how many of the first places get a reputation bonus
  when the week ends, with the contributors so far),
  `leaderboard_top` (the first `CONTRACT_LEADERBOARD_TOP` rows, 5),
  and `contribution` (the caller's `rank`, `units`, `reached_at` and `reputation_bonus`, or `null`). A week has one contract; the weeks before 2027-01-04 had one per issuer;
- `reputation`: the caller's points, one per credit that the contracts paid them, with the
  bonuses: `mars` and `moon`, whatever the week, and `belt`, for the help crates they sent (section 1.19);
- `reputation_bonus_permille`: the bonus of a rewarded place, in thousandths of the points it earned.

A leaderboard row (`leaderboardEntrySchema`) has `rank`, `player_id` and `display_name` (both
`null` for a deleted player), `units`, `reached_at`, the commit time of the player's latest
delivery to the contract, `reputation_bonus`, the points the player got when the week ended (zero
before that and for the others), and `is_own`, which marks the caller's own row, here and on the pages
of the contract's leaderboard. More units rank first; equal units rank by the earlier `reached_at`.

### Contract Leaderboard

`GET /v1/contracts/:contractId/leaderboard` reads one page of a contract's participation board
(not the board of section 1.11), of any week, without a lock: `contract_id`,
`total_contributors`, at most `CONTRACT_LEADERBOARD_PAGE_SIZE` (50) `entries` in the board's
order, and `next_cursor`, the opaque `cursor` of the next page, or `null` on the last page. A
cursor the route did not make answers `400 invalid_payload`. The board of a closed contract never
changes. While a contract is still open, a player who delivers between two page reads can move
from one page to another, so a row can be seen twice or missed.

### Delivery Quote

`POST /v1/contracts/quotes` estimates a delivery trip for a commit at the request's time, like the
commit would compute it, and binds nobody: it reads without a lock, writes nothing and does not
settle the station. The body is `{ "lines": [...] }`, at least one line, each with `contract_id` and
`quantity` (a whole number of at least 1). A contract named twice answers `400 invalid_payload`
with the path `["lines", index, "contract_id"]`; so do two contracts that ask for the same
resource, which two issuers can both do.

The answer (`deliveryQuoteResponseSchema`) has `contract_week_id`, one entry per line with
`contract_id`, `resource_id`, `quantity`, `reward_per_unit_credits`, `reward_credits` (exact, no
commission) and `max_quantity` (what the contract can still take), the total `reward_credits`, and
the trip: `departs_at`, `arrive_at` (when the freighter meets the cycler and the reward reaches
the wallet, before `closes_at`), `meeting_point` and `return_at` (when the freighter is home, which
may be in the next week). A commit at the same clock time gets the same times.

Refusals: `404 station_not_found`, `404 contract_not_found` (no such contract, or a contract of
another week than the first line's), `409 contract_locked` (the Trade Dock is below the gate),
then those of the delivery commit, in its order: `409 contract_closed`, `409 cycler_out_of_reach`
and `409 contract_demand_limit`. The quote does not check the freighters, the cargo or the
inventory; the commit does.

### Delivery Trip Commit

`POST /v1/trade/trips` with the body `{ "destination": "cycler", "lines": [...] }` commits a
delivery trip to the week's Aldrin Cycler. Each line has `side` (`deliver`), `contract_id` and
`quantity`, and no limit: a contract's reward per unit is fixed for its week. The lines follow the
rules of the quote. All contracts of a trip belong to one week.

In one transaction, the route locks and settles the station, checks it, computes where the
freighter meets the cycler from the week's stored path and the commit time, locks the week (the
cycler lock), reads the contracts' progress under it and counts the delivery at once:

- the goods leave the inventory at once and for good; they reach no inventory and no hub stock;
- each contract's `committed_units` rises by its line, and the player's contribution by its units,
  with the commit time as `reached_at`; the commit that reaches the demand writes `filled_at`;
- the issuer's contract account pays each line's reward into the player's `transit` account
  (`contract_reward`, one entry per line, one ledger transaction for the trip);
- the freighter meets the cycler at `arrive_at`, when the reward moves to the wallet, and is home
  and free at `return_at`;
- the journal gets a `station.contract.delivery.committed.v1` entry (`Delivery launch`). The
  meeting writes `station.contract.reward.received.v1` (`info`) and the return
  `station.contract.delivery.returned.v1` (`important`, like the return of a trip to a hub).

No hub row is read or locked, so a delivery never waits for a trade at a hub. The answer is
`tradeTripCommitResponseSchema` with a delivery trip (`deliveryTripSchema`): `id`, `destination`
(`cycler`), `contract_week_id`, `phase`, `launched_at`, `arrive_at`, `return_at`, `meeting_point`,
`transit_credits` (the reward, released at the meeting) and its lines, each with `side`
(`deliver`), `contract_id`, `resource_id`, `quantity` and `total_credits` (the reward).

Refusals, the first that applies, in this order; none changes any row:

1. `409 trip_mixed_destination` (a sale or a purchase line), then `404 station_not_found` and
   `404 wallet_not_found`.
2. The contracts: `404 contract_not_found`, then `400 invalid_payload` for two contracts of one
   resource.
3. The station: `409 contract_locked` (the Trade Dock is below `min_trade_dock_level`),
   `409 no_free_freighter`, `409 cargo_capacity_exceeded` (the units of the trip exceed the
   freighter's cargo) and `409 insufficient_inventory`.
4. The week, the cycler and the demand: `409 contract_closed` (the commit time is at or after the
   week's `closes_at`, or the next week already exists), `409 cycler_out_of_reach` (the freighter
   would meet the cycler at or after `closes_at`) and `409 contract_demand_limit`. The route checks
   them twice: first on rows read without a lock, so a trip that already fails is refused before
   the week is locked, then under the cycler lock, on the progress and the next week read again.

**Details.** `409 contract_demand_limit` (`contractDemandLimitErrorSchema`) lists every line for
more units than its contract can still take, with `message`, `path` (`["lines", index]`),
`contract_id`, `quantity` and `max_quantity`, the largest quantity that fits now. A line is never
filled in part. `409 cycler_out_of_reach` (`cyclerOutOfReachErrorSchema`) has one entry with
`message`, `last_delivery_at`, the station's last instant for a delivery this week (or `null`),
and `closes_at`.

## 1.13 First Session Objectives and Contract Steps

Contracts: `apiRoutes.objective` (`packages/contracts/src/objectives.ts`).

| Method | Path             | Contract         | Purpose                                                                 | Input schemas | 200 body                   | Errors             |
| ------ | ---------------- | ---------------- | ----------------------------------------------------------------------- | ------------- | -------------------------- | ------------------ |
| `GET`  | `/v1/objectives` | `listObjectives` | The objectives of the guided first session, with the caller's progress. | none          | `objectivesResponseSchema` | `401 unauthorized` |

The response holds `objectives`: every objective of `gameconfig/objectives.json`, in the order of
the file (roadmap item `P8-01`), each with its `id`, `title` and `hint` from the config,
`goal_kind`, the kind of its goal, `building_id`, the building to build or to upgrade (`null` for
another kind of goal and for an upgrade of any building), `blueprint_id`, the blueprint that the
goal asks to produce (`null` for another kind of goal), and
`completed_at`, the instant of the earliest entry of the caller's journal that completes it, or
`null` while there is none. `contract_steps` holds the `contract_steps` of the same file in the same
form: what opens the contracts, of which the last one opens them. The goal of each objective names the journal event types and the
metadata of the entry (`gameconfig/README.md`, `objectives.json`), so an objective done out of the
order of the list is done too, and stays done. No goal matches a contract entry (decision D30).

The route reads the journal as written in one statement: it settles no station, takes no lock and
writes nothing. An objective is done once the settle that writes its entry has run, which the web
client's next refresh of the station snapshot triggers.

## 1.14 Test Clock (End-to-End Stack Only)

Contracts: `testRoutes` (`packages/contracts/src/test-clock.ts`), not part of `apiRoutes`.

| Method | Path                     | Contract       | Purpose                     | Input schemas                        | 200 body                         | Errors                |
| ------ | ------------------------ | -------------- | --------------------------- | ------------------------------------ | -------------------------------- | --------------------- |
| `POST` | `/v1/test/clock/advance` | `advanceClock` | Move the API clock forward. | body `advanceTestClockRequestSchema` | `advanceTestClockResponseSchema` | `400 invalid_payload` |

The API serves this route only when `TEST_CLOCK_ENABLED` is `true`, which its configuration refuses
in production (roadmap item `P8-04`); otherwise the path answers `404` like any unknown route. The
body is `{ "seconds": n }`, a whole number from 1 to 604 800 (one week,
`MAX_TEST_CLOCK_ADVANCE_SECONDS`). The response holds `now`, the API's time after the advance,
and `offset_seconds`, the sum of every advance since the process started. The clock never moves
back. The route reads no session and draws on no rate-limit budget: the clock belongs to the whole
process. Every service of the process, and its domain event agent, reads the moved clock at once;
a station shows the change on its next settle, such as the next `GET /v1/station`.

## 1.15 Live Update Stream

Contracts: `apiRoutes.stream` (`packages/contracts/src/stream.ts`), [ADR-0014](adr/0014-live-updates-over-server-sent-events.md).

| Method | Path         | Contract | Purpose                                                                | Input schemas | 200 body                                           | Errors                                                                                      |
| ------ | ------------ | -------- | ---------------------------------------------------------------------- | ------------- | -------------------------------------------------- | ------------------------------------------------------------------------------------------- |
| `GET`  | `/v1/stream` | `open`   | Open the session's live update stream: journal and chat changes (SSE). | none          | `streamResponseSchema` (text, `text/event-stream`) | `401 unauthorized`, `429 rate_limited \| stream_limit_reached` (`streamRefusedErrorSchema`) |

The route answers a Server-Sent Events stream that stays open (roadmap item `P8-10`); its contract
is the one `stream` route of `apiRoutes`. Before it opens, the origin check refuses an `Origin`
the API does not serve (`403 origin_not_allowed`, section 3.2), the opening draws on the `stream`
rate-limit budget (section 1.2), and the session is authenticated like on every route
(`401 unauthorized`), but the opening records no connection of the player. A player
holds at most `STREAM_MAX_PER_PLAYER` open streams (default 4) and one API process at most
`STREAM_MAX_TOTAL` (default 1000); a further opening answers `429 stream_limit_reached`. Unlike
the other `GET` routes, it has no `HEAD`, which answers `404`.

The response has the headers `Content-Type: text/event-stream; charset=utf-8`,
`Cache-Control: no-cache, no-transform` and `X-Accel-Buffering: no`, besides the security and
CORS headers of every response. The body is a sequence of messages, each ended by a blank line:

- first `retry: 5000`, the delay before the browser opens the stream again after it ended or broke;
- `event: journal` with `data: {}`: rows were added to the caller's journal, from any process
  (a settle, a command, the worker's wake);
- `event: chat` with `data: {"message":{...},"previous_id":...}`: a message was posted to the world
  chat (section 1.16). Every stream receives it, one event per message in the order of their ids;
- `event: chat_removed`: the publisher removed messages of the world chat, so the client loads it again.
  Every stream receives it.
  The data is the body that `POST /v1/chat/messages` answers, with `is_own` true on the author's
  streams only;
- `: heartbeat`, a comment, every `STREAM_HEARTBEAT_MS` (default 25 000 ms).

The data of each event follows `streamEventSchemas`. A `journal` event carries no game state:
the client reads the journal through its route (section 1.6).
An event is sent only for a committed write. At every heartbeat the API checks the
session of the stream again; it ends once the session is gone or another session replaced it. Neither the
opening nor the check records a connection of the player. It also ends when
the API loses its `LISTEN` connection to the database, since changes may then have been missed,
and when the API shuts down. A client that opens it again should load its data again.

## 1.16 World Chat

Contracts: `apiRoutes.chat` (`packages/contracts/src/chat.ts`). One conversation is shared by every
player, guests included.

| Method   | Path                                   | Contract        | Purpose                                                                | Input schemas                                                    | 200 body                        | Errors                                                                                                                                                                                                                                   |
| -------- | -------------------------------------- | --------------- | ---------------------------------------------------------------------- | ---------------------------------------------------------------- | ------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET`    | `/v1/chat/messages`                    | `listMessages`  | A page of the chat: the newest messages, or those before or after one. | query `chatMessagesQuerySchema`                                  | `chatMessagesResponseSchema`    | `400 invalid_payload`, `401 unauthorized`                                                                                                                                                                                                |
| `POST`   | `/v1/chat/messages/:messageId/reports` | `reportMessage` | Report a message of another player to the publisher, by email.         | params `chatMessageParamsSchema`, body `chatReportRequestSchema` | `{ "ok": true }`                | `400 invalid_payload`, `401 unauthorized`, `404 chat_message_not_found`, `429 rate_limited`, `503 email_unavailable`                                                                                                                     |
| `PUT`    | `/v1/chat/blocks/:playerId`            | `blockPlayer`   | Block the author of a message.                                         | params `blockedPlayerParamsSchema`                               | `blockedPlayersResponseSchema`  | `400 invalid_payload`, `401 unauthorized`, `404 player_not_found`, `429 rate_limited`                                                                                                                                                    |
| `DELETE` | `/v1/chat/blocks/:playerId`            | `unblockPlayer` | Unblock a player.                                                      | params `blockedPlayerParamsSchema`                               | `blockedPlayersResponseSchema`  | `400 invalid_payload`, `401 unauthorized`, `429 rate_limited`                                                                                                                                                                            |
| `POST`   | `/v1/chat/messages`                    | `postMessage`   | Post a message.                                                        | body `chatMessagePostRequestSchema`                              | `chatMessagePostResponseSchema` | `400 invalid_payload`, `401 unauthorized`, `409 chat_message_refused \| chat_banned \| chat_suspended` (`chatPostConflictErrorSchema`), `429 rate_limited \| chat_too_fast` (`chatPostRefusedErrorSchema`), `503 chat_check_unavailable` |

A message (`chatMessageSchema`) has `id`, `author_id`, `author_name`, `body`, `sent_at` and `is_own`,
which marks the caller's messages. `author_name` is the display name the author had when they posted.
`author_id` is their player id, with which the client hides the messages of blocked players; like the
one of a contract leaderboard, it opens nothing. The `id` is an integer that grows with each message, and messages become visible in the
order of their ids.

- `GET` answers `messages`, oldest first, `has_more` and `blocked_players`, every player the caller
  blocked, the last one first. The messages of blocked players are in the page: the client hides them. Without `before` or `after` it reads the
  newest page. `before=<id>` reads the page that ends just before a message, and `after=<id>` the
  page that starts just after one, so a client that keeps the last id it read misses no message.
  The two exclude each other. `has_more` says whether more messages follow in that direction.
  `limit` is 1 to 100 (default 50).
- `POST` takes `{ "body": "..." }` and answers the stored `message` and `previous_id`, the id of the
  message just before it (`null` for the first one). A client that holds the chat up to
  `previous_id` appends the message; any other client missed one and reads `after` the last id it
  has. The text is put on one line (each run of white space and control characters becomes one
  space), trimmed, and stripped of direction controls; it must then have 1 to 280 characters, one of
  them visible. A player may send `CHAT_POST_MAX` messages (default 5) within
  `CHAT_POST_WINDOW_SECONDS` (default 30), from any address, and those that were not posted count
  too; a further one answers `429
chat_too_fast`. It takes no `Idempotency-Key`: a post whose answer was lost may be there twice
  when it is sent again.
- Before a message is posted, its text is checked (`docs/architecture.md`, section 4.22). A text with
  abuse, sexual content, advertising or a scam answers `409 chat_message_refused`, and its author is
  banned from posting. Until the ban ends, each post answers `409 chat_banned`, unchecked. Both carry
  one entry in `details` with `retry_after_seconds`, the time left. The first ban lasts
  `CHAT_BAN_BASE_SECONDS` (default 60), and each further one twice as long as the one before, up to
  `CHAT_BAN_MAX_SECONDS` (default 86 400, one day). After `CHAT_BAN_FORGET_DAYS` (default 7) without
  a ban, the next one is a first one again. A banned player still reads the chat. When the check
  fails, the message is not posted either, but nobody is banned: `503 chat_check_unavailable`, and the client may send it
  again later.

- A block takes the author of a message in the chat, also a guest who left. It is kept until it is
  removed, and the blocked player is not told. Both routes answer `blocked_players` and may be
  repeated. The caller, and a player without a message, answer `404 player_not_found`.
- A report takes a `reason` (`abuse`, `sexual`, `spam` or `other`). The first one of a message emails
  the publisher and the later ones are counted. It draws on the `report` budget. When the email fails,
  every report that waited for it answers `503 email_unavailable`, and may be sent again.
- While the publisher has suspended a player, each post answers `409 chat_suspended`, unchecked, with
  one entry in `details` whose `until` is the end, or `null` for a suspension without one.

Each post sends the message in a `chat` event to every live update stream (section 1.15), and a
removal by the publisher a `chat_removed` event. Messages
are deleted after `CHAT_MESSAGE_RETENTION_DAYS` (default 30).

The publisher acts on a report through `apiRoutes.chatModeration`
(`packages/contracts/src/chat-moderation.ts`). Neither route reads a session: the `token` in the body,
from the link of the email, stands for one. Both answer `chatReportViewSchema`: the message, the
reasons, whether its author still exists, and their suspension.

| Method | Path                           | Contract     | Purpose                                                                                                            | Body schema                   | Errors                                                                 |
| ------ | ------------------------------ | ------------ | ------------------------------------------------------------------------------------------------------------------ | ----------------------------- | ---------------------------------------------------------------------- |
| `POST` | `/v1/chat/moderation/report`   | `viewReport` | Read the reported message. Changes nothing.                                                                        | `chatReportViewRequestSchema` | `400 invalid_payload`, `404 chat_report_not_found`, `429 rate_limited` |
| `POST` | `/v1/chat/moderation/decision` | `decide`     | `remove_message`, `remove_all_messages`, `suspend` for `days` (1, 7, 30 or `null` for good), or `lift_suspension`. | `chatDecisionSchema`          | `400 invalid_payload`, `404 chat_report_not_found`, `429 rate_limited` |

`suspend` removes the reported message too, and replaces a running suspension.

## 1.17 Store

Contracts: `apiRoutes.shop` (`packages/contracts/src/shop.ts`). The store sells the deals and the VIP
subscription of `gameconfig/shop.json` for real money, through Stripe on the web and through the stores of Apple
and Google in the phone apps, and gives the free daily gift.

| Method | Path                              | Contract              | Purpose                                                                              | Input schemas                                               | 200 body                      | Errors                                                                                                                                                        |
| ------ | --------------------------------- | --------------------- | ------------------------------------------------------------------------------------ | ----------------------------------------------------------- | ----------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET`  | `/v1/shop`                        | `getShop`             | The daily gift, the deals the player can buy in a store, and their VIP subscription. | query `store`: `web` (default), `apple` or `google`         | `shopResponseSchema`          | `400 invalid_payload`, `401 unauthorized`                                                                                                                     |
| `POST` | `/v1/shop/gift/claim`             | `claimGift`           | Take the daily gift.                                                                 | -                                                           | `dailyGiftSchema`             | `401 unauthorized`, `409 daily_gift_locked`, `429 rate_limited`                                                                                               |
| `POST` | `/v1/shop/deals/:dealId/show`     | `showDeal`            | Record that the player sees a deal, which starts its time limit.                     | params `dealParamsSchema`                                   | `shopDealSchema`              | `400 invalid_payload`, `401 unauthorized`, `409 deal_not_available`, `429 rate_limited`                                                                       |
| `POST` | `/v1/shop/deals/:dealId/checkout` | `createCheckout`      | Open a checkout for a deal, or return the open one.                                  | params `dealParamsSchema`, body `shopCheckoutRequestSchema` | `shopCheckoutResponseSchema`  | `400 invalid_payload`, `401 unauthorized`, `409 deal_not_available \| account_required`, `429 rate_limited`, `503 payments_unavailable`                       |
| `POST` | `/v1/shop/vip/checkout`           | `createVipCheckout`   | Open a checkout for the VIP subscription, or return the open one.                    | body `shopCheckoutRequestSchema`                            | `shopCheckoutResponseSchema`  | `400 invalid_payload`, `401 unauthorized`, `409 deal_not_available \| account_required \| vip_already_active`, `429 rate_limited`, `503 payments_unavailable` |
| `POST` | `/v1/shop/vip/cancel`             | `cancelVip`           | Stop the renewal of the VIP subscription.                                            | -                                                           | `shopVipSchema`               | `401 unauthorized`, `409 vip_not_active \| vip_managed_by_store`, `429 rate_limited`, `503 payments_unavailable`                                              |
| `POST` | `/v1/shop/webhook/stripe`         | `stripeWebhook`       | Receive the signed events of Stripe.                                                 | raw body, `Stripe-Signature` header                         | `{ "received": true }`        | `400 invalid_webhook_signature`, `429 rate_limited`, `503 payments_unavailable`                                                                               |
| `POST` | `/v1/shop/deals/:dealId/orders`   | `createStoreOrder`    | Order a deal that the phone app then buys in its store.                              | params `dealParamsSchema`, body `storeOrderRequestSchema`   | `storeOrderResponseSchema`    | `400 invalid_payload`, `401 unauthorized`, `409 deal_not_available \| account_required`, `429 rate_limited`, `503 payments_unavailable`                       |
| `POST` | `/v1/shop/vip/orders`             | `createVipStoreOrder` | Order the VIP subscription that the phone app then buys in its store.                | body `storeOrderRequestSchema`                              | `storeOrderResponseSchema`    | `400 invalid_payload`, `401 unauthorized`, `409 deal_not_available \| account_required \| vip_already_active`, `429 rate_limited`, `503 payments_unavailable` |
| `POST` | `/v1/shop/store-purchases`        | `submitStorePurchase` | Check a purchase of the phone app with its store and deliver it once.                | body `storePurchaseRequestSchema`                           | `storePurchaseResponseSchema` | `400 invalid_payload`, `401 unauthorized`, `409 purchase_not_recognized \| purchase_of_another_player`, `429 rate_limited`, `503 payments_unavailable`        |
| `POST` | `/v1/shop/webhook/apple`          | `appleWebhook`        | Receive the signed App Store Server Notifications (version 2).                       | `{ "signedPayload" }`                                       | `{ "received": true }`        | `400 invalid_payload \| invalid_webhook_signature`, `429 rate_limited`, `503 payments_unavailable`                                                            |
| `POST` | `/v1/shop/webhook/google`         | `googleWebhook`       | Receive Google Play's developer notifications, pushed by Pub/Sub.                    | Pub/Sub message, `Authorization: Bearer` token of Google    | `{ "received": true }`        | `400 invalid_payload \| invalid_webhook_signature`, `429 rate_limited`, `503 payments_unavailable`                                                            |

`daily_gift` is `null` until the player has completed the objective that unlocks it
(`unlock_objective_id` of `shop.json`, the first refinery). It does not depend on `SHOP_ENABLED`, and
a guest gets it too. `received` is the gift the player took since the last reset, or `null` while one
waits, `resets_at` is the next reset, the same for everyone, and `is_first` is `true` until the player
has taken a gift for the first time. `POST /v1/shop/gift/claim` draws the gift and delivers it at once,
goods also above the storage capacity. Repeating it before the reset answers the same gift and gives
nothing more.

`GET /v1/shop` never calls Stripe or a store. `enabled` is that of the asked `store`, and each product has its
`store_product_id`, with which an app asks its store for the local price: `price_cents` and `currency`
are those of the web. Its `vip` has the name, description and price of the
subscription, `status` and `paid_until`:

- `none`: the player can subscribe. `paid_until` is `null`;
- `active`: the subscription renews at `paid_until`;
- `payment_failed`: the last payment failed, so the player has no VIP. They can cancel, or open a new
  checkout, which replaces the subscription;
- `cancelled`: VIP runs until `paid_until` and does not renew.

`vip.store` tells where the subscription was bought, and so where it is cancelled. For `apple` and
`google`, `POST /v1/shop/vip/cancel` answers `409 vip_managed_by_store`, and a failed payment is
settled in the store too, so a new purchase answers `409 vip_already_active` until the store gives up.

`vip` is `null` while the store is off, unless the player still has a subscription, which they can
cancel then too.

Both checkouts take `immediate_delivery` (`shopCheckoutRequestSchema`). The browser sends `false` to
show the form, and `true` when the buyer ticks the box above it: they ask for the delivery right away
and accept what this does to their right to withdraw (ADR-0016, section 8). The second call returns
the checkout already open and records the time on the purchase. When the payment arrives, one email
confirms the purchase, and this statement if it was made, to the address of the account.

A checkout answers a `client_secret`, with which the browser shows Stripe's payment form. The
subscription starts when Stripe's event arrives, not when the form closes. A checkout answers
`vip_already_active` while the player has VIP time, a cancelled subscription included. A
subscription that gives no VIP any more, because its payment failed or was refunded, ends at Stripe
before a new one is opened.

`POST /v1/shop/vip/cancel` keeps the paid time. Without paid time left, the subscription ends at once,
so nothing more is charged, and the answer has the status `none`. Repeating the call on a cancelled
subscription changes nothing and answers `409 vip_not_active` only once no VIP time is left.

**Purchases in the phone apps** ([ADR-0019](adr/0019-app-store-purchases.md)). The app:

1. orders the product and gets an `order_token`. A repeated call returns the open order;
2. buys `store_product_id` in the store, with the token as Apple's `appAccountToken` or Google's
   `obfuscatedAccountId`;
3. submits the transaction: Apple's transaction id, or Google's purchase token as `transaction_id`;
4. on `delivered` and `refused`, finishes the transaction at Apple. On `pending` it waits: the store
   tells the API once the payment is made. The API itself acknowledges or consumes at Google, never
   the app.

A purchase is submitted as often as needed, and gives its contents once. The app submits every
unfinished transaction and current subscription when it starts, and when the player asks to restore
their purchases. `purchase_not_recognized` means that the store does not know the transaction, or
that it names no order of the game; `purchase_of_another_player` that another account ordered it.

While a station is VIP, constructions, upgrades, mining rigs and freighters that start take less time
(`gameconfig/README.md`, `shop.json`). Every duration and speed that the API answers includes it.

## 1.18 Site

Contracts: `apiRoutes.site` (`packages/contracts/src/site.ts`). No route needs a session. When a form
comes with one, the email to the publisher names the player.

| Method | Path               | Contract             | Purpose                                          | Body schema            | 200 body             | Errors                                                             |
| ------ | ------------------ | -------------------- | ------------------------------------------------ | ---------------------- | -------------------- | ------------------------------------------------------------------ |
| `GET`  | `/v1/site`         | `getSite`            | Who publishes the game, and whether emails work. | none                   | `siteResponseSchema` | none                                                               |
| `POST` | `/v1/site/contact` | `sendContactMessage` | Email a message to the publisher.                | `contactRequestSchema` | `{ "ok": true }`     | `400 invalid_payload`, `429 rate_limited`, `503 email_unavailable` |

`publisher` holds the `LEGAL_*` settings of the server, each `null` when it is not set.
`email_available` is `false` without the settings of a mail server: the contact form and the
password reset then answer `503 email_unavailable`.

A form is sent as an email to `CONTACT_EMAIL`, with the sender's address as the one to reply to.
`200` means that the mail server took it, and `503 email_unavailable` that it did not. Nothing is
stored. A form whose `website` field is filled in, which people do not see, answers `200` and sends
nothing.

## 1.19 Help Crates

Contracts: `apiRoutes.help` (`packages/contracts/src/help.ts`). The rules are those of
[ADR-0023](adr/0023-help-crates.md), the numbers those of `gameconfig/help.json`.

| Method   | Path                         | Contract          | Purpose                                                   | Input                                                      | 200 body                 | Errors                                                                                                                                                                                                                                                                  |
| -------- | ---------------------------- | ----------------- | --------------------------------------------------------- | ---------------------------------------------------------- | ------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET`    | `/v1/help`                   | `getHelp`         | The crates the player may ask for, or their open request. | -                                                          | `helpResponseSchema`     | `401 unauthorized`, `404 station_not_found`                                                                                                                                                                                                                             |
| `POST`   | `/v1/help/request`           | `createRequest`   | Ask for one of the offered crates.                        | body `createHelpRequestSchema`                             | `helpResponseSchema`     | `400 invalid_payload`, `401 unauthorized`, `404 station_not_found`, `409 help_already_requested \| help_not_ready \| help_option_not_offered`, `429 rate_limited`                                                                                                       |
| `DELETE` | `/v1/help/request`           | `withdrawRequest` | Withdraw the open request.                                | -                                                          | `helpResponseSchema`     | `401 unauthorized`, `404 station_not_found \| help_request_not_found`, `429 rate_limited`                                                                                                                                                                               |
| `POST`   | `/v1/help/requests/:id/send` | `sendHelp`        | Send the whole crate that another player asks for.        | params `helpRequestParamsSchema`, `Idempotency-Key` header | `sendHelpResponseSchema` | `400 invalid_payload`, `401 unauthorized`, `404 station_not_found \| help_request_not_found`, `409 own_help_request \| trade_dock_required \| no_free_freighter \| cargo_capacity_exceeded \| insufficient_inventory`, `422 idempotency_key_reused`, `429 rate_limited` |

Every route settles the caller's station. `helpResponseSchema` has:

- `belt_reputation`: the caller's points;
- `options`: the crates to pick from, each with an `id`, its `resources` and the `reputation` that its
  sender gets. Empty while a request is open and once the requests of the day are made;
- `request`: the open request with its `expires_at`, or `null`;
- `next_request_at`: when the next day starts, for a player who has made every request of this one, else `null`;
- `requests_left`: the requests that the player may still make today;
- `incoming`: the crates on their way to the player, with the `sender_name` and `arrive_at`.

A send answers the `trip` (`helpTripSchema`, as in `GET /v1/trade/trips`), the `reputation` it gave and the
new `belt_reputation`. A request that was answered, withdrawn or has expired answers
`404 help_request_not_found`.

## 2. Frontend Route Contract (Implemented)

| Path           | Auth Required | Purpose                                                                                                                                                                   |
| -------------- | ------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `/`            | Conditional   | Redirects to `/station` (auth), or the landing page (no auth).                                                                                                            |
| `/login`       | No            | Sign in / Start now entry page.                                                                                                                                           |
| `/station`     | Yes           | Station canvas home page; `?building=<type>` opens the panel of a building.                                                                                               |
| `/station/*`   | Yes           | Station-area not-found for unknown station subpaths.                                                                                                                      |
| `/journal`     | Yes           | Player journal history.                                                                                                                                                   |
| `/map`         | Yes           | World map canvas page; `?station=<id>` opens on a station and selects it.                                                                                                 |
| `/market`      | Yes           | Hub market and trip builder; `?hub=<id>` opens a hub, `?sell=<resourceId>` opens a sale.                                                                                  |
| `/contracts`   | Yes           | The player's reputation, the delivery contract of the week and its delivery form. The navigation entry appears only at the Trade Dock gate.                               |
| `/leaderboard` | Yes           | Leaderboard of all players; `?station=<id>` shows the row of a station's owner, `?view=contracts` the full boards of the week's contract (`&week=<date>` of a past week). |
| `/account`     | Yes           | Account settings page.                                                                                                                                                    |
| `*`            | Conditional   | Any other path redirects to `/station` (auth) or `/login` (no auth).                                                                                                      |

Canonical authenticated routes are `/station`, `/journal`, `/map`, `/market`, `/contracts`,
`/leaderboard`, `/account`. An authenticated route without a session redirects to `/login`, and `/login` with a
session redirects to `/station`.

Legacy path notes:

- Legacy prefixed and nested route variants are removed from the canonical route set.

## 3. Error Responses

Error responses, from a route or not, use one envelope, `apiErrorResponseSchema`
(`packages/contracts/src/errors.ts`), with the exceptions listed at the end of section 3.2:

```json
{ "error": "<code>", "details": [] }
```

- `error` is a stable, machine-readable code, one of `API_ERROR_CODES` (type `ApiErrorCode`). Each
  route contract narrows it to the codes listed in section 1 for each status
  (`apiErrorSchema([...codes])`), so every error body a route declares is an `ApiErrorResponse`
  (checked by `packages/contracts/src/routes.test.ts`).
- `details` is present only with `400 invalid_payload` (`invalidPayloadErrorSchema`),
  `409 hub_stock_limit`, `409 zero_proceeds`,
  `409 price_moved`, `409 contract_demand_limit`, `409 cycler_out_of_reach`,
  `409 chat_message_refused`, `409 chat_banned` and `409 chat_suspended`
  (`DETAILED_ERROR_CODES`). With `invalid_payload` it
  lists the issues of the rejected input: each has a `message`, and usually a `code` and a `path`
  (`apiErrorDetailSchema`). For a contract input they are its Zod issues. The three trade refusals
  and the two delivery refusals have their own detail schemas (`hubStockLimitErrorSchema`,
  `zeroProceedsErrorSchema`, `priceMovedErrorSchema`, section 1.9; `contractDemandLimitErrorSchema`,
  `cyclerOutOfReachErrorSchema`, section 1.12).

The only route that answers an error status without the envelope is `GET /ready`, whose `503` is
`{ "status": "not_ready", "reason": "..." }`. The `200` of `GET /metrics` is text, not JSON; its
`401` is the envelope. The `200` of `GET /v1/stream` is an event stream (section 1.15); its errors
are the envelope.

### 3.1 Status of Each Code

A code always answers with the same status, whatever the route. The table is `API_ERROR_STATUS`
in `packages/contracts/src/errors.ts`: it must list every code of `API_ERROR_CODES`, or the
package does not compile. `packages/contracts/src/routes.test.ts` checks that every route contract
declares each code under this status, and `apps/api/src/http/error-handler.test.ts` holds the same
table written out by hand, so moving a code to another status fails a test.

| Code                                 | Status | Sent when                                                                                                         |
| ------------------------------------ | ------ | ----------------------------------------------------------------------------------------------------------------- |
| `invalid_payload`                    | `400`  | An input fails its contract schema or a route rule, or Fastify cannot read the body                               |
| `unsupported_building_type`          | `400`  | The building type is not in the catalog or not enabled                                                            |
| `invalid_batch_count`                | `400`  | A batch has more cycles than `global_rules.max_batch_cycles`                                                      |
| `invalid_slot_index`                 | `400`  | The slot index is out of range (declared, unreachable: section 1.3)                                               |
| `unauthorized`                       | `401`  | The route needs a session and the cookie gives none                                                               |
| `invalid_credentials`                | `401`  | Unknown email, no password set, or wrong password                                                                 |
| `invalid_google_token`               | `401`  | The Google ID token is rejected                                                                                   |
| `google_email_not_verified`          | `401`  | The Google account's email is not verified                                                                        |
| `invalid_apple_token`                | `401`  | Apple's identity token is rejected, or Sign in with Apple is off                                                  |
| `chat_message_refused`               | `409`  | The check of a chat message found abuse, sexual content, advertising or a scam (with details, section 1.16)       |
| `chat_banned`                        | `409`  | The player is banned from posting to the chat for a while, after a refused message (with details, section 1.16)   |
| `chat_suspended`                     | `409`  | The publisher stopped the player from posting to the chat, after a report (with details, section 1.16)            |
| `chat_message_not_found`             | `404`  | The reported message does not exist any more, or is the caller's own (section 1.16)                               |
| `chat_report_not_found`              | `404`  | The token of a report's link is unknown, or the report was deleted (section 1.16)                                 |
| `chat_check_unavailable`             | `503`  | A chat message could not be checked, so it was not posted (section 1.16)                                          |
| `chat_too_fast`                      | `429`  | The player already sent `CHAT_POST_MAX` chat messages within `CHAT_POST_WINDOW_SECONDS` (section 1.16)            |
| `app_outdated`                       | `426`  | The phone app is older than `MIN_APP_BUILD` (`x-app-build` header). Its player must update it                     |
| `origin_not_allowed`                 | `403`  | A state-changing request or a stream opening comes from a browser origin the API does not serve (section 3.2)     |
| `player_not_found`                   | `404`  | The player of the request no longer exists                                                                        |
| `station_not_found`                  | `404`  | The player has no station                                                                                         |
| `building_not_found`                 | `404`  | No building of the player's station has this id                                                                   |
| `blueprint_not_found`                | `404`  | No blueprint of the config has this id                                                                            |
| `factory_job_not_found`              | `404`  | The building has no factory job to stop                                                                           |
| `asteroid_not_found`                 | `404`  | The asteroid does not exist (for a scan: or is depleted with no active operation on it)                           |
| `operation_not_found`                | `404`  | No mining operation of the player's station has this id                                                           |
| `wallet_not_found`                   | `404`  | The player has no wallet: they were created before the ledger existed                                             |
| `hub_not_found`                      | `404`  | No hub of the config has this id, or the world bootstrap has not created it                                       |
| `contract_week_not_found`            | `404`  | The week asked for is after the current one, or a past week without a row                                         |
| `contract_not_found`                 | `404`  | No contract has this id, or a delivery names a contract of another week than its first line                       |
| `queue_item_not_found`               | `404`  | No job or trip with this id waits: it started, or was cancelled or dropped                                        |
| `not_found`                          | `404`  | No route matches the method and path                                                                              |
| `request_timeout`                    | `408`  | The client did not send the request in time (HTTP server timeout)                                                 |
| `google_identity_in_use`             | `409`  | The Google identity is linked to another player                                                                   |
| `apple_identity_in_use`              | `409`  | The Apple identity is linked to another player                                                                    |
| `email_already_used`                 | `409`  | Another player has this email (known bug: section 1.2)                                                            |
| `slot_occupied`                      | `409`  | The station slot already holds a building                                                                         |
| `building_type_already_exists`       | `409`  | The station already has a building of this type                                                                   |
| `building_already_upgrading`         | `409`  | The building's upgrade to its next level already runs                                                             |
| `max_level_reached`                  | `409`  | The building is at its `max_level`, so it cannot be upgraded                                                      |
| `prerequisite_not_met`               | `409`  | The station does not meet a prerequisite of the level it asks to build or upgrade to                              |
| `life_support_level_too_low`         | `409`  | The factory's next level is above the level that the station's life support allows                                |
| `construction_queue_full`            | `409`  | A construction or an upgrade already runs on the station, and a VIP's queue is full                               |
| `vip_required`                       | `409`  | The player asked to queue an order, which only a VIP may do                                                       |
| `needed_by_queue`                    | `409`  | A waiting job could no longer start without the job to cancel                                                     |
| `insufficient_resources`             | `409`  | The station does not hold the cost of the construction or the upgrade                                             |
| `construction_not_running`           | `409`  | The building runs no construction or upgrade to cancel                                                            |
| `blueprint_not_runnable_in_building` | `409`  | The blueprint runs in another building type                                                                       |
| `building_under_construction`        | `409`  | The building is under construction, so it can neither run a factory job nor be upgraded                           |
| `building_level_too_low`             | `409`  | The building's level is below the blueprint's `building_level_min`                                                |
| `factory_job_active`                 | `409`  | The building has a running or blocked factory job, which must be stopped first                                    |
| `no_available_mining_rig`            | `409`  | The station has no free mining rig, and a VIP's queue is full                                                     |
| `asteroid_exhausted`                 | `409`  | The asteroid has no unreserved unit left for a mining launch                                                      |
| `asteroid_has_rig`                   | `409`  | A rig of the station flies to the asteroid or mines there, or a trip to it already waits                          |
| `scanner_required`                   | `409`  | The station has no built scanner, so it cannot scan                                                               |
| `out_of_range`                       | `409`  | The asteroid lies beyond the station's scan range                                                                 |
| `scan_required`                      | `409`  | The player has never scanned the asteroid, so no rig can be sent to it                                            |
| `storage_full`                       | `409`  | The station is over its storage capacity, so no rig can be launched, or the goods a trade trip buys would not fit |
| `insufficient_power`                 | `409`  | The station generates too little power to carry the docks with a new rig away                                     |
| `operation_not_recallable`           | `409`  | The mining operation is already returning                                                                         |
| `trade_dock_required`                | `409`  | The station has no built Trade Dock, so it cannot trade                                                           |
| `no_free_freighter`                  | `409`  | Every freighter of the Trade Dock is away on a trip                                                               |
| `cargo_capacity_exceeded`            | `409`  | The units of one leg of the trip exceed the freighter's cargo                                                     |
| `commodity_not_traded`               | `409`  | The hub does not trade the commodity, or does not buy it                                                          |
| `insufficient_inventory`             | `409`  | The station does not hold the goods it sells or delivers                                                          |
| `insufficient_funds`                 | `409`  | The net proceeds and the wallet together cannot pay the purchases                                                 |
| `hub_stock_limit`                    | `409`  | A line would take the hub's stock above `max_stock` or below zero (with details)                                  |
| `zero_proceeds`                      | `409`  | A sale would pay nothing once the commission is taken (with details)                                              |
| `price_moved`                        | `409`  | A line's fresh price is worse than its `limit_total_credits` (with details)                                       |
| `help_request_not_found`             | `404`  | The help request was answered, withdrawn or has expired, or the player has none to withdraw                       |
| `help_already_requested`             | `409`  | The player has an open help request                                                                               |
| `help_not_ready`                     | `409`  | The player has made every help request of the day                                                                 |
| `help_option_not_offered`            | `409`  | The crate is not one of those offered to the player                                                               |
| `own_help_request`                   | `409`  | A player cannot send the crate they asked for                                                                     |
| `trip_mixed_destination`             | `409`  | A trip to a hub has a delivery line, or a trip to the cycler a sale or a purchase line                            |
| `contract_locked`                    | `409`  | The station's Trade Dock is below `min_trade_dock_level`, so it cannot deliver                                    |
| `contract_closed`                    | `409`  | The contract's week is over or the next week exists, so it takes no delivery                                      |
| `contract_demand_limit`              | `409`  | A line asks more units than its contract can still take (with details)                                            |
| `cycler_out_of_reach`                | `409`  | The freighter would meet the cycler at or after the week's `closes_at` (with details)                             |
| `idempotency_key_reused`             | `422`  | The player used the `Idempotency-Key` for another request (section 1.10)                                          |
| `payload_too_large`                  | `413`  | The body is larger than Fastify's body limit (1 MiB)                                                              |
| `unsupported_media_type`             | `415`  | The body's content type has no parser (the API reads JSON and plain text)                                         |
| `stream_limit_reached`               | `429`  | The player, or the API process, already holds as many live update streams as allowed (section 1.15)               |
| `rate_limited`                       | `429`  | The client used the budget of the route's rate limit (section 1.2)                                                |
| `request_header_too_large`           | `431`  | The request headers exceed the HTTP server's limit (16 KiB by default)                                            |
| `internal_error`                     | `500`  | Any unexpected failure                                                                                            |
| `deal_not_available`                 | `409`  | The deal is unknown, locked, over or bought, or the store is off                                                  |
| `account_required`                   | `409`  | A guest must save their account before they buy                                                                   |
| `vip_already_active`                 | `409`  | The player still has VIP time, or a payment for it is being processed                                             |
| `vip_not_active`                     | `409`  | The player has no VIP subscription to cancel                                                                      |
| `vip_managed_by_store`               | `409`  | The subscription was bought in the App Store or Google Play, and is cancelled there                               |
| `purchase_not_recognized`            | `409`  | The store does not know the purchase, or it was not ordered in the game                                           |
| `purchase_of_another_player`         | `409`  | Another player ordered the purchase                                                                               |
| `invalid_webhook_signature`          | `400`  | The event was not signed by Stripe, Apple or Google for this game, or is too old                                  |
| `invalid_reset_token`                | `400`  | The password reset link is unknown, used or older than one hour                                                   |
| `email_unavailable`                  | `503`  | The mail server did not take the email, or is not set                                                             |
| `payments_unavailable`               | `503`  | Stripe or the asked store did not answer, or its keys are not set                                                 |

### 3.2 Errors Outside the Route Contracts

Every request can get these responses, whatever its route contract declares. They are declared
once, in `requestErrorResponses` (`packages/contracts/src/errors.ts`):

- `400 invalid_payload` when Fastify cannot read the request before a route runs: a malformed JSON
  body (`FST_ERR_CTP_INVALID_JSON_BODY`), an empty body sent with
  `content-type: application/json` (`FST_ERR_CTP_EMPTY_JSON_BODY`), a body that does not match
  its `content-length` (`FST_ERR_CTP_INVALID_CONTENT_LENGTH`), or a path with an invalid
  percent-encoding (`FST_ERR_BAD_URL`). `details` holds one entry whose `code` is that Fastify
  error code and whose `message` is Fastify's message, for example:

  ```json
  {
    "error": "invalid_payload",
    "details": [
      {
        "code": "FST_ERR_CTP_INVALID_JSON_BODY",
        "message": "Body is not valid JSON but content-type is set to 'application/json'"
      }
    ]
  }
  ```

- `400 invalid_payload` too when the HTTP server cannot parse the request at all (malformed HTTP,
  answered by `answerClientError`, Fastify's `clientErrorHandler`). Its one detail is
  `{ "code": "<parser code, such as HPE_INVALID_METHOD>", "message": "The request is not valid HTTP" }`.
- `403 origin_not_allowed` for a `POST`, `PUT`, `PATCH` or `DELETE`, or a `GET` of a `stream` route
  (the live update stream, section 1.15), whose `Origin` header is not the origin CORS allows: in
  production `WEB_APP_URL`, outside production any origin, so the check only refuses in
  production. A request without `Origin` is not refused. The origin check runs
  before the rate limit, the session and the input checks.
- `404 not_found` for a method and path that no route serves.
- `408 request_timeout` and `431 request_header_too_large`, as in the table above, also answered
  by `answerClientError`. After these and after malformed HTTP, the connection is closed.
- `413 payload_too_large` and `415 unsupported_media_type`, as in the table above.
- `500 internal_error` for any unexpected failure: a bug, a failed query, an unreachable
  dependency, an error thrown by a hook. The body is `{ "error": "internal_error" }` and nothing
  else: no message, no stack, no SQL. The API logs the error, with its stack, at level `error`
  with the request id (`reqId`); the parameters of a failed query are redacted from the log
  line. Only the errors listed in this section count as the client's fault: any other error
  answers `500`, even one that carries a `4xx` `statusCode` (such as an error a plugin raises
  with `statusCode: 400`).

Responses that are not the envelope, or not complete:

- An invalid CORS preflight (`OPTIONS` without `Origin` or `Access-Control-Request-Method`):
  `@fastify/cors` answers `400` with the plain-text body `Invalid Preflight Request`.
- A `400 invalid_payload` for an invalid URL (`FST_ERR_BAD_URL`) has no CORS headers: Fastify
  raises it before routing (`frameworkErrors`), so no hook runs, the CORS hook included, and a
  browser does not let the page read it. The responses written by `answerClientError` have none
  either: no request exists yet.
- When an `onSend` hook throws on the error response itself, Fastify answers with its default
  error handler, whose body is `{ statusCode, error, message }` with the hook error's message:
  Fastify calls the API's error handler once per request. The API registers no `onSend` hook.
  An error body the handler cannot serialize (a `BigInt` in `details`) is not such a case: it is
  logged and answered `500 internal_error`.

### 3.3 Where Errors Are Mapped

Routes and services never choose an error status. They throw `ApiError`
(`apps/api/src/errors/api-error.ts`) with a code; `StationBuildError`, `MiningOperationError`,
`TradeError` and `ContractError` are subclasses that narrow the codes of the station, mining, trade
and contract commands. A code of `DETAILED_ERROR_CODES` other than `invalid_payload`
(`hub_stock_limit`, `zero_proceeds`, `price_moved`,
`contract_demand_limit`, `cycler_out_of_reach`) is thrown only
with its `details`, which the type of `ApiError` requires. The codes of section 3.2
other than `invalid_payload`, and `rate_limited`, are reserved (`RESERVED_ERROR_CODES`) and cannot
be thrown: only the error handler sends the first, and only the rate-limit hook
(`apps/api/src/http/rate-limit.ts`) sends `429 rate_limited`, before the session check and the
handler, with the error handler's send path (`sendErrorCode`). The contracts of the rate-limited
routes declare `rate_limited`, unlike the codes of section 3.2. One error handler (`apps/api/src/http/error-handler.ts`) answers every error: an
`ApiError` with the status of its code, the Fastify errors of section 3.2 with their code, and
anything else with `500 internal_error`.

A route never sends an error its contract does not declare: `registerContractRoute` rethrows an
`ApiError` whose body the contract does not accept under its status as an `UndeclaredApiError`,
which the error handler logs and answers `500 internal_error`. The contract test checks, route by
route, that every error a route sends is declared by its contract.

Until roadmap item `P0-10`, Fastify answered unknown routes, unreadable bodies and unexpected
errors in its own shape (`statusCode`, `error` as the HTTP reason phrase, `message`, and a
`FST_ERR_*` `code`), and a `500` carried the error message, which for a failed query held the SQL
and its parameters, a password hash among them.
