# Database Schema Reference

This document describes the current PostgreSQL schema implemented in
`apps/api/src/db/schema.ts` and migrations in `apps/api/drizzle/*`.

## Lifecycle

- `npm run db:migrate` applies the pending migrations (Drizzle's migrator, which records them in
  `drizzle.__drizzle_migrations`).
- A migrated database is empty. `npm run world:bootstrap` makes it playable: today it fills
  `asteroid` up to `target_non_depleted_asteroids` non-depleted rows. It only adds what is
  missing, so it is safe to run again; each run replaces the asteroids depleted since the last.
- `npm run db:reset` drops the `public` and `drizzle` schemas, applies every migration and runs
  the world bootstrap. It prints the target first, refuses `NODE_ENV=production`, and refuses a
  host other than `localhost`, `127.0.0.1` or `::1` unless run as `npm run db:reset -- --force`.
  Until the first public deployment, a change may require it (roadmap section 3.8).
- Docker Compose runs the migration and the bootstrap as one-shot services before the API starts.

## Migrations

The schema in `apps/api/src/db/schema.ts` is the result of these migrations, applied in order:

| Migration                            | Change                                                                                                                                                                                                                      |
| ------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `0000_fair_shinobi_shaw.sql`         | Creates `auth_type` (`guest`, `local`) and the tables `players`, `sessions`, `stations`, `station_buildings`, `station_inventory`, `asteroid`, `mining_operations`, `factory_jobs`, `domain_events` and `simulation_locks`. |
| `0001_vivid_google_identity.sql`     | Adds `google` to `auth_type` and creates `player_identities`.                                                                                                                                                               |
| `0002_adorable_sheva_callister.sql`  | Creates `scanned_asteroids`.                                                                                                                                                                                                |
| `0003_fancy_blueprint_rename.sql`    | Renames `factory_jobs.recipe_key` to `blueprint_key`.                                                                                                                                                                       |
| `0004_stormy_mimic.sql`              | Adds `stations.building_layout` (`jsonb`), a temporary slot layout.                                                                                                                                                         |
| `0005_lumpy_lilandra.sql`            | Adds `station_buildings.slot_index`, fills it from `building_layout`, adds the slot index and check, and drops `stations.building_layout`.                                                                                  |
| `0006_restful_mining_operations.sql` | Adds the mining phase columns of `mining_operations` and their checks, and replaces the open-operation index with the active-mining index (section `mining_operations`).                                                    |
| `0007_naive_ma_gnuci.sql`            | Creates `journal_importance` and `player_journal_entries`.                                                                                                                                                                  |
| `0008_drop_simulation_locks.sql`     | Drops `simulation_locks`. The station lock is now a row lock on `stations` (section "Row locks").                                                                                                                           |

Slot position is stored on each building row, in `station_buildings.slot_index`. `stations` no
longer stores building placement.

## Foreign Keys

Every foreign key deletes the referencing rows with the referenced row (`ON DELETE CASCADE`), except
`mining_operations.asteroid_id`, which has no `ON DELETE` action: an asteroid that any mining
operation references, completed or not, cannot be deleted. Deleting a player therefore deletes
their station, sessions, identities, scans and journal entries, and everything that belongs to
the station. Logout deletes a guest player that has no email and no password this way.

## Row locks

Transactions that change a station serialize on its `stations` row, as decided in
[ADR-0003](adr/0003-station-settlement.md). The lock functions live in
`apps/api/src/db/row-locks.ts`, and a test fails if any other API source file contains a locking
clause.

- **Station lock.** `withStationLock(tx, stationId)` runs `SELECT ... FOR NO KEY UPDATE` on the
  station row and holds it until the transaction ends. It is the only way to take the station
  lock. The build, upgrade, mining launch and recall commands take it as their first lock, and the
  event processor takes it as the first statement of each handler's transaction. Two transactions
  for one station therefore run one after the other, and transactions for different stations run
  in parallel. A transaction that waits for the lock waits for the row; nothing fails and retries.
- **Why `FOR NO KEY UPDATE`.** It excludes a second holder and any `UPDATE` or `DELETE` of the
  row, but not the `FOR KEY SHARE` lock that PostgreSQL takes on the station row when a row that
  references it (an event, an inventory row, a journal entry) is inserted. Such an insert never
  waits for the station lock. `FOR UPDATE` would make it wait.
- **What it covers.** The station lock covers the rows the station owns: `station_buildings`,
  `station_inventory`, its `mining_operations`, its `domain_events` and its
  `player_journal_entries`. Commands and event handlers change these rows only while they hold
  the station lock. The exceptions are the creation of a station, which inserts its starting
  rows without the lock, and the deletion of a player, which removes everything by cascade. The database does not enforce the rule for inserts; the code and the
  concurrency tests do.
- **Lock order.** A transaction takes its locks in this order and never goes back up the list:
  the station row (at most one), that station's `domain_events` rows, `mining_operations` rows
  (`lockMiningOperationRow`), then `asteroid` rows (`lockAsteroidRow`). Operation and asteroid
  locks are `FOR NO KEY UPDATE` too, so inserting a row that references them does not wait. Rows
  covered by a lock the transaction already holds may be written at any point: a recall deletes
  the station's queued arrival event after it has locked the operation.
- **Asteroids.** The rig-arrived handler locks the asteroid before it checks whether another rig
  mines it, so two rigs that reach one asteroid together are handled one after the other, and the
  second turns around (`destination_occupied`). The mining-completed handler and a recall of a
  mining rig lock the asteroid before they take units from it.

## Enums

### `auth_type`

- `guest`: temporary account created with Start now
- `local`: account with email/password
- `google`: account linked/authenticated through Google

### `journal_importance`

- `info`: neutral player-facing event
- `important`: positive or notable player-facing event
- `warning`: blocked or problematic player-facing event

## Tables

### `players`

Purpose: player profile and auth mode.

Key constraints:

- Primary key: `id`
- Unique email when present (`email IS NOT NULL`)

| Column          | Type           | Description                      |
| --------------- | -------------- | -------------------------------- |
| `id`            | `uuid`         | Player id.                       |
| `display_name`  | `text`         | Display name.                    |
| `email`         | `text \| null` | Email for local/google accounts. |
| `password_hash` | `text \| null` | Password hash for local auth.    |
| `auth_type`     | `auth_type`    | `guest`, `local`, or `google`.   |
| `created_at`    | `timestamptz`  | Creation timestamp.              |
| `updated_at`    | `timestamptz`  | Last update timestamp.           |

### `player_identities`

Purpose: provider identity mapping (currently Google).

Key constraints:

- Primary key: `id`
- Foreign key: `player_id -> players.id`
- Unique provider identity: `(provider, provider_user_id)`
- Index: `player_id`

| Column             | Type           | Description                      |
| ------------------ | -------------- | -------------------------------- |
| `id`               | `uuid`         | Mapping id.                      |
| `player_id`        | `uuid`         | Linked player id.                |
| `provider`         | `text`         | Provider key (`google`).         |
| `provider_user_id` | `text`         | Stable provider user id (`sub`). |
| `email`            | `text \| null` | Last known provider email.       |
| `created_at`       | `timestamptz`  | Creation timestamp.              |
| `updated_at`       | `timestamptz`  | Last update timestamp.           |

### `stations`

Purpose: station aggregate root and world coordinates.

Key constraints:

- Primary key: `id`
- Foreign key: `player_id -> players.id`
- One station per player: unique `(player_id)`
- Coordinate index: `(x, y)`

| Column              | Type          | Description            |
| ------------------- | ------------- | ---------------------- |
| `id`                | `uuid`        | Station id.            |
| `player_id`         | `uuid`        | Owner player id.       |
| `x`                 | `integer`     | World X coordinate.    |
| `y`                 | `integer`     | World Y coordinate.    |
| `spawned_at`        | `timestamptz` | Spawn timestamp.       |
| `last_simulated_at` | `timestamptz` | Simulation cursor.     |
| `created_at`        | `timestamptz` | Creation timestamp.    |
| `updated_at`        | `timestamptz` | Last update timestamp. |

`last_simulated_at` holds the spawn time, then the latest `due_at` of a handled event; it becomes
the settle cursor in P1-07b. A new station gets the clock time as both `spawned_at` and
`last_simulated_at`. An event handler that changes the station sets it to
`greatest(last_simulated_at, due_at)` of its event, so it never decreases, even when an event is
processed late (`docs/architecture.md` section 4.10). `updated_at` follows the
same rule when a handler writes it.

### `station_buildings`

Purpose: buildings attached to a station.

Status inference:

- `upgrade_started_at IS NULL` -> `idle`
- `upgrade_started_at IS NOT NULL` -> `upgrading`

Key constraints:

- Primary key: `id`
- Foreign key: `station_id -> stations.id`
- Unique slot per station: `(station_id, slot_index)`
- Unique type per station: `(station_id, building_type)`
- Slot range check: `slot_index BETWEEN 1 AND 10`

| Column               | Type                  | Description                    |
| -------------------- | --------------------- | ------------------------------ |
| `id`                 | `uuid`                | Building row id.               |
| `station_id`         | `uuid`                | Owning station id.             |
| `slot_index`         | `integer`             | Occupied station slot (1..10). |
| `building_type`      | `text`                | Building type key.             |
| `level`              | `integer`             | Building level.                |
| `upgrade_started_at` | `timestamptz \| null` | Upgrade start timestamp.       |
| `created_at`         | `timestamptz`         | Creation timestamp.            |
| `updated_at`         | `timestamptz`         | Last update timestamp.         |

### `station_inventory`

Purpose: per-station inventory balances.

Key constraints:

- Primary key: `id`
- Foreign key: `station_id -> stations.id`
- Unique per resource per station: `(station_id, resource_key)`
- Non-negative amount check: `amount >= 0`

| Column         | Type            | Description            |
| -------------- | --------------- | ---------------------- |
| `id`           | `uuid`          | Inventory row id.      |
| `station_id`   | `uuid`          | Owning station id.     |
| `resource_key` | `text`          | Resource key.          |
| `amount`       | `numeric(20,4)` | Quantity.              |
| `created_at`   | `timestamptz`   | Creation timestamp.    |
| `updated_at`   | `timestamptz`   | Last update timestamp. |

### `asteroid`

Purpose: runtime asteroid entities in world space. Created by the world bootstrap
(`topUpAsteroidBelt`), never by a route. Mining lowers `remaining_units` and sets `is_depleted`
when it reaches zero.

Key constraints:

- Primary key: `id`
- Indexes: `(is_depleted, template_id)`, `(x, y)`
- Non-negative units check: `remaining_units >= 0`

| Column            | Type          | Description                  |
| ----------------- | ------------- | ---------------------------- |
| `id`              | `uuid`        | Asteroid id.                 |
| `template_id`     | `text`        | Template key from config.    |
| `x`               | `integer`     | World X coordinate.          |
| `y`               | `integer`     | World Y coordinate.          |
| `remaining_units` | `integer`     | Remaining extractable units. |
| `seed`            | `text`        | Generation seed.             |
| `spawned_at`      | `timestamptz` | Spawn timestamp.             |
| `is_depleted`     | `boolean`     | Depletion flag.              |
| `created_at`      | `timestamptz` | Creation timestamp.          |
| `updated_at`      | `timestamptz` | Last update timestamp.       |

### `scanned_asteroids`

Purpose: per-player asteroid scan snapshot. Written by `POST /v1/asteroids/:id/scan`, and
refreshed when the player's rig mines the asteroid (end of mining or recall while mining).

Key constraints:

- Primary key: `id`
- Foreign keys: `player_id -> players.id`, `asteroid_id -> asteroid.id`
- Unique latest snapshot key: `(player_id, asteroid_id)`
- Indexes: `player_id`, `asteroid_id`
- Non-negative units check: `remaining_units >= 0`

| Column            | Type          | Description                   |
| ----------------- | ------------- | ----------------------------- |
| `id`              | `uuid`        | Snapshot id.                  |
| `player_id`       | `uuid`        | Player id.                    |
| `asteroid_id`     | `uuid`        | Asteroid id.                  |
| `remaining_units` | `integer`     | Remaining units at scan time. |
| `scanned_at`      | `timestamptz` | Scan timestamp.               |
| `created_at`      | `timestamptz` | Creation timestamp.           |
| `updated_at`      | `timestamptz` | Last update timestamp.        |

### `mining_operations`

Purpose: one trip of a mining rig, from launch to its return to the station. Created by
`POST /v1/mining/operations` and changed by the recall route and the mining event handlers
(`docs/architecture.md` section 4.11).

Phases (`status`):

- `flying_to_destination`: the rig flies to the asteroid. The launch sets it.
- `mining`: the rig mines. Set when the rig arrives and the asteroid is free and not depleted.
- `returning`: the rig flies home. Set by a recall, by a full cargo or a depleted asteroid at the
  end of mining, and by an arrival at an occupied or depleted asteroid.

An operation is complete when `completed_at` is set; its `status` then stays `returning`. The
return handler sets it when the rig is home and credits the cargo to the station inventory. A
recall within 10 seconds of launch completes the operation at once, with no return trip.

Key constraints:

- Primary key: `id`
- Foreign keys: `station_id -> stations.id` (cascade), `asteroid_id -> asteroid.id` (no action)
- Indexes: `(station_id, completed_at)`, `(completed_at)`, `(due_at)`, `(status, completed_at)`
- One rig mining an asteroid at a time: unique `(asteroid_id)` where
  `completed_at IS NULL AND status = 'mining'` (`mining_operations_active_asteroid_mining_unique_idx`).
  Several rigs may fly to or from the same asteroid.
- Unique `idempotency_key` when present
- Checks: `cargo_capacity >= 0`, `quantity >= 0`, `quantity_target >= 0`,
  `quantity <= quantity_target`

| Column                                     | Type                  | Description                                                                                                |
| ------------------------------------------ | --------------------- | ---------------------------------------------------------------------------------------------------------- |
| `id`                                       | `uuid`                | Operation id.                                                                                              |
| `station_id`                               | `uuid`                | Station that sent the rig.                                                                                 |
| `asteroid_id`                              | `uuid`                | Target asteroid.                                                                                           |
| `status`                                   | `text`                | `flying_to_destination` (default), `mining` or `returning`. Not constrained by the database.               |
| `started_at`                               | `timestamptz`         | Launch time.                                                                                               |
| `phase_started_at`                         | `timestamptz`         | Start of the current phase. Also part of the payload and idempotency key of the phase's event.             |
| `phase_finish_at`                          | `timestamptz \| null` | Planned end of the current phase; the completion time once complete. Every phase the API starts sets it.   |
| `completed_at`                             | `timestamptz \| null` | Time the operation completed; `null` while it is active.                                                   |
| `due_at`                                   | `timestamptz \| null` | Due time of the operation's pending event (the phase end); `null` once complete.                           |
| `cargo_capacity`                           | `integer`             | Rig cargo in units, copied from the `mining_docks` rig config at launch. Default `0`.                      |
| `quantity`                                 | `integer`             | Units taken from the asteroid. Written at the end of mining or by a recall while mining; `0` before.       |
| `quantity_target`                          | `integer`             | Units the rig mines in this trip, `min(cargo_capacity, asteroid remaining units)` at arrival. Default `0`. |
| `estimated_asteroid_remaining_units`       | `integer \| null`     | The player's latest scan of the asteroid at launch, if any.                                                |
| `asteroid_remaining_units_at_mining_start` | `integer \| null`     | The asteroid's remaining units when mining started.                                                        |
| `rig_power`                                | `integer`             | Unused: no code reads or writes it, so it keeps its default `1`.                                           |
| `distance_multiplier`                      | `numeric(12,6)`       | Unused: no code reads or writes it, so it keeps its default `1`.                                           |
| `idempotency_key`                          | `text \| null`        | Unused: no code writes it.                                                                                 |
| `created_at`                               | `timestamptz`         | Creation timestamp.                                                                                        |
| `updated_at`                               | `timestamptz`         | Last update timestamp.                                                                                     |

### `factory_jobs`

Purpose: factory production job state. Reserved: no API code reads or writes it yet.

Key constraints:

- Primary key: `id`
- Foreign keys: `station_id -> stations.id`, `factory_building_id -> station_buildings.id`
- Indexes: `(station_id, completed_at)`, `(completed_at)`, `(due_at)`
- Unique `idempotency_key` when present
- Checks: `cycles_completed >= 0`, `target_cycles IS NULL OR target_cycles > 0`

| Column                | Type                  | Description                                                   |
| --------------------- | --------------------- | ------------------------------------------------------------- |
| `id`                  | `uuid`                | Job id.                                                       |
| `station_id`          | `uuid`                | Owning station id.                                            |
| `factory_building_id` | `uuid \| null`        | Building that runs the job.                                   |
| `blueprint_key`       | `text \| null`        | Blueprint key from config (named `recipe_key` before `0003`). |
| `selected_at`         | `timestamptz`         | Time the blueprint was selected.                              |
| `due_at`              | `timestamptz \| null` | Due time of the next cycle.                                   |
| `cycles_completed`    | `integer`             | Completed production cycles. Default `0`.                     |
| `target_cycles`       | `integer \| null`     | Cycles to run; `null` for no limit.                           |
| `completed_at`        | `timestamptz \| null` | Completion time.                                              |
| `idempotency_key`     | `text \| null`        | Idempotency key.                                              |
| `created_at`          | `timestamptz`         | Creation timestamp.                                           |
| `updated_at`          | `timestamptz`         | Last update timestamp.                                        |

### `domain_events`

Purpose: transient internal scheduler records for deferred domain-event processing. This table is
not the player-facing journal history.

Key constraints:

- Primary key: `id`
- Foreign key: `station_id -> stations.id` (nullable)
- Indexes: `(due_at, processed_at)`, `station_id`
- Unique `idempotency_key`

| Column            | Type                  | Description                                                                          |
| ----------------- | --------------------- | ------------------------------------------------------------------------------------ |
| `id`              | `uuid`                | Event id.                                                                            |
| `station_id`      | `uuid \| null`        | Station the event applies to. An event without one is logged and deleted.            |
| `event_type`      | `text`                | Versioned event type, such as `station.mining.rig.arrived.v1`.                       |
| `payload_json`    | `jsonb`               | Event payload. Default `{}`.                                                         |
| `idempotency_key` | `text`                | Unique key built from the change, the target row id and the start time of its phase. |
| `due_at`          | `timestamptz`         | Time at which the event applies.                                                     |
| `processed_at`    | `timestamptz \| null` | Never set: the processor only selects rows where it is `null`.                       |
| `created_at`      | `timestamptz`         | Creation timestamp.                                                                  |

Current runtime behavior:

- A row is inserted for each change that happens later. Commands insert the upgrade finalisation,
  the rig arrival and the rig return of a recall; the mining handlers insert the end of mining and
  the other rig returns.
- A row is processed only once its `due_at` is at or before the clock time.
- A handler runs with the row's `due_at` as its effective time, not the time it is processed, and
  dates what it writes with it.
- The processor reads the row's `station_id` without a lock, then opens the handler's
  transaction, takes the station lock (section "Row locks") and reads the row again. A row that is
  gone by then was deleted while the processor waited, and nothing runs.
- The handler deletes the row in the same transaction as its changes. A row with no station, an
  event type with no handler or an invalid payload is logged and deleted too.
- The agent only selects rows whose `event_type` has a registered handler. A row of any other type
  is never processed and stays in the table.
- A recall within 10 seconds of launch deletes the pending arrival row.

### `player_journal_entries`

Purpose: retained player-facing history of completed gameplay events.

Key constraints:

- Primary key: `id`
- Foreign keys: `player_id -> players.id`, `station_id -> stations.id`
- Indexes: `(player_id, occurred_at)`, `(station_id, occurred_at)`, `event_type`

| Column          | Type                 | Description                                           |
| --------------- | -------------------- | ----------------------------------------------------- |
| `id`            | `uuid`               | Journal entry id.                                     |
| `player_id`     | `uuid`               | Owning player id.                                     |
| `station_id`    | `uuid \| null`       | Related station id when applicable.                   |
| `event_type`    | `text`               | Stable event family key for future filtering.         |
| `importance`    | `journal_importance` | `info`, `important`, or `warning`.                    |
| `description`   | `text`               | Player-facing event text shown in the journal.        |
| `occurred_at`   | `timestamptz`        | Due time of the writing event; newest-first order.    |
| `metadata_json` | `jsonb`              | Structured event context reserved for future filters. |
| `created_at`    | `timestamptz`        | Insert timestamp.                                     |

### `sessions`

Purpose: server-side auth sessions.

Key constraints:

- Primary key: `id`
- Foreign key: `player_id -> players.id`
- Unique `session_token`
- Indexes: `player_id`, `(expires_at, revoked_at)`

| Column          | Type                  | Description                                                                |
| --------------- | --------------------- | -------------------------------------------------------------------------- |
| `id`            | `uuid`                | Session id.                                                                |
| `player_id`     | `uuid`                | Signed-in player.                                                          |
| `session_token` | `text`                | Random token (32 bytes, base64url) that the signed session cookie carries. |
| `created_at`    | `timestamptz`         | Creation timestamp.                                                        |
| `expires_at`    | `timestamptz`         | Creation time plus 30 days. An expired session is not accepted.            |
| `revoked_at`    | `timestamptz \| null` | Logout time. A revoked session is not accepted.                            |
| `last_seen_at`  | `timestamptz \| null` | Time of the last request that resolved this session.                       |
