# Database Schema Reference

This document describes the current PostgreSQL schema implemented in
`apps/api/src/db/schema.ts` and migrations in `apps/api/drizzle/*`.

## Diagrams

The overview shows all 36 tables and every reference between them. An arrow goes from the table
that holds the foreign key to the table it references. The diagrams after it show one area each.

In the area diagrams:

- Only key columns are drawn: `PK` primary key, `FK` foreign key, `UK` unique on its own
  (`players.email` only when present). Two `PK` rows in one table are one composite key. Section
  "Tables" lists every column, and the unique keys that span several columns.
- A box without columns is a table of another area.
- The label of a line is the foreign key. At the referenced table, two bars mean the key is always
  set, and a bar with a circle means it can be `null`. At the other end, a crow's foot means any
  number of rows, and a bar with a circle means at most one.
- `trade_trip_lines` references `trade_trips` a second time, through
  `(trip_id, contract_week_id)`; only the `trip_id` line is drawn.

A change that adds or removes a table or a key updates its area here, and the overview when a table
or a reference changes.

### Overview

```mermaid
flowchart LR
  subgraph area1["Players"]
    players
    player_identities
    sessions
    password_reset_tokens
    idempotency_keys
    player_connection_days
    player_journal_entries
    chat_messages
    chat_standings
  end
  subgraph area2["Station"]
    stations
    station_buildings
    station_inventory
    factory_jobs
    station_conditions
    station_net_worth
    domain_events
  end
  subgraph area3["Mining"]
    asteroid
    scanned_asteroids
    mining_operations
  end
  subgraph area4["Credits, hubs and trade"]
    accounts
    ledger_entries
    hubs
    hub_commodities
    hub_trades
    trade_trips
    trade_trip_lines
    help_requests
  end
  subgraph area5["Contracts"]
    contract_weeks
    contracts
    contract_contributions
  end
  subgraph area6["Bot players"]
    bot_players
    bot_sessions
    bot_ai_calls
    bot_actions
  end
  subgraph area7["Store"]
    shop_offers
    daily_gifts
    purchases
    vip_subscriptions
  end
  accounts --> players
  accounts --> hubs
  bot_actions --> bot_sessions
  bot_ai_calls --> bot_sessions
  bot_players --> players
  bot_sessions --> bot_players
  chat_messages --> players
  chat_standings --> players
  contract_contributions --> contracts
  contract_contributions --> players
  contracts --> contract_weeks
  contracts --> hubs
  daily_gifts --> players
  domain_events --> stations
  factory_jobs --> stations
  factory_jobs --> station_buildings
  hub_commodities --> hubs
  hub_trades --> hub_commodities
  idempotency_keys --> players
  ledger_entries --> accounts
  mining_operations --> stations
  mining_operations --> asteroid
  password_reset_tokens --> players
  player_connection_days --> players
  player_identities --> players
  player_journal_entries --> players
  player_journal_entries --> stations
  purchases --> players
  scanned_asteroids --> players
  scanned_asteroids --> asteroid
  sessions --> players
  shop_offers --> players
  station_buildings --> stations
  station_conditions --> stations
  station_conditions --> station_buildings
  station_inventory --> stations
  station_net_worth --> stations
  station_net_worth --> players
  stations --> players
  trade_trip_lines --> trade_trips
  trade_trip_lines --> contracts
  trade_trips --> stations
  trade_trips --> hubs
  trade_trips --> contract_weeks
  vip_subscriptions --> players
  vip_subscriptions --> purchases
```

### Players

```mermaid
erDiagram
  players {
    uuid id PK
    text email UK
  }
  player_identities {
    uuid id PK
    uuid player_id FK
  }
  sessions {
    uuid id PK
    uuid player_id FK
    text session_token UK
  }
  password_reset_tokens {
    uuid id PK
    uuid player_id FK
    text token_hash UK
  }
  idempotency_keys {
    uuid player_id PK, FK
    text key PK
  }
  player_connection_days {
    uuid player_id PK, FK
    date day PK
  }
  player_journal_entries {
    uuid id PK
    uuid player_id FK
    uuid station_id FK
  }
  chat_messages {
    bigint id PK
    uuid player_id FK
  }
  chat_standings {
    uuid player_id PK, FK
  }
  players |o--o{ chat_messages : "player_id"
  players ||--o| chat_standings : "player_id"
  players ||--o{ idempotency_keys : "player_id"
  players ||--o{ password_reset_tokens : "player_id"
  players ||--o{ player_connection_days : "player_id"
  players ||--o{ player_identities : "player_id"
  players ||--o{ player_journal_entries : "player_id"
  stations |o--o{ player_journal_entries : "station_id"
  players ||--o{ sessions : "player_id"
```

### Station

```mermaid
erDiagram
  stations {
    uuid id PK
    uuid player_id FK, UK
  }
  station_buildings {
    uuid id PK
    uuid station_id FK
  }
  station_inventory {
    uuid id PK
    uuid station_id FK
  }
  factory_jobs {
    uuid id PK
    uuid station_id FK
    uuid factory_building_id FK, UK
  }
  station_conditions {
    uuid id PK
    uuid station_id FK
    uuid building_id FK
  }
  station_net_worth {
    uuid station_id PK, FK
    uuid player_id FK, UK
  }
  domain_events {
    uuid id PK
    uuid station_id FK
    text idempotency_key UK
  }
  stations |o--o{ domain_events : "station_id"
  stations ||--o{ factory_jobs : "station_id"
  station_buildings ||--o| factory_jobs : "factory_building_id"
  stations ||--o{ station_buildings : "station_id"
  stations ||--o{ station_conditions : "station_id"
  station_buildings |o--o{ station_conditions : "building_id"
  stations ||--o{ station_inventory : "station_id"
  stations ||--o| station_net_worth : "station_id"
  players ||--o| station_net_worth : "player_id"
  players ||--o| stations : "player_id"
```

### Mining

```mermaid
erDiagram
  asteroid {
    uuid id PK
  }
  scanned_asteroids {
    uuid id PK
    uuid player_id FK
    uuid asteroid_id FK
  }
  mining_operations {
    uuid id PK
    uuid station_id FK
    uuid asteroid_id FK
  }
  stations ||--o{ mining_operations : "station_id"
  asteroid ||--o{ mining_operations : "asteroid_id"
  players ||--o{ scanned_asteroids : "player_id"
  asteroid ||--o{ scanned_asteroids : "asteroid_id"
```

### Credits, hubs and trade

```mermaid
erDiagram
  accounts {
    uuid id PK
    uuid player_id FK
    text hub_id FK
  }
  ledger_entries {
    bigint id PK
    uuid account_id FK
  }
  hubs {
    text id PK
  }
  hub_commodities {
    text hub_id PK, FK
    text resource_id PK
  }
  hub_trades {
    bigint id PK
    text hub_id FK
    text resource_id FK
  }
  trade_trips {
    uuid id PK
    uuid station_id FK
    text hub_id FK
    uuid contract_week_id FK
    uuid help_request_id FK
  }
  help_requests {
    uuid id PK
    uuid player_id FK
    uuid sender_player_id FK
  }
  trade_trip_lines {
    uuid trip_id PK, FK
    text resource_id PK
    uuid contract_id FK
    uuid contract_week_id FK
  }
  players |o--o{ accounts : "player_id"
  hubs |o--o{ accounts : "hub_id"
  hubs ||--o{ hub_commodities : "hub_id"
  hub_commodities ||--o{ hub_trades : "hub_id, resource_id"
  accounts ||--o{ ledger_entries : "account_id"
  trade_trips ||--o{ trade_trip_lines : "trip_id"
  contracts |o--o{ trade_trip_lines : "contract_id, contract_week_id"
  stations ||--o{ trade_trips : "station_id"
  hubs |o--o{ trade_trips : "hub_id"
  contract_weeks |o--o{ trade_trips : "contract_week_id"
  help_requests |o--o| trade_trips : "help_request_id"
  players |o--o{ help_requests : "player_id, sender_player_id"
```

### Contracts

```mermaid
erDiagram
  contract_weeks {
    uuid id PK
    timestamptz opens_at UK
  }
  contracts {
    uuid id PK
    uuid contract_week_id FK
    text hub_id FK
  }
  contract_contributions {
    uuid contract_id FK
    uuid player_id FK
  }
  contracts ||--o{ contract_contributions : "contract_id"
  players |o--o{ contract_contributions : "player_id"
  contract_weeks ||--o{ contracts : "contract_week_id"
  hubs ||--o{ contracts : "hub_id"
```

### Bot players

```mermaid
erDiagram
  bot_players {
    uuid player_id PK, FK
  }
  bot_sessions {
    uuid id PK
    uuid player_id FK
  }
  bot_ai_calls {
    bigint id PK
    uuid session_id FK
  }
  bot_actions {
    bigint id PK
    uuid session_id FK
  }
  bot_sessions ||--o{ bot_actions : "session_id"
  bot_sessions ||--o{ bot_ai_calls : "session_id"
  players ||--o| bot_players : "player_id"
  bot_players ||--o{ bot_sessions : "player_id"
```

### Store

```mermaid
erDiagram
  shop_offers {
    uuid player_id PK, FK
    text deal_id PK
  }
  purchases {
    uuid id PK
    uuid player_id FK
    text checkout_session_id UK
  }
  vip_subscriptions {
    uuid id PK
    uuid player_id FK
    uuid purchase_id UK, FK
    text subscription_id UK
  }
  daily_gifts {
    uuid player_id PK, FK
  }
  players |o--o{ purchases : "player_id"
  players ||--o| daily_gifts : "player_id"
  players ||--o{ shop_offers : "player_id"
  players |o--o{ vip_subscriptions : "player_id"
  purchases ||--o| vip_subscriptions : "purchase_id"
```

## Lifecycle

- `npm run db:migrate` applies the pending migrations (Drizzle's migrator, which records them in
  `drizzle.__drizzle_migrations`).
- A migrated database is empty. `npm run world:bootstrap` makes it playable: today it fills
  `asteroid` up to `target_non_depleted_asteroids` non-depleted rows, creates the repeating row of
  the world-scoped event that tops the belt up during play, creates the `treasury` row of
  `accounts`, which pays every new player's starting grant, creates the hubs of
  `gameconfig/hubs.json` (`hubs`, one `hub` row of `accounts` each, and `hub_commodities` at
  `target_stock`), creates the `contract` row of `accounts` of each issuing hub of
  `gameconfig/contracts.json`, the contract week of the current time with its contract, and the
  row of the world-scoped event that opens the next week, creates the row of the world-scoped
  event that deletes old `idempotency_keys`, and creates the rows of the world-scoped events that
  delete abandoned guests, old chat messages and old rows (`world.old_rows.cleanup.v1`). Last, it counts the row of `station_net_worth` of every station again
  from the station's stored rows at the config's values, creating the rows that are missing
  (section `station_net_worth`). It only adds what is missing, so it is safe to run
  again; each run replaces the asteroids depleted since the last top-up. It never changes a hub
  stock: when the configured
  parameters of a hub commodity changed, it stores the new ones and writes a `retune` row to
  `hub_trades` (section `hub_commodities`). Before it has run, creating a player fails.
- `npm run db:reset` drops the `public` and `drizzle` schemas, applies every migration and runs
  the world bootstrap. It prints the target first, refuses `NODE_ENV=production`, and refuses a
  host other than `localhost`, `127.0.0.1` or `::1` unless run as `npm run db:reset -- --force`.
  It is a development command, and no change may require it any more: from roadmap item `P8-07`
  on, every migration preserves player data and keeps the previous release working
  ([`docs/deployment.md`](deployment.md), "Migrations preserve player data"; roadmap section 3.8,
  ADR-0004). The migrations listed below that say "No wipe is needed" predate that rule.
- Every migration still applies on a database that holds rows of the previous schema. A migration
  that converts existing rows is tested on rows seeded in the schema before it
  (`src/db/migrations.test.ts`, which stops there with `migrateUpTo` from
  `src/test/migrationTesting.ts`).
- Docker Compose runs the migration and the bootstrap as one-shot services before the API starts,
  in the local stack and in the production stack, where they run on every release
  ([`docs/deployment.md`](deployment.md), "What runs on every release").

## Migrations

The schema in `apps/api/src/db/schema.ts` is the result of these migrations, applied in order:

| Migration                               | Change                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| --------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `0000_fair_shinobi_shaw.sql`            | Creates `auth_type` (`guest`, `local`) and the tables `players`, `sessions`, `stations`, `station_buildings`, `station_inventory`, `asteroid`, `mining_operations`, `factory_jobs`, `domain_events` and `simulation_locks`.                                                                                                                                                                                                                                                                                                                                                                 |
| `0001_vivid_google_identity.sql`        | Adds `google` to `auth_type` and creates `player_identities`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `0002_adorable_sheva_callister.sql`     | Creates `scanned_asteroids`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| `0003_fancy_blueprint_rename.sql`       | Renames `factory_jobs.recipe_key` to `blueprint_key`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| `0004_stormy_mimic.sql`                 | Adds `stations.building_layout` (`jsonb`), a temporary slot layout.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| `0005_lumpy_lilandra.sql`               | Adds `station_buildings.slot_index`, fills it from `building_layout`, adds the slot index and check, and drops `stations.building_layout`.                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| `0006_restful_mining_operations.sql`    | Adds the mining phase columns of `mining_operations` and their checks, and replaces the open-operation index with the active-mining index (section `mining_operations`).                                                                                                                                                                                                                                                                                                                                                                                                                    |
| `0007_naive_ma_gnuci.sql`               | Creates `journal_importance` and `player_journal_entries`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| `0008_drop_simulation_locks.sql`        | Drops `simulation_locks`. The station lock is now a row lock on `stations` (section "Row locks").                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| `0009_event_scheduler_hardening.sql`    | Creates `domain_event_scope_type` (`station`, `world`) and adds the scope and retry columns of `domain_events` (section `domain_events`). Existing rows take their scope from `station_id`. Replaces the `(due_at, processed_at)` index with the pending-attempt index.                                                                                                                                                                                                                                                                                                                     |
| `0010_integer_quantities.sql`           | Turns `station_inventory.amount` into a `bigint` of whole units (ADR-0004) and adds `consumption_remainder` and the two checks of section `station_inventory`. Existing amounts are truncated to whole units and lowered to `9007199254740991` if above it; every remainder starts at 0. No wipe is needed.                                                                                                                                                                                                                                                                                 |
| `0011_wallet_ledger.sql`                | Creates `account_kind`, `ledger_entry_kind`, `accounts` and `ledger_entries` ([ADR-0008](adr/0008-currency-and-ledger.md)), with the triggers `ledger_entries_append_only` and `ledger_entries_balanced_transaction` and their functions. Existing players get no wallet (roadmap section 3.8): the wallet routes answer `404 wallet_not_found` for them. No wipe is needed; a database that should give every player a wallet is reset with `npm run db:reset`.                                                                                                                            |
| `0012_hub_state.sql`                    | Creates `hub_trade_kind`, `hubs`, `hub_commodities` and `hub_trades` ([ADR-0009](adr/0009-hub-markets.md)), and adds `accounts.hub_id` with the index `accounts_hub_kind_unique_idx` and the check `accounts_hub_account_has_hub_chk`. Existing accounts are a treasury and player accounts, which keep `hub_id` null. No wipe is needed: the next run of the world bootstrap creates the hubs.                                                                                                                                                                                             |
| `0013_idempotency_keys.sql`             | Creates `idempotency_keys` (section `idempotency_keys`). No wipe is needed. The cleanup event is created by the next `npm run world:bootstrap`; until then no key is deleted.                                                                                                                                                                                                                                                                                                                                                                                                               |
| `0014_building_lifecycle.sql`           | Creates `building_status` and adds `station_buildings.status` and `finish_at` with the checks `station_buildings_level_status_chk` and `station_buildings_timer_status_chk` (section `station_buildings`). Existing rows are filled from `upgrade_started_at`: a row without one is `idle`, and a row with one is `upgrading` and finishes 60 seconds after it, the fixed duration every upgrade had until then. No wipe is needed.                                                                                                                                                         |
| `0015_factory_job_persistence.sql`      | Creates `factory_job_status` and `factory_blocked_reason`, and reshapes `factory_jobs` for [ADR-0006](adr/0006-factory-jobs.md) (section `factory_jobs`): adds the job columns and their checks, makes `factory_building_id` and `blueprint_key` required, allows one job per building, and drops `selected_at`, `due_at`, `completed_at`, `idempotency_key` and their indexes. It first deletes every existing row: no code ever wrote the table, and a row of the old shape has no status. No wipe is needed.                                                                             |
| `0016_mining_reservation.sql`           | Fixes the mining haul at launch ([ADR-0010](adr/0010-mining-reservation.md)): adds `mining_operations.travel_ms` and `asteroid_remaining_units_at_launch`, drops `asteroid_remaining_units_at_mining_start` and the one-miner index `mining_operations_active_asteroid_mining_unique_idx`. Active operations reserve their units now: the rig in phase `mining` first, then the rigs flying out in launch order, and `travel_ms` is read back from the phase times. No wipe is needed.                                                                                                      |
| `0017_mining_settle.sql`                | Mining joins the station simulation (roadmap item `P5-09`): adds `mining_operations.return_reason` with its check, copied from the payload of each queued `station.mining.rig.returned.v1` event of a rig flying home, and the partial index `mining_operations_active_asteroid_idx` on `asteroid_id` of the active operations, which the map reads. The queued mining events stay; their handler only settles the station.                                                                                                                                                                 |
| `0018_trade_trips.sql`                  | Creates `trade_trip_phase`, `trade_side`, `trade_trips` and `trade_trip_lines` ([ADR-0009](adr/0009-hub-markets.md), section 5; sections `trade_trips` and `trade_trip_lines`). No wipe is needed: no trip exists before the trip commit of roadmap item `P6-05`.                                                                                                                                                                                                                                                                                                                           |
| `0019_mining_rate.sql`                  | Fixes the mining rate of an operation at launch (roadmap item `P5-02`): adds `mining_operations.mining_rate_units_per_min` with its check, `60` for existing rows (the rate the code applied to them), and drops the unused `rig_power`, `distance_multiplier` and `idempotency_key` with its index. No wipe is needed.                                                                                                                                                                                                                                                                     |
| `0020_trade_trips_station_launched.sql` | Adds the index `trade_trips_station_launched_idx` on `trade_trips (station_id, launched_at, id)` for the trip list of `GET /v1/trade/trips` (roadmap item `P6-05`). No wipe is needed.                                                                                                                                                                                                                                                                                                                                                                                                      |
| `0021_hub_trades_retune.sql`            | Adds the partial index `hub_trades_hub_resource_retune_idx` on `hub_trades (hub_id, resource_id, occurred_at, id)` where `kind = 'retune'`, with which the price history and the 24-hour market statistics find the first `retune` of a commodity (roadmap item `P6-08`). No wipe is needed.                                                                                                                                                                                                                                                                                                |
| `0022_contract_weeks.sql`               | Creates `contract_weeks`, `contracts`, `contract_contributions` and `player_connection_days`, and adds `players.last_seen_at` ([ADR-0011](adr/0011-delivery-contracts.md); roadmap item `P6-16`). Existing players start with no last connection and no connection day: their next authenticated request records them. No wipe is needed: the next run of the world bootstrap creates the contract accounts and the current week.                                                                                                                                                           |
| `0023_delivery_trips.sql`               | Delivery trips to the Aldrin Cycler join the trip tables ([ADR-0011](adr/0011-delivery-contracts.md), section 7; roadmap item `P6-17`): adds `deliver` to `trade_side`, makes `trade_trips.hub_id` nullable, adds `trade_trips.contract_week_id`, `meet_x` and `meet_y` with the checks `trade_trips_destination_chk` and `trade_trips_meeting_point_chk`, relaxes `trade_trips_legs_chk` for trips to the cycler, and adds `trade_trip_lines.contract_id` with the check `trade_trip_lines_contract_chk`. Existing trips go to a hub and keep their rows unchanged. No wipe is needed.     |
| `0024_delivery_line_contract_week.sql`  | Adds `trade_trip_lines.contract_week_id` with the check `trade_trip_lines_contract_week_chk` and the unique indexes `trade_trips_id_contract_week_unique_idx` and `contracts_id_contract_week_unique_idx`, and replaces the foreign key of `trade_trip_lines.contract_id` with the composite foreign keys `trade_trip_lines_trip_week_fk` and `trade_trip_lines_contract_week_fk`, so that a delivery line's contract belongs to its trip's contract week (roadmap item `P6-18`). An existing delivery line takes the week of its trip. No wipe is needed.                                  |
| `0025_station_conditions.sql`           | Creates `station_condition_kind` and `station_conditions` (section `station_conditions`; roadmap item `P4-07`), and opens a record for every factory job already `blocked`, dated at the earlier of its `updated_at` and the station's `last_simulated_at`, so the job is not warned about twice. A station already throttled, over capacity or dry writes its warning at the next instant that its settle runs. No wipe is needed.                                                                                                                                                         |
| `0026_away_summary.sql`                 | Adds `players.away_since`, the start of the absence whose "While you were away" summary waits (roadmap item `P8-02`). Existing players start with none: their next return after an absence sets it. No wipe is needed.                                                                                                                                                                                                                                                                                                                                                                      |
| `0027_station_net_worth.sql`            | Creates `station_net_worth`, the stored net worth of each station that the net worth leaderboard ranks ([ADR-0012](adr/0012-net-worth-leaderboard.md), sections 4 to 6; section `station_net_worth`), with the board index `station_net_worth_board_idx`. It creates no row: the value needs the config, so the world bootstrap that runs after the migrations on every release counts a row for every existing station. The previous release does not read the table. No wipe is needed.                                                                                                   |
| `0028_chat_messages.sql`                | Creates `chat_messages`, the messages of the world chat (section `chat_messages`). No wipe is needed. The cleanup event is created by the next `npm run world:bootstrap`.                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `0029_bot_players.sql`                  | Creates `bot_status`, `bot_session_status`, `bot_players`, `bot_sessions`, `bot_ai_calls` and `bot_actions` ([ADR-0015](adr/0015-bot-players.md); section `bot_players`). No existing table changes, and no existing player becomes a bot. No wipe is needed.                                                                                                                                                                                                                                                                                                                               |
| `0030_bot_characters.sql`               | Adds `bot_players.character`, empty for the bots that exist: the model writes it at the start of their next session. No wipe is needed.                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| `0031_chat_standings.sql`               | Creates `chat_standings`, the pace limit and the bans of each player in the world chat (section `chat_standings`). It creates no row: a player gets one with their next message, and nobody starts banned. The previous release does not read the table. No wipe is needed.                                                                                                                                                                                                                                                                                                                 |
| `0032_drop_unused_columns.sql`          | Drops what no code reads: `asteroid.seed` and `asteroid.spawned_at`, `domain_events.processed_at`, `mining_operations.due_at`, `sessions.last_seen_at`, and five unused indexes of `mining_operations`, `player_journal_entries` and `scanned_asteroids`. No row changes otherwise. The previous release cannot run on this schema, which is accepted because no server is deployed yet.                                                                                                                                                                                                    |
| `0033_retention_indexes.sql`            | Adds the indexes of the hourly cleanup of old rows (`asteroid_depleted_updated_idx`, `mining_operations_asteroid_idx`, `player_journal_entries_occurred_idx`, `sessions_revoked_idx`) and `player_journal_entries_player_type_occurred_idx` for the objectives. Changes no row.                                                                                                                                                                                                                                                                                                             |
| `0035_asteroid_drift.sql`               | Adds `asteroid.drift_x` and `asteroid.drift_y`, `0` for the asteroids that exist, which so stand still until they are mined out, and drops `asteroid_x_y_idx`, since no query filters by the start position. No wipe is needed.                                                                                                                                                                                                                                                                                                                                                             |
| `0036_shop.sql`                         | Creates `shop_offers`, `purchases` and `purchase_status`, and adds `stations.vip_until` and the ledger kind `shop_grant` ([ADR-0016](adr/0016-store-and-vip.md))                                                                                                                                                                                                                                                                                                                                                                                                                            |
| `0037_shop_vip.sql`                     | Creates `vip_subscriptions`, adds `stations.waiting_builds` and `stations.waiting_trips`, and renames `purchases.deal_id` and `deal_name` to `product_id` and `product_name`                                                                                                                                                                                                                                                                                                                                                                                                                |
| `0038_password_reset_tokens.sql`        | Creates `password_reset_tokens`. Changes no row.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| `0039_purchase_delivery_request.sql`    | Adds `purchases.delivery_requested_at`, `null` for the purchases that exist                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| `0040_daily_gift.sql`                   | Creates `daily_gifts` and adds the ledger kind `daily_gift` ([ADR-0016](adr/0016-store-and-vip.md)). Changes no row.                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| `0041_movable_buildings.sql`            | Replaces the unique index `station_buildings_station_slot_unique_idx` with the constraint `station_buildings_station_slot_unique`, checked at the commit, so that two buildings can swap their slots. Changes no row, and the previous release works with it.                                                                                                                                                                                                                                                                                                                               |
| `0042_map_ship_changes.sql`             | Adds the partial index `mining_operations_completed_idx` on `completed_at` of the completed operations, for the changes that `GET /v1/map/ships` sends. No row changes.                                                                                                                                                                                                                                                                                                                                                                                                                     |
| `0043_app_stores.sql`                   | Creates `shop_store`, and adds `purchases.store`, `store_transaction_id` and `is_test`, and `vip_subscriptions.store` ([ADR-0019](adr/0019-app-store-purchases.md)). Existing rows are of the `web`.                                                                                                                                                                                                                                                                                                                                                                                        |
| `0044_chat_reports_and_blocks.sql`      | Creates `chat_blocks` and `chat_reports`, adds `chat_standings.suspended_at` and `suspended_until`, and drops the foreign key of `chat_messages.player_id`, which now stays when the player is deleted. Changes no row, and the previous release works with it.                                                                                                                                                                                                                                                                                                                             |
| `0045_apple_sign_in.sql`                | Adds `apple` to `auth_type`. Changes no row.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| `0046_station_courses.sql`              | Adds the course columns of `stations`, makes `x` and `y` `double precision` and drops the coordinate index, which no query needs any more. The previous release works with it.                                                                                                                                                                                                                                                                                                                                                                                                              |
| `0047_bot_characters_rewrite.sql`       | Empties `bot_players.character`: the model writes a new one, without a backstory, at the start of each bot's next session. Turns `chats` on for a fifth of the bots that did not chat. The previous release works with it.                                                                                                                                                                                                                                                                                                                                                                  |
| `0048_analytics.sql`                    | Creates the `analytics_*` tables and the schema `analytics` with the views of the dashboards ([ADR-0021](adr/0021-analytics-in-the-database.md)). Changes no row: the first hourly capture adds the players, trades and milestones that exist. The previous release works with it.                                                                                                                                                                                                                                                                                                          |
| `0049_reputation.sql`                   | Adds `mars_reputation`, `moon_reputation`, `reputation_score` and the generated `score` to `station_net_worth`, whose board index is now on `score`, and `contract_contributions.reputation_bonus` with an index on `player_id` ([ADR-0022](adr/0022-one-contract-a-week-and-reputation.md)). The world bootstrap then counts the reputation of past deliveries. The previous release works with this schema, but adds no points and would open a week with two contracts and no bonus, so do not deploy across Monday 00:00 UTC; the bootstrap of the new release counts the points again. |
| `0050_reputation_bonus_in_credits.sql`  | Sets each stored `contract_contributions.reputation_bonus` to half of what the units paid, as a point of reputation is now a credit paid and no longer a unit. The world bootstrap counts the reputations again. Do not deploy across Monday 00:00 UTC: the previous release would store the bonuses of the week in units.                                                                                                                                                                                                                                                                  |
| `0051_help_requests.sql`                | Creates `help_requests`, adds `trade_trips.help_request_id`, the trip side `help` and `station_net_worth.belt_reputation`, and widens the checks of trips to a third destination ([ADR-0023](adr/0023-help-crates.md)). Changes no row. The previous release works with it until a help crate is sent: it cannot read such a trip. Before a rollback, delete the `trade_trips` with a `help_request_id`.                                                                                                                                                                                    |
| `0052_purchase_language.sql`            | Adds `purchases.language`, the language of the confirmation email ([ADR-0024](adr/0024-languages-and-prerendered-pages.md)). `null` for the purchases that exist, whose email is in English.                                                                                                                                                                                                                                                                                                                                                                                                |

Slot position is stored on each building row, in `station_buildings.slot_index`. `stations` no
longer stores building placement.

## Foreign Keys

Every foreign key deletes the referencing rows with the referenced row (`ON DELETE CASCADE`), except
these:

- `mining_operations.asteroid_id` has no `ON DELETE` action: an asteroid that any mining operation
  references, completed or not, cannot be deleted.
- `ledger_entries.account_id` has no `ON DELETE` action: an account that has entries cannot be
  deleted, since the ledger is append-only.
- `hub_commodities.hub_id`, `hub_trades (hub_id, resource_id)`, `accounts.hub_id`,
  `trade_trips.hub_id` and `contracts.hub_id` have no `ON DELETE` action: a hub and a hub commodity are never deleted (the world bootstrap keeps a hub
  or a commodity that left the config), and the history and the ledger that reference them stay
  whole.
- `contracts.contract_week_id`, `contract_contributions.contract_id`,
  `trade_trips.contract_week_id` and `trade_trip_lines (contract_id, contract_week_id)` have no
  `ON DELETE` action:
  contract weeks, contracts and contributions are never deleted, so the leaderboard of every
  past week stays readable (ADR-0011, section 8).
- `help_requests.player_id` and `help_requests.sender_player_id` are `ON DELETE SET NULL`: the trip and
  the reputation of the other player stay. `trade_trips.help_request_id` has no `ON DELETE` action: a
  request that was answered is never deleted.
- `contract_contributions.player_id` is `ON DELETE SET NULL`: a deleted player's contributions stay,
  so the contributions of a contract still sum to its `committed_units`.
- `chat_messages.player_id` is `ON DELETE SET NULL`: the chat messages of a guest that logs out or is
  cleaned up stay, under the name stored with them, until the chat cleanup deletes them. A player who
  deletes their account takes their messages with them (below).
- `purchases.player_id` and `vip_subscriptions.player_id` are `ON DELETE SET NULL`: they are records
  of payments, so they stay without their player. `vip_subscriptions.purchase_id` has no `ON DELETE`
  action: a purchase is never deleted.
- `accounts.player_id` is `ON DELETE SET NULL`: a deleted player's wallet and transit account stay,
  with their balance and entries, so every ledger transaction still sums to zero. Their balance is
  still part of the money supply, and the ledger refuses any movement on an account without an
  owner.

- The `analytics_*` tables have no foreign key: they outlive the player (section "Analytics").

Deleting a player therefore deletes their station, sessions, password reset tokens, identities, scans, journal entries,
idempotency keys, connection days and chat standing, and everything that belongs to the station, and keeps their
accounts, their contract contributions, their chat messages, their purchases and their VIP subscriptions. Logout deletes a
guest player that has no email, no password and no linked identity this way
(`guestWithoutCredentialsCondition`, `apps/api/src/services/session.service.ts`), in a transaction
that takes the station lock first (see "Row locks"). The world-scoped event
`world.guests.cleanup.v1` deletes the same way, each in a transaction of its own, every abandoned
guest: such a guest, none of whose sessions is live (each is revoked or expired), created at
least a day before the event's `due_at` (`abandonedGuestCondition`,
`apps/api/src/services/guest-cleanup.service.ts`).

A player can also delete their account (`deleteAccount`,
`apps/api/src/services/account-deletion.service.ts`), in a transaction that deletes their chat
messages too. What stays then holds no name, email or identity: the accounts of the ledger, the
contributions, and the records of payments with the provider's ids.

## Row locks

Transactions that change a station serialize on its `stations` row, as decided in
[ADR-0003](adr/0003-station-settlement.md). The lock functions live in
`apps/api/src/db/row-locks.ts`, and a test fails if any other API source file contains a locking
clause.

- **Station lock.** `withStationLock(tx, stationId)` runs `SELECT ... FOR NO KEY UPDATE` on the
  station row and holds it until the transaction ends. It is the only way to take the station
  lock. The settle sequence takes it as its first lock (step 1 of ADR-0003, through the
  `StationTransactions` port), so every read of `GET /v1/station` and `GET /v1/wallet` and every
  build, upgrade, cancel, mining launch and recall takes it first. The deletion of a guest at logout takes
  it before it deletes the player's row and, with it, the station. The event processor takes it as
  the first statement of the transaction of each station-scoped event. Two transactions
  for one station therefore run one after the other, and transactions for different stations run
  in parallel. A transaction that waits for the lock waits for the row; nothing fails and retries.
- **Why `FOR NO KEY UPDATE`.** It excludes a second holder and any `UPDATE` or `DELETE` of the
  row, but not the `FOR KEY SHARE` lock that PostgreSQL takes on the station row when a row that
  references it (an event, an inventory row, a journal entry) is inserted. Such an insert never
  waits for the station lock. `FOR UPDATE` would make it wait.
- **What it covers.** The station lock covers the rows the station owns: `station_buildings`,
  `station_inventory`, its `factory_jobs`, its `mining_operations`, its `domain_events`, its
  `player_journal_entries`, its `trade_trips` and their `trade_trip_lines`, its row of
  `station_net_worth`, its player's `wallet` and `transit` rows of `accounts`, and its player's
  `idempotency_keys`. Commands
  and event handlers change these rows only while they hold the station lock. The exceptions are
  the creation of a station, which inserts its starting rows and opens its player's accounts
  without the lock, the deletion of a player, which removes everything by cascade, and the cleanup
  of old idempotency keys, a world-scoped event that deletes keys no command writes any more
  (section `idempotency_keys`), the cleanup of old rows, which deletes old journal entries and
  finished operations with `deleteUnlockedRows` (`FOR UPDATE SKIP LOCKED`, so it waits for no one),
  and the net worth recount of the world bootstrap (below). The
  database does not enforce the rule for inserts; the code and
  the concurrency tests do.
- **Lock order.** A transaction takes its locks in this order and never goes back up the list:
  the station row (at most one), that station's `domain_events` rows (`claimDomainEventRow`),
  `mining_operations` rows, then `asteroid` rows (`lockAsteroidRow`),
  then one `hubs` row (`withHubLock`) or one `contract_weeks` row (`withCyclerLock`), never both,
  then `accounts` rows (`lockLedgerAccountRows`), several of them in ascending id. Operation,
  asteroid, hub, contract week and account locks are `FOR NO KEY UPDATE` too, so inserting a row
  that references them does not wait. The creation of a contract week is the one transaction that
  locks two contract week rows: it holds no station lock and no hub lock, and takes them in the
  order of their `opens_at` (below). Since roadmap item `P5-09` no code locks an operation row on its own: a station's
  operations are part of its aggregate, covered by the station lock. Rows covered by a lock the
  transaction already holds may be written at any point: a mining command's settle writes the
  station's wake row after the command has locked the asteroid.
- **Player rows.** The deletion of an account takes, after the station lock, the player's open
  `purchases` (`lockOpenPurchases`), then the `players` row `FOR UPDATE`
  (`lockPlayerRowForDeletion`), which waits for a chat message being posted. A password reset takes
  the `players` row alone (`lockPlayerRow`, `lockPlayerRowByEmail`) before it writes
  `password_reset_tokens`, and the account settings update that row first too, so the tokens of a
  player are changed by one transaction at a time.
- **Event rows.** The event processor claims an event row with `claimDomainEventRow`, a
  `SELECT ... FOR UPDATE SKIP LOCKED`. For a station-scoped event it does so only after it has taken
  the station lock, as the lock order requires, so a worker and a command for the same station never
  deadlock. A world-scoped event has no station: its row is claimed as the first lock of the
  transaction, and its handler never takes a station lock: `withStationLock` throws in that
  transaction. The guard does not see an `UPDATE` of a `stations` row, which locks the row too, so
  a world-scoped handler must not write one either. `SKIP LOCKED` returns no row when
  another worker holds a world-scoped event, and the second worker skips it instead of waiting.
- **Hub lock.** `withHubLock(tx, hubId)` runs `SELECT ... FOR NO KEY UPDATE` on the `hubs` row
  ([ADR-0009](adr/0009-hub-markets.md), section 8). It is the only way to lock a hub, and a
  transaction locks at most one. It covers the hub's `hub_commodities` and `hub_trades` rows and its
  `hub` row of `accounts`: they are written only under it. Two transactions on one hub run one
  after the other, and each reads the stock the other committed (read committed takes a snapshot
  per statement); transactions on two hubs run in parallel. A trade commit (roadmap item `P6-05`)
  takes it after its station lock and before the ledger locks its accounts. The world bootstrap takes it as the first lock of its
  transaction for each hub, before it stores changed parameters. No read of a hub takes it:
  `GET /v1/hubs` reads `hub_commodities` and `hub_trades` without a lock, and so does the price
  history.
- **Cycler lock.** `withCyclerLock(tx, contractWeekId)` runs `SELECT ... FOR NO KEY UPDATE` on the
  `contract_weeks` row ([ADR-0011](adr/0011-delivery-contracts.md), section 10). It is the only way
  to lock a contract week. It covers the week's `contracts` rows and their `contract_contributions`
  rows: they are changed only under it, so the deliveries of one week (roadmap item `P6-18`) run
  one after the other, each after its station lock. `ensureContractWeek`, which creates a week,
  takes it on the predecessor week, the latest week that opened before, as the first lock of its
  own transaction, or right after the claim of the world-scoped event `contracts.week.open.v1`; it
  then inserts the new week's row and its contract, and gives the reputation bonus of the
  predecessor week (below, "Stored net worth"). A delivery to the predecessor week therefore
  commits either before the creation reads its progress or after the successor exists. The path on
  the row never changes, so no read takes the lock.
- **Connection rows.** `players.last_seen_at`, `players.away_since` and `player_connection_days`
  are outside the lock order. The authentication step writes them for the player who makes the
  request, in one statement of its own, before the request's transaction starts and while no lock
  is held. The return of a hidden station (`returnHiddenStation`) is the one exception: it runs that
  statement in its own transaction, after the station lock and the `asteroidBeltTopUp` advisory
  lock. The count of a new contract reads the connection days without a lock, and
  `POST /v1/journal/away-summary/seen` clears `away_since` in a statement of its own.
- **Two stations.** Sending a help crate locks the stations of the sender and of the receiver in
  ascending id (`sendHelp`, [ADR-0023](adr/0023-help-crates.md)). It is the only transaction that locks
  two. The lock of a station covers the `help_requests` rows of its player.
- **Ledger accounts.** `lockLedgerAccountRows` locks the accounts of a ledger transaction one
  row at a time in ascending id, and the ledger posts only after it. Two transactions that post to
  the same `contract` accounts or the treasury therefore wait for each other instead of
  deadlocking; a player's own accounts are covered by their station's lock and a `hub` account by
  its hub lock, so locking them never waits.
  Creating a player locks the treasury to pay the starting grant, so concurrent sign-ups queue on
  that row.
- **Stored net worth.** The settle writes the station's row of `station_net_worth` last, under the
  station lock, and takes no explicit lock after it: what a command writes afterwards is covered by
  the locks its transaction already holds. The net worth recount of the world bootstrap writes
  the rows without the station lock ([ADR-0012](adr/0012-net-worth-leaderboard.md), section 6). It
  holds no other lock: per batch it selects the stations `FOR KEY SHARE` (`keyShareStationBatch`),
  which conflicts with no station lock and keeps them from being deleted while it inserts their
  missing rows, then locks the batch's rows of `station_net_worth` `FOR NO KEY UPDATE` in ascending
  station id (`lockStationNetWorthRows`), and only then reads the stations' rows, in a
  `READ COMMITTED` transaction. A settle that wrote a row first is waited for and its commit read;
  a settle that comes later waits and writes its own value over the recount's. The deletion of a
  player conflicts with both locks of the recount, in an order that depends on the names of the
  cascade triggers, so `deletePlayerUnderStationLock` selects the station row `FOR UPDATE`
  (`lockStationRowForDeletion`) right after the station lock: it waits for a batch before it
  deletes anything, and a later batch waits for it and skips the station. The reputation bonus of a
  closed week writes the rows of several players without a station lock
  ([ADR-0022](adr/0022-one-contract-a-week-and-reputation.md)): after the cycler lock it locks them in
  ascending station id (`lockStationNetWorthRowsOfPlayers`), and only then writes the contributions, the
  order in which the deletion of a player takes them (`deletePlayerUnderStationLock`).
- **Asteroids.** A settle locks an asteroid after the station lock, for a mining command and for the arrival of a rig
  ([ADR-0010](adr/0010-mining-reservation.md)): the launch, before it reserves units on it, and the
  recall, before it gives back the units its rig did not mine. Two stations that launch at one
  asteroid together are handled one after the other, and the second reserves from what the first
  left. An arrival locks it to read the other rigs there, and gives the haul back when one mines
  ([ADR-0017](adr/0017-one-rig-per-asteroid.md)).

## Enums

### `auth_type`

- `guest`: temporary account created with Start now
- `local`: account with email/password; also every bot player, which has neither (`bot_players`)
- `google`: account linked/authenticated through Google
- `apple`: account linked/authenticated through Sign in with Apple

### `account_kind`

The kind of a ledger account ([ADR-0008](adr/0008-currency-and-ledger.md), section 2). The values
are those of `ACCOUNT_KINDS` in `@beltwork/domain`; `apps/api/src/infra/ledger.test.ts` checks that
they match.

- `wallet`: what a player can spend; one per player
- `transit`: what a player has been credited and cannot spend until their trip arrives; one per
  player
- `hub`: the account of a trading hub; one per hub (`accounts.hub_id`), created by the world
  bootstrap with the hub
- `contract`: the account that pays the contracts of one issuing hub; one per hub of
  `gameconfig/contracts.json` (`accounts.hub_id`), created by the world bootstrap
- `treasury`: pays the starting grant; one, created by the world bootstrap

### `ledger_entry_kind`

The kind of a ledger entry (ADR-0008, section 4), the values of `LEDGER_ENTRY_KINDS` in
`@beltwork/domain`. Each kind has one tag, a constant of the domain that is not stored: `faucet`
(from a system account to a player), `sink` (from a player to a system account) or `transfer`
(between two accounts of one player).

- `starting_grant` (faucet): treasury to wallet, when a player is created
- `shop_grant` (faucet): treasury to wallet, when a pack of the store is paid ([ADR-0016](adr/0016-store-and-vip.md))
- `daily_gift` (faucet): treasury to wallet, when a player opens a daily gift that is credits (ADR-0016)
- `hub_sale` (faucet): hub to transit, at the commit of a sale (roadmap item `P6-05`)
- `contract_reward` (faucet): the contract account of the issuer to transit, one per delivery line,
  at the commit of a delivery trip (`P6-18`)
- `hub_purchase` (sink): transit or wallet to hub, at the commit of a purchase (`P6-05`)
- `commission` (sink): transit to hub, at the commit of a sale (`P6-05`)
- `transit_release` (transfer): transit to wallet, when a trip arrives: the settle posts it at the
  trip's `arrive_at`, for a trip to a hub (`P6-13`) and for a delivery trip that met the cycler
  (`P6-17`)

The station repository posts `contract_reward` when it inserts a delivery trip that a commit added
(`P6-17`). The delivery commit of `POST /v1/trade/trips` with the destination `cycler` (`P6-18`)
adds one.

### `hub_trade_kind`

The kind of a `hub_trades` row ([ADR-0009](adr/0009-hub-markets.md), sections 2 and 4).

- `sale`: a player sold to the hub (written by the trip commit of roadmap item `P6-05`)
- `purchase`: a player bought from the hub (`P6-05`)
- `retune`: the world bootstrap stored new parameters of the commodity, and left its stock as it was

### `trade_trip_phase`

Where a trip is (`trade_trips.phase`, [ADR-0009](adr/0009-hub-markets.md), section 5, and
[ADR-0011](adr/0011-delivery-contracts.md), section 7), the values of `TRADE_TRIP_PHASES` in
`@beltwork/domain`; `apps/api/src/infra/station.repository.trips.test.ts` checks that they match.

- `outbound`: the freighter flies to the hub or to the cycler; the credits the trip left in transit
  (net sale proceeds or the delivery reward) wait for `arrive_at`
- `returning`: the credits were released at `arrive_at`; the goods bought wait for `return_at`, and
  a delivery trip flies home empty
- `completed`: the goods bought entered the inventory at `return_at`, and the freighter is free

### `trade_side`

The side of a trip line, seen from the player (`trade_trip_lines.side`), the values of
`TRIP_LINE_SIDES` in `@beltwork/domain`, in its order;
`apps/api/src/infra/station.repository.trips.test.ts` checks that they match.

- `sale`: goods sold to the hub, carried on the outbound leg
- `purchase`: goods bought from the hub, carried on the return leg
- `deliver`: goods delivered to a contract, carried to the cycler and consumed there (added by
  `0023_delivery_trips`)
- `help`: goods for another player's help request (added by `0051_help_requests`)

### `building_status`

What a station building is doing (`station_buildings.status`), the values of `BUILDING_STATUSES`
in `@beltwork/domain`; `apps/api/src/infra/station.repository.test.ts` checks that they match.

- `constructing`: ordered by the build command and not built yet, at level 0, until its
  `finish_at`
- `idle`: built, with no running construction or upgrade
- `upgrading`: built, with an upgrade to the next level running until its `finish_at`

### `factory_job_status`

The status of a stored factory job ([ADR-0006](adr/0006-factory-jobs.md), section 5): the
`FactoryJobStatus` values of `@beltwork/domain` without `pending`, which lives only inside one
instant of the simulation. `apps/api/src/infra/station.repository.test.ts` checks the list.

- `running`: a cycle is in progress, and its inputs are already taken
- `blocked`: the next cycle cannot start; `blocked_reason` says why
- `completed`: a batch job ran all its cycles

### `factory_blocked_reason`

Why a factory job cannot start its next cycle (ADR-0006, section 5), the values of
`FACTORY_BLOCKED_REASONS` in `@beltwork/domain`, which the same test checks.

- `storage_full`: the station's storage is over capacity (ADR-0007, section 8)
- `missing_inputs`: the inventory lacks at least one input of one cycle

### `station_condition_kind`

The kind of a station condition record (`station_conditions.kind`, roadmap item `P4-07`), the
values of `STATION_CONDITION_KINDS` in `@beltwork/domain`, in its order;
`apps/api/src/infra/station.repository.test.ts` checks that they match.

- `station_throttled`: the station efficiency factor is below full speed while a factory job is
  not completed
- `storage_over_capacity`: the inventory needs more room than the storage capacity
- `resource_dry`: a resource that a built building burns has run out
- `factory_blocked`: a factory job is blocked

### `journal_importance`

- `info`: neutral player-facing event
- `important`: positive or notable player-facing event
- `warning`: blocked or problematic player-facing event

### `domain_event_scope_type`

The scope of a domain event, which decides the lock its processor takes (section
`domain_events`).

- `station`: an event of one station; the processor takes the station lock before it claims the
  row
- `world`: an event of the whole world (the belt top-up, the opening of a contract week, the
  cleanups); the processor claims the row directly (`docs/architecture.md`, "Claiming an event")

### `bot_status`

- `active`: the bot plays its sessions
- `retired`: the bot never connects again; its station stays

### `bot_session_status`

- `running`: in progress, or left by a process that crashed, until the next one starts
- `completed`: played to its end
- `interrupted`: ended early because the process stopped or crashed
- `failed`: ended by an error, kept in `error`

### `purchase_status`

- `open`: the payment form can still be paid
- `processing`: the player is done, but the payment method takes its time
- `paid`: paid, and the contents were given
- `refunded`: fully refunded; what a deal gave stays
- `expired`, `failed`: nothing was charged, and nothing will be

### `shop_store`

- `web`: Stripe's form in the browser
- `apple`: the App Store, in the iPhone app
- `google`: Google Play, in the Android app

### `vip_subscription_status`

- `active`: it renews at the end of the paid period
- `past_due`: a renewal was not paid, and Stripe or the store still tries
- `cancelled`: it will not renew, and may still run
- `ended`: nothing will be charged any more

## Tables

### `players`

Purpose: player profile and auth mode.

Key constraints:

- Primary key: `id`
- Unique email when present (`email IS NOT NULL`)

| Column          | Type                  | Description                                                               |
| --------------- | --------------------- | ------------------------------------------------------------------------- |
| `id`            | `uuid`                | Player id.                                                                |
| `display_name`  | `text`                | Display name.                                                             |
| `email`         | `text \| null`        | Email of the account, if any.                                             |
| `password_hash` | `text \| null`        | Password hash for local auth.                                             |
| `auth_type`     | `auth_type`           | `guest`, `local`, `google` or `apple`.                                    |
| `last_seen_at`  | `timestamptz \| null` | The player's last connection (below); `null` before the first one.        |
| `away_since`    | `timestamptz \| null` | Start of the absence whose summary waits (below); `null` when none waits. |
| `created_at`    | `timestamptz`         | Creation timestamp.                                                       |
| `updated_at`    | `timestamptz`         | Last update timestamp.                                                    |

Current runtime behavior:

- `last_seen_at` is the last connection date of D32 ([ADR-0011](adr/0011-delivery-contracts.md),
  section 5). A connection is a request with a valid session, a read as much as a command, for a
  guest too. The authentication step (`resolveAuth`, through `recordPlayerConnection` of
  `apps/api/src/infra/player-connections.ts`) sets it to the injected clock's time of the request,
  with `greatest`, when it is `null`, older than `LAST_SEEN_THROTTLE_SECONDS` (300 by default) or in
  an earlier UTC day. So it never moves back, and it is written at most once per throttle on one
  day but always on the first connection of a day. The worker never writes it.
- `away_since` is the start of the absence whose "While you were away" summary the player has not
  seen yet (roadmap item `P8-02`). The same statement that moves `last_seen_at` sets it to the
  stored `last_seen_at` when that lies more than `AWAY_SUMMARY_MIN_ABSENCE_SECONDS` (1800 by
  default) before the request, unless it is already set, in which case the earlier start is kept.
  `POST /v1/journal/away-summary/seen` sets it back to `null`, only when it still holds the `since`
  the client sent. Like `last_seen_at`, it is outside the lock order (section "Row locks").

### `player_identities`

Purpose: provider identity mapping (Google and Apple).

Key constraints:

- Primary key: `id`
- Foreign key: `player_id -> players.id`
- Unique provider identity: `(provider, provider_user_id)`
- Index: `player_id`

| Column             | Type           | Description                         |
| ------------------ | -------------- | ----------------------------------- |
| `id`               | `uuid`         | Mapping id.                         |
| `player_id`        | `uuid`         | Linked player id.                   |
| `provider`         | `text`         | Provider key (`google` or `apple`). |
| `provider_user_id` | `text`         | Stable provider user id (`sub`).    |
| `email`            | `text \| null` | Last known provider email.          |
| `created_at`       | `timestamptz`  | Creation timestamp.                 |
| `updated_at`       | `timestamptz`  | Last update timestamp.              |

### `stations`

Purpose: station aggregate root and world coordinates.

Key constraints:

- Primary key: `id`
- Foreign key: `player_id -> players.id`
- One station per player: unique `(player_id)`
- Checks: `stations_course_complete_chk` (the course columns are all set or all null, and only a
  station with a course has a `course_started_at`), `stations_course_speed_chk`

| Column              | Type               | Description                                                           |
| ------------------- | ------------------ | --------------------------------------------------------------------- |
| `id`                | `uuid`             | Station id.                                                           |
| `player_id`         | `uuid`             | Owner player id.                                                      |
| `x`                 | `double precision` | Where it is parked, or was at `course_started_at`.                    |
| `y`                 | `double precision` | The same for the Y coordinate.                                        |
| `course_to_x`       | `double precision` | Where its course ends, or `null` while parked.                        |
| `course_to_y`       | `double precision` | The same for the Y coordinate.                                        |
| `course_speed`      | `double precision` | In map units per hour, or `null` while parked.                        |
| `course_started_at` | `timestamptz`      | When it was at `x`, `y`; `null` while parked or waiting for supplies. |
| `waiting_builds`    | `jsonb`            | The constructions and upgrades that wait.                             |
| `waiting_trips`     | `jsonb`            | The mining trips that wait for a rig.                                 |
| `spawned_at`        | `timestamptz`      | Spawn timestamp.                                                      |
| `last_simulated_at` | `timestamptz`      | Simulation cursor.                                                    |
| `vip_until`         | `timestamptz`      | End of the VIP time, or `null`.                                       |
| `created_at`        | `timestamptz`      | Creation timestamp.                                                   |
| `updated_at`        | `timestamptz`      | Last update timestamp.                                                |

A station on a course drifts: its position at any time follows from the course columns
(`stationPositionAt` in `@beltwork/domain`), and nothing stores it while it moves. `x` and `y` change
only with the course, and when a hidden station returns. A station whose player's
`players.last_seen_at` (or its own `spawned_at`, for a player who never connected) is
`inactive_stations.hide_after_days` of `gameconfig/map.json` old is hidden from the map, which no
column stores. When the player connects again, it moves to the valid position closest to where it was or had drifted to
(`docs/architecture.md`, "Inactive stations").

`vip_until` is written from `vip_subscriptions`, under the station lock and after a settle, so the
simulation reads no subscription. The station is VIP before that instant. A value in the past is left
as it is.

`last_simulated_at` is the settle cursor: the instant up to which the station has been simulated
(ADR-0003, section 2). A new station gets the clock time as both `spawned_at` and
`last_simulated_at`. Every settle (`docs/architecture.md`, section 6) moves it to
`max(last_simulated_at, effectiveAt)`, where `effectiveAt` is the clock time of a request or the
`due_at` of an event, so it never decreases, even when an event is processed late. A settle that
moves it also sets `updated_at` to the same instant.

`waiting_builds` and `waiting_trips` are the queues of a VIP (`docs/route.md`, "Construction Queue"),
arrays in the order the items start. A waiting build is
`{ id, building_id, building_type, slot_index, level }`: its cost has left the inventory, and a new
building gets its `station_buildings` row, with that `building_id`, when it starts. A waiting trip is
`{ id, asteroid_id }`; the `id` becomes the one of its `mining_operations` row. Only a settle reads
or writes them (`infra/station-queue-rows.ts`), always whole, so they need no table of their own.
A trip may name an asteroid that no longer exists: it is then dropped at its launch.

### `station_buildings`

Purpose: buildings attached to a station.

Lifecycle: a building is `constructing` at level 0 from its build order until it reaches level 1,
then `idle`, and `upgrading` from each upgrade order until it reaches the next level. While it
constructs or upgrades, `upgrade_started_at` holds the order's instant and `finish_at` the instant
the building reaches its next level; both are `null` while it is `idle`. The build command inserts
the row as `constructing` at level 0 with `finish_at` the construction time of level 1 after the
start (`base_build_time_sec` of `gameconfig/buildings.json`). The upgrade command sets `finish_at`
the time of the next level after the start (`base_build_time_sec` times
`upgrade_curve.time_multiplier_per_level ^ (level - 1)`, rounded up to a whole second); the
repository stores whatever finish the station aggregate holds. The
columns `upgrade_started_at` and `finish_at` serve a construction as well as an upgrade: their
names were kept when construction got a time, rather than renamed in a second migration.

Station creation inserts the startup buildings of `gameconfig/new-station.json` as `idle` rows at
their level, with `created_at` and `updated_at` at the station's creation instant (roadmap item
`P2-07`). The item has no migration, so a station created before it has no such rows and keeps the
buildings it had (roadmap section 3.8): a development database gets the pre-built core for its
existing players only through `npm run db:reset`, which wipes them.

The row keeps its timer past `finish_at` until the next settle of the station completes the
construction or upgrade: it raises `level` by 1, clears both instants and sets `status` to `idle`.
The cancel command (roadmap item `P2-05`) ends a job before its `finish_at`: it deletes a
`constructing` row, which frees its slot and its type, and sets an `upgrading` row back to `idle`
at its level with both instants cleared. No column stores the cost a job took: the refund is
computed from `gameconfig/buildings.json` ([ADR-0005](adr/0005-construction-rules.md)).
Every read settles first, so no response shows such a row as `constructing` or `upgrading`. The
station repository writes `status` from the aggregate (`stationBuildingStatus` of
`@beltwork/domain`) and refuses to load a row whose `status` does not match its level and timer
(`apps/api/src/infra/station-building-rows.ts`).

Key constraints:

- Primary key: `id`
- Foreign key: `station_id -> stations.id`
- Unique slot per station: `(station_id, slot_index)`, checked at the commit
  (`station_buildings_station_slot_unique`, `DEFERRABLE INITIALLY DEFERRED`), so that two buildings
  can swap their slots
- Unique type per station: `(station_id, building_type)`
- Slot range check: `slot_index BETWEEN 1 AND 10`
- Check `station_buildings_level_status_chk`: `level >= 0`, and `level = 0` exactly when
  `status = 'constructing'`
- Check `station_buildings_timer_status_chk`: an `idle` row has neither `upgrade_started_at` nor
  `finish_at`; any other row has both, with `finish_at` after `upgrade_started_at`

| Column               | Type                  | Description                                                    |
| -------------------- | --------------------- | -------------------------------------------------------------- |
| `id`                 | `uuid`                | Building row id.                                               |
| `station_id`         | `uuid`                | Owning station id.                                             |
| `slot_index`         | `integer`             | Occupied station slot (1..10).                                 |
| `building_type`      | `text`                | Building type key.                                             |
| `level`              | `integer`             | Built level, 0 while `constructing` (default 1).               |
| `status`             | `building_status`     | `constructing`, `idle` or `upgrading` (default `idle`).        |
| `upgrade_started_at` | `timestamptz \| null` | Start of the running construction or upgrade.                  |
| `finish_at`          | `timestamptz \| null` | Instant the running construction or upgrade reaches its level. |
| `created_at`         | `timestamptz`         | Creation timestamp.                                            |
| `updated_at`         | `timestamptz`         | Last update timestamp.                                         |

### `station_inventory`

Purpose: per-station inventory balances.

Key constraints:

- Primary key: `id`
- Foreign key: `station_id -> stations.id`
- Unique per resource per station: `(station_id, resource_key)`
- Non-negative amount check: `amount >= 0`
- Safe integer check: `amount <= 9007199254740991` (`Number.MAX_SAFE_INTEGER`), so the API reads
  every amount as an exact JavaScript number
- Remainder range check: `consumption_remainder >= 0 and consumption_remainder < 1000000`

| Column                  | Type          | Description                                                                                                                                                                                                                                        |
| ----------------------- | ------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `id`                    | `uuid`        | Inventory row id.                                                                                                                                                                                                                                  |
| `station_id`            | `uuid`        | Owning station id.                                                                                                                                                                                                                                 |
| `resource_key`          | `text`        | Resource key.                                                                                                                                                                                                                                      |
| `amount`                | `bigint`      | Whole units held (D3, ADR-0004). Default `0`.                                                                                                                                                                                                      |
| `consumption_remainder` | `integer`     | Part of a unit that has already left `amount` and is not consumed yet, in millionths of a unit (ADR-0007, section 6). Default `0`. The station repository writes it with the amount when the reactor or life support burns the resource (`P4-03`). |
| `created_at`            | `timestamptz` | Creation timestamp.                                                                                                                                                                                                                                |
| `updated_at`            | `timestamptz` | Last update timestamp.                                                                                                                                                                                                                             |

### `asteroid`

Purpose: runtime asteroid entities in world space. Created by the belt top-up (roadmap item
`P5-04`), never by a route: the world bootstrap and `npm run asteroids:generate` run one at the
clock time, and the world-scoped event `world.asteroid_belt.top_up.v1` runs one at its `due_at`
(section `domain_events`). A top-up inserts rows that are not depleted, with the template's
`depletion_units` and its instant as `created_at` and `updated_at`, and
never changes or deletes an existing row. A mining launch lowers `remaining_units` by the haul it
reserves and sets `is_depleted` when it reaches zero; a recall adds back the units its rig did not
mine, and a rig turned back at an occupied asteroid its whole haul, which clears `is_depleted` when
units are left ([ADR-0010](adr/0010-mining-reservation.md)).
`GET /v1/map` lists the asteroids that are not depleted, and a depleted one while an operation
that has not completed targets it, so the asteroid stays on the map for the trip that emptied it.
An asteroid drifts: `x` and `y` are where it was at `created_at`, and where it is follows from them,
`drift_x`, `drift_y` and the time (`asteroidPositionAt` of `infra/asteroid-position.ts`). No row is
ever written with a later position.
The world-scoped event `world.old_rows.cleanup.v1` deletes a depleted asteroid that no active
operation targets once its `updated_at` is 7 days old, with its scans and its finished
`mining_operations`.

Key constraints:

- Primary key: `id`
- Indexes: `(is_depleted, template_id)` and `(updated_at)` where `is_depleted`
  (`asteroid_depleted_updated_idx`), for the cleanup
- Non-negative units check: `remaining_units >= 0`

| Column            | Type               | Description                              |
| ----------------- | ------------------ | ---------------------------------------- |
| `id`              | `uuid`             | Asteroid id.                             |
| `template_id`     | `text`             | Template key from config.                |
| `x`               | `integer`          | World X coordinate at `created_at`.      |
| `y`               | `integer`          | World Y coordinate at `created_at`.      |
| `drift_x`         | `double precision` | Velocity along X, in map units per hour. |
| `drift_y`         | `double precision` | Velocity along Y, in map units per hour. |
| `remaining_units` | `integer`          | Units no rig has reserved.               |
| `is_depleted`     | `boolean`          | Depletion flag.                          |
| `created_at`      | `timestamptz`      | Creation timestamp.                      |
| `updated_at`      | `timestamptz`      | Last update timestamp.                   |

### `scanned_asteroids`

Purpose: per-player asteroid scan snapshot. Written by `POST /v1/asteroids/:id/scan`, which
needs a built scanner and the asteroid within its range (decision D18), and refreshed with the
asteroid's new units when the player's mining launch reserves units on it or a recall gives units
back. A mining launch needs the player's row for its asteroid (`409 scan_required`), however old.
Its time comes from the settle of the player's station: `scanned_at` and `updated_at` are the
settle instant of the scan, launch or recall.

Key constraints:

- Primary key: `id`
- Foreign keys: `player_id -> players.id`, `asteroid_id -> asteroid.id`
- Unique latest snapshot key: `(player_id, asteroid_id)`
- Index: `asteroid_id`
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
`POST /v1/mining/operations` and changed by the recall route and by every settle of its station,
whose simulation ends each phase at its `phase_finish_at` (roadmap item `P5-09`,
`docs/architecture.md` section 4.11). The station repository loads the active operations with the
station and saves them with it.

Phases (`status`):

- `flying_to_destination`: the rig flies to the asteroid. The launch sets it.
- `mining`: the rig mines the haul its launch reserved, at the rate its launch fixed. Set when the
  rig arrives.
- `returning`: the rig flies home. Set by a recall, at the end of mining, and by the arrival of an
  operation that holds nothing (only one launched before migration `0014`).

An operation is complete when `completed_at` is set; its `status` then stays `returning`. The
settle that reaches the end of the return sets it to that instant and credits the cargo to the
station inventory. A
recall within 10 seconds of launch completes the operation at once, with no return trip.

Key constraints:

- Primary key: `id`
- Foreign keys: `station_id -> stations.id` (cascade), `asteroid_id -> asteroid.id` (no action)
- Indexes: `(station_id, completed_at)`,
  `(asteroid_id)` where `completed_at is null` (`mining_operations_active_asteroid_idx`), by which
  `GET /v1/map/ships` also finds the rigs that are away, `(completed_at)` where it is not null
  (`mining_operations_completed_idx`), by which that route finds the rigs that came home early, and
  `(asteroid_id)` over every row (`mining_operations_asteroid_idx`), for the deletion of an asteroid
  and the check of the foreign key
- One rig mines an asteroid at a time, which the domain checks at the arrival
  ([ADR-0017](adr/0017-one-rig-per-asteroid.md)); an asteroid accepts launches until its
  `remaining_units` reach zero ([ADR-0010](adr/0010-mining-reservation.md)).
- Checks: `cargo_capacity >= 0`, `travel_ms >= 0`, `mining_operations_mining_rate_positive_chk`
  (`mining_rate_units_per_min` above 0 and finite), `quantity >= 0`, `quantity_target >= 0`,
  `quantity <= quantity_target`, and `mining_operations_return_reason_chk`: `return_reason` is
  `null`, or one of `cargo_full`, `asteroid_depleted`, `destination_occupied` and
  `destination_depleted` in phase `returning`

| Column                               | Type                  | Description                                                                                                                                                                                                                                                                                                                                                                                      |
| ------------------------------------ | --------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `id`                                 | `uuid`                | Operation id.                                                                                                                                                                                                                                                                                                                                                                                    |
| `station_id`                         | `uuid`                | Station that sent the rig.                                                                                                                                                                                                                                                                                                                                                                       |
| `asteroid_id`                        | `uuid`                | Target asteroid.                                                                                                                                                                                                                                                                                                                                                                                 |
| `status`                             | `text`                | `flying_to_destination` (default), `mining` or `returning`. Not constrained by the database.                                                                                                                                                                                                                                                                                                     |
| `started_at`                         | `timestamptz`         | Launch time.                                                                                                                                                                                                                                                                                                                                                                                     |
| `phase_started_at`                   | `timestamptz`         | Start of the current phase.                                                                                                                                                                                                                                                                                                                                                                      |
| `phase_finish_at`                    | `timestamptz \| null` | Planned end of the current phase; the completion time once complete. Every phase the API starts sets it.                                                                                                                                                                                                                                                                                         |
| `completed_at`                       | `timestamptz \| null` | Time the operation completed; `null` while it is active.                                                                                                                                                                                                                                                                                                                                         |
| `cargo_capacity`                     | `integer`             | Rig cargo in units, copied from the `mining_docks` rig config at launch. Default `0`.                                                                                                                                                                                                                                                                                                            |
| `travel_ms`                          | `integer`             | One-way flight time in milliseconds, fixed at launch. Default `0`, kept by rows that were flying home or complete when migration `0014` ran.                                                                                                                                                                                                                                                     |
| `mining_rate_units_per_min`          | `double precision`    | Units the rig mines in one minute, fixed at launch: the rig's `mining_speed_units_per_min` times the docks' rate multiplier at their level, to the millionth, times the asteroid template's `yield_multiplier`, to the millionth again (roadmap item `P5-02`; `miningRateUnitsPerMin`). It times the mining phase and the units a recall counts. `60` for rows launched before migration `0019`. |
| `quantity`                           | `integer`             | Units mined: set to the whole haul at the end of mining, or to the units mined so far by a recall while mining; `0` before.                                                                                                                                                                                                                                                                      |
| `quantity_target`                    | `integer`             | The haul: `min(cargo_capacity, asteroid remaining_units)` reserved at launch. A recall lowers it to `quantity`, having given the rest back to the asteroid. Default `0`.                                                                                                                                                                                                                         |
| `estimated_asteroid_remaining_units` | `integer \| null`     | The player's latest scan of the asteroid at launch, if any.                                                                                                                                                                                                                                                                                                                                      |
| `asteroid_remaining_units_at_launch` | `integer \| null`     | The asteroid's `remaining_units` just after this launch's reservation; `0` when it took the last units. `null` for rows launched before migration `0014` that were flying home or complete then.                                                                                                                                                                                                 |
| `return_reason`                      | `text \| null`        | Why the rig flies home by itself: `cargo_full`, `asteroid_depleted`, `destination_depleted`, or `destination_occupied` for a rig that found another one mining (ADR-0017). Set by the phase end that starts the return, kept once complete; `null` in the other phases and after a recall. The return's journal entry reads it.                                                                  |
| `created_at`                         | `timestamptz`         | Creation timestamp.                                                                                                                                                                                                                                                                                                                                                                              |
| `updated_at`                         | `timestamptz`         | Last update timestamp.                                                                                                                                                                                                                                                                                                                                                                           |

### `factory_jobs`

Purpose: the factory job of a station building ([ADR-0006](adr/0006-factory-jobs.md)), at most one
per building. The station repository (`apps/api/src/infra/station.repository.ts`) loads the row as
the `job` of its building in the station aggregate and writes it on every save that changes the
job: it inserts the row when a building gets a job, updates it when the job changes (also when a
new job replaces it), and deletes it when the job ends. A row is deleted with its building. A
`pending` job of the domain is never stored. The settle removes a job whose blueprint the config no
longer runs in its building after it loads the station, and the save then deletes its row
(ADR-0006, Known gaps). The production routes (`PUT` and
`DELETE /v1/station/buildings/:buildingId/production`, roadmap item `P3-04`) start and stop a job.
The largest batch they accept is `global_rules.max_batch_cycles` of `gameconfig/blueprints.json`,
whose schema keeps it within the `integer` range of `target_cycles`.

Key constraints:

- Primary key: `id`
- Foreign keys: `station_id -> stations.id`, `factory_building_id -> station_buildings.id`
- One job per building: unique `(factory_building_id)` (`factory_jobs_building_unique_idx`)
- Index: `(station_id)`, by which the repository loads the jobs of a station
- `factory_jobs_cycles_completed_non_negative_chk`: `cycles_completed >= 0`
- `factory_jobs_target_cycles_valid_chk`: `target_cycles IS NULL OR target_cycles > 0`
- `factory_jobs_cycle_chk`: the three cycle columns are set exactly when `status = 'running'`, with
  `cycle_duration_ms > 0` and `cycle_output_permille >= 0`
- `factory_jobs_blocked_reason_chk`: `blocked_reason` is set exactly when `status = 'blocked'`
- `factory_jobs_target_chk`: a `completed` job has a `target_cycles` and `cycles_completed` equal to
  it; any other job has no target or fewer completed cycles than its target
- `factory_jobs_output_remainder_chk`: `output_remainder` is a JSON object whose every value is a
  whole number from 0 to 999

The repository also refuses to load a job whose building is not one of the station's buildings.

| Column                  | Type                             | Description                                                                                                                                                                                                                                      |
| ----------------------- | -------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `id`                    | `uuid`                           | Job row id. The domain job has no id: the row keeps its id while its building has a job.                                                                                                                                                         |
| `station_id`            | `uuid`                           | Owning station id.                                                                                                                                                                                                                               |
| `factory_building_id`   | `uuid`                           | Building that runs the job.                                                                                                                                                                                                                      |
| `blueprint_key`         | `text`                           | Blueprint id in `blueprints.json` (named `recipe_key` before `0003`).                                                                                                                                                                            |
| `status`                | `factory_job_status`             | `running`, `blocked` or `completed`.                                                                                                                                                                                                             |
| `blocked_reason`        | `factory_blocked_reason \| null` | Why a `blocked` job cannot start its next cycle; `null` for any other status.                                                                                                                                                                    |
| `cycle_started_at`      | `timestamptz \| null`            | Start of the running cycle, in whole milliseconds; `null` unless `running`.                                                                                                                                                                      |
| `cycle_duration_ms`     | `integer \| null`                | Duration of the running cycle in whole milliseconds, fixed at its start (ADR-0006, section 2). The cycle ends at `cycle_started_at` plus this. `null` unless `running`.                                                                          |
| `cycle_output_permille` | `integer \| null`                | Output efficiency of the running cycle in whole thousandths, fixed at its start (ADR-0006, section 3). `null` unless `running`.                                                                                                                  |
| `cycles_completed`      | `integer`                        | Cycles the job has completed. Default `0`.                                                                                                                                                                                                       |
| `target_cycles`         | `integer \| null`                | Cycles of a batch job; `null` for a continuous job.                                                                                                                                                                                              |
| `output_remainder`      | `jsonb`                          | The remainder of each output line in thousandths of a unit (ADR-0006, section 3, and D3): an object from resource key to a whole number from 0 to 999, such as `{"metal_plates": 240}`. A line without a key has a remainder of 0. Default `{}`. |
| `created_at`            | `timestamptz`                    | Creation timestamp: the instant the station was settled to when the job was first stored in the row.                                                                                                                                             |
| `updated_at`            | `timestamptz`                    | Last update timestamp: the instant the station was settled to when the row was last written.                                                                                                                                                     |

### `station_conditions`

Purpose: the condition records of a station (roadmap item `P4-07`), which the journal uses to
write one `warning` entry when a condition begins and one `info` entry once it has stayed cleared
for the hold (`STATION_CONDITION_HOLD_MS` of `@beltwork/domain`, 30 minutes), instead of one entry
per transition. The station repository loads the rows as `StationState.conditions`, in key order,
and when the records changed it deletes the rows of the station and inserts the new ones. A record
is deleted when its hold ends, and with its station or with the building that it names.

Key constraints:

- Primary key: `id`
- Foreign keys: `station_id -> stations.id`, `building_id -> station_buildings.id`
- `station_conditions_subject_unique`: one record per subject, unique
  `(station_id, kind, building_id, blueprint_key, blocked_reason, resource_key)` with
  `NULLS NOT DISTINCT`
- `station_conditions_subject_chk`: a `factory_blocked` record has a building, a blueprint and a
  reason and no resource, a `resource_dry` record has a resource and nothing else, and the other
  kinds have none of them
- `station_conditions_occurrences_chk`: `occurrences >= 1`
- `station_conditions_cleared_chk`: `cleared_at` is `null` or not before `opened_at`

| Column           | Type                             | Description                                                                                                 |
| ---------------- | -------------------------------- | ----------------------------------------------------------------------------------------------------------- |
| `id`             | `uuid`                           | Record row id. The domain record has no id: the save writes new rows.                                       |
| `station_id`     | `uuid`                           | Owning station id.                                                                                          |
| `kind`           | `station_condition_kind`         | What the condition is.                                                                                      |
| `building_id`    | `uuid \| null`                   | Building of a blocked job; `null` for the other kinds.                                                      |
| `blueprint_key`  | `text \| null`                   | Blueprint id in `blueprints.json` of a blocked job; `null` for the other kinds.                             |
| `blocked_reason` | `factory_blocked_reason \| null` | Why the job is blocked; `null` for the other kinds.                                                         |
| `resource_key`   | `text \| null`                   | Resource id in `resources.json` that ran dry; `null` for the other kinds.                                   |
| `opened_at`      | `timestamptz`                    | Instant the condition began, when its warning was written.                                                  |
| `cleared_at`     | `timestamptz \| null`            | Instant the condition last cleared; `null` while it holds. The record closes at this instant plus the hold. |
| `occurrences`    | `integer`                        | Times the condition began since the record opened: 1, plus one for each return within the hold.             |

### `station_net_worth`

Purpose: the net worth of each station and its four parts, in whole credits, and its player's
reputation, which make the score that the leaderboard ranks ([ADR-0012](adr/0012-net-worth-leaderboard.md),
[ADR-0022](adr/0022-one-contract-a-week-and-reputation.md); `GET /v1/leaderboard`). It is a
projection of other rows: `netWorthCalculator` of `@beltwork/domain` counts the
wallet and transit balances, the inventory, the goods bought at a hub on a trip that is not
completed and the paid building levels, at the `base_value_credits` of the config.

- The settle writes the row last in its transaction, from the state it saved, under the station
  lock: every read that settles, every command and every wake updates it when a value changed. The creation of a station
  writes its first row in the same transaction.
- A help crate adds its value to the belt reputation of its sender ([ADR-0023](adr/0023-help-crates.md)).
- A delivery commit adds its reward to the reputation with the issuer's operator, and the creation of a
  contract week adds the bonuses of the week before. The settle does not write these columns.
- The world bootstrap counts every row again from the stored rows of its station and from its player's contributions and help crates, in batches of 500
  stations, and inserts the missing rows (section "Row locks", "Stored net worth"). A change of
  `base_value_credits`, of a building cost or of `reputation.score_per_point` therefore reaches every row at the bootstrap of the
  release that brings it, and a station that the previous release created or changed during a
  rollout gets its row there.
- `GET /v1/leaderboard` reads the top through `station_net_worth_score_idx`, the caller's row
  through `station_net_worth_player_id_unique_idx` with its rank (one more than the count of rows
  with a larger `score`), the row of a station that the request names, and the count of rows,
  without a lock. `GET /v1/stations/:id/profile` reads one row and its rank.
- The row is deleted with its station or its player.

Key constraints:

- Primary key: `station_id`
- Foreign keys: `station_id -> stations.id`, `player_id -> players.id`
- `station_net_worth_player_id_unique_idx`: unique `player_id`, one row per player as one station
  per player
- `station_net_worth_score_idx`: `(score DESC NULLS FIRST, player_id)`, the order of the board
  (ADR-0012, section 3). `NULLS FIRST` is what `ORDER BY score DESC` means, so the planner reads
  the top from the index.
- `station_net_worth_parts_chk`: every part lies between 0 and `Number.MAX_SAFE_INTEGER`, and
  `net_worth` is the sum of the four parts, saturated at `Number.MAX_SAFE_INTEGER` as the calculator
  saturates
- `station_net_worth_reputation_chk`: the reputations are not negative, and `reputation_score` lies
  between 0 and `Number.MAX_SAFE_INTEGER`

| Column                    | Type          | Description                                                                      |
| ------------------------- | ------------- | -------------------------------------------------------------------------------- |
| `station_id`              | `uuid`        | The station.                                                                     |
| `player_id`               | `uuid`        | The station's player, as in `stations.player_id`.                                |
| `net_worth`               | `bigint`      | The sum of the four parts.                                                       |
| `credits`                 | `bigint`      | The wallet and transit balances.                                                 |
| `inventory_credits`       | `bigint`      | The inventory at the base values.                                                |
| `freighter_cargo_credits` | `bigint`      | The goods bought at a hub that are on a freighter, at the base values.           |
| `buildings_credits`       | `bigint`      | Every paid level of every building, at the base values of its construction cost. |
| `mars_reputation`         | `bigint`      | What the deliveries to Mars's contracts pay, and bonuses.                        |
| `moon_reputation`         | `bigint`      | The same with the Moon.                                                          |
| `belt_reputation`         | `bigint`      | The value of the help crates sent to other players.                              |
| `reputation_score`        | `bigint`      | All reputations times `reputation.score_per_point` when they were added.         |
| `score`                   | `bigint`      | Generated: `net_worth + reputation_score`, saturated.                            |
| `updated_at`              | `timestamptz` | The settle instant of the last change of the net worth.                          |

### `domain_events`

Purpose: transient internal scheduler records for deferred domain-event processing. This table is
not the player-facing journal history.

Key constraints:

- Primary key: `id`
- Foreign key: `station_id -> stations.id` (nullable)
- Indexes: `station_id`, and `domain_events_pending_attempt_idx` on
  `coalesce(next_attempt_at, due_at)` for rows where `failed_at` is `null`
- Unique `idempotency_key`
- Check `domain_events_scope_chk`: a `station` row has a `station_id` and the same value in
  `scope_id`; a `world` row has neither
- Check `domain_events_attempts_non_negative_chk`: `attempts >= 0`

| Column            | Type                      | Description                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| ----------------- | ------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `id`              | `uuid`                    | Event id.                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| `station_id`      | `uuid \| null`            | Station of a station-scoped event, `null` for a world-scoped one. Deletes the event with its station.                                                                                                                                                                                                                                                                                                                                                                            |
| `scope_type`      | `domain_event_scope_type` | `station` or `world`: which lock the processor takes before it claims the row.                                                                                                                                                                                                                                                                                                                                                                                                   |
| `scope_id`        | `uuid \| null`            | Id of the row the scope names: the station id, or `null` for the world scope.                                                                                                                                                                                                                                                                                                                                                                                                    |
| `event_type`      | `text`                    | Versioned event type, such as `station.wake.v1`.                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| `payload_json`    | `jsonb`                   | Event payload. Default `{}`.                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| `idempotency_key` | `text`                    | Unique key: `station.wake.v1:<station id>` for a wake row, the event type for the one row of `world.idempotency_keys.cleanup.v1` and of `world.guests.cleanup.v1`, for the repeating row of `world.asteroid_belt.top_up.v1` and for the one row of `contracts.week.open.v1`, `world.asteroid_belt.top_up.v1:<trigger>:<asteroid or station id>:<instant in ms>` for a top-up that runs once, otherwise built from the change, the target row id and the start time of its phase. |
| `due_at`          | `timestamptz`             | Time at which the event applies. Every attempt runs with it as its effective time.                                                                                                                                                                                                                                                                                                                                                                                               |
| `attempts`        | `integer`                 | Failed attempts so far. Default `0`.                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| `last_error`      | `text \| null`            | Message of the last failure, cut to 2000 characters.                                                                                                                                                                                                                                                                                                                                                                                                                             |
| `next_attempt_at` | `timestamptz \| null`     | Time of the next attempt after a failure. `null` means at `due_at`.                                                                                                                                                                                                                                                                                                                                                                                                              |
| `failed_at`       | `timestamptz \| null`     | Time at which the event was parked after its last allowed attempt failed.                                                                                                                                                                                                                                                                                                                                                                                                        |
| `created_at`      | `timestamptz`             | Creation timestamp.                                                                                                                                                                                                                                                                                                                                                                                                                                                              |

Current runtime behavior:

- A station hidden for inactivity has no wake row after its first wake while hidden; its player's
  return inserts one, due at once.
- Each station has at most one wake row (`station.wake.v1`), due at its wake instant
  (`nextWakeAt`, ADR-0003, section 3): the first instant at which the station changes without a
  command in a way that someone outside it may see, such as the finish of an upgrade, the end of a
  mining phase, the arrival or the return of a trade trip, a factory batch that finishes, or a
  change that writes a journal entry of a watched condition (`P4-07`): a job that becomes blocked,
  a throttle, storage over capacity or a burned resource that runs dry when it begins, and the
  summary of a condition record that closes. A factory cycle end that only adds outputs, a
  condition that comes back within its 30-minute hold, the close of a record that writes no entry
  and the instant burning brings the station back within its storage capacity are skipped. When
  nothing of that kind happens within the wake look-ahead (six to twelve hours), the row is due at
  the first change after it. Every
  settle writes it in step 5 (`DrizzleStationWakeSchedule`, `apps/api/src/infra/station-wake-schedule.ts`):
  `INSERT ... ON CONFLICT (idempotency_key) DO UPDATE` with the fixed key
  `station.wake.v1:<station id>`, which sets `due_at` and puts `attempts`,
  `last_error`, `next_attempt_at` and `failed_at` back to their defaults, so a wake parked after
  repeated failures is pending again. The update's `WHERE` skips a row that is already pending at
  that `due_at` with no failure, so a settle that does not move the wake writes nothing. When the
  station has no next change, the settle deletes the row. The existing unique index on
  `idempotency_key` is what keeps a station to one wake row; no other index exists for it. The
  payload is `{}`.
- The world-scoped rows are of six types. `world.idempotency_keys.cleanup.v1` has one row, whose
  `idempotency_key` is its event type. The world bootstrap inserts it with `ON CONFLICT DO NOTHING`,
  due at once. Its handler deletes the old `idempotency_keys` and moves the row one hour after its
  `due_at` (section `idempotency_keys`). Its payload is `{}`.
- `world.guests.cleanup.v1` has one row too, inserted the same way by the world bootstrap, with the
  payload `{}`. Its handler deletes up to 100 abandoned guests at the row's `due_at` (section
  `players`) and moves the row one hour after its `due_at`.
- `world.chat_messages.cleanup.v1` has one row too, inserted the same way, with the payload `{}`. Its
  handler deletes the old `chat_messages` (section `chat_messages`) and moves the row one hour after
  its `due_at`.
- `world.old_rows.cleanup.v1` has one row too, inserted the same way, with the payload `{}`. Its
  handler deletes a batch of ended `sessions`, expired `password_reset_tokens`, old `player_journal_entries` and old depleted
  `asteroid` rows with their finished `mining_operations`, and moves the row one hour after its
  `due_at` (`docs/architecture.md`, section 4.8).
- `world.asteroid_belt.top_up.v1` tops the asteroid belt up at the row's `due_at` (section
  `asteroid`). Its repeating row, `idempotency_key` the event type and payload
  `{ "trigger": "schedule" }`, is inserted by the world bootstrap like the cleanup row, and its
  handler moves it `asteroid_spawn_rules.top_up_interval_sec` of `gameconfig/map.json` after its
  `due_at`. A mining launch that reserves the last units of an asteroid inserts a row that runs
  once, due at the launch's instant, with the payload `{ "trigger": "depletion", "asteroid_id" }`,
  and the creation of a station inserts one with `{ "trigger": "station_created", "station_id" }`
  while the station scan guarantee of `map.json` is on; the handler gives that station the larger
  guarantee of a new one (`min_asteroids_at_creation`). The return of a hidden station inserts one
  with `{ "trigger": "station_returned", "station_id" }` under the same condition. They are inserted with
  `ON CONFLICT DO NOTHING` in the command's transaction, and the handler deletes them after the
  top-up. The new row waits for no lock, so the command's lock order is unchanged (ADR-0003,
  section 5).
- `contracts.week.open.v1` has one row, whose `idempotency_key` is its event type and payload `{}`.
  The world bootstrap inserts it with `ON CONFLICT DO NOTHING`, due at the `closes_at` of the
  contract week of the bootstrap's time. Its handler ensures the contract week of the clock's
  current time and moves the row to that week's `closes_at` (section `contract_weeks`).
- A row is pending while `failed_at` is `null`. A pending row is
  processed once its next attempt (`next_attempt_at`, or `due_at` before any failure) is at or
  before the clock time.
- A handler runs with the row's `due_at` as its effective time, not the time it is processed, and
  dates what it writes with it. The handler of `contracts.week.open.v1` dates nothing and is the
  one that reads the clock, to know which week is current.
- The processor reads the row's scope and `station_id` without a lock, then opens the handler's
  transaction. For a station-scoped row it takes the station lock (section "Row locks") and then
  claims the row; a world-scoped row is claimed directly. A row that is gone, no longer pending or
  due later by then was handled, deleted or moved while the processor waited: it is superseded and
  nothing runs.
- The handler deletes or rewrites the row in the same transaction as its changes. A row with an
  event type that has no handler, a handler of the other scope or an invalid payload is logged
  and deleted.
- A handler that throws rolls back everything it did. A second transaction then takes the same
  locks again and records the failure: `attempts` goes up by one, `last_error` holds the message
  and `next_attempt_at` is set 5, 10, 20 and then 40 seconds after the failure (the delay doubles
  and is capped at 5 minutes). The fifth failure sets `failed_at` instead, and the row is parked:
  it is never selected again and stays in the table for inspection. If the row was deleted or moved
  between the two transactions, nothing is recorded.
- The agent only selects rows whose `event_type` has a registered handler. A row of any other type
  is never processed and stays in the table.

### `player_journal_entries`

Purpose: player-facing history of completed gameplay events. The world-scoped event
`world.old_rows.cleanup.v1` deletes the entries older than `JOURNAL_RETENTION_DAYS` (90 by default)
before its `due_at`, except the first entry of each player that completes each objective or contract step.

Key constraints:

- Primary key: `id`
- Foreign keys: `player_id -> players.id`, `station_id -> stations.id`
- Indexes: `(player_id, occurred_at)`, `(station_id, occurred_at)`,
  `(player_id, event_type, occurred_at)` (`player_journal_entries_player_type_occurred_idx`), for the
  objectives, and `occurred_at` (`player_journal_entries_occurred_idx`), for the cleanup

| Column          | Type                 | Description                                          |
| --------------- | -------------------- | ---------------------------------------------------- |
| `id`            | `uuid`               | Journal entry id.                                    |
| `player_id`     | `uuid`               | Owning player id.                                    |
| `station_id`    | `uuid \| null`       | Related station id when applicable.                  |
| `event_type`    | `text`               | Stable event family key for future filtering.        |
| `importance`    | `journal_importance` | `info`, `important`, or `warning`.                   |
| `description`   | `text`               | Player-facing event text shown in the journal.       |
| `occurred_at`   | `timestamptz`        | Due time of the writing event; newest-first order.   |
| `metadata_json` | `jsonb`              | Structured event context, such as the building type. |
| `created_at`    | `timestamptz`        | Insert timestamp.                                    |

Readers: `GET /v1/journal/events` pages through a player's rows. `GET /v1/objectives` (roadmap item
`P8-01`, `DrizzleObjectiveJournal`) reads, for each objective of `gameconfig/objectives.json`, the
earliest `occurred_at` of the player's rows of one `event_type` whose `metadata_json` contains given
values (`@>`) and holds a number of at least a bound under a given key, such as `level`. It writes
nothing: the progress of the first session is the journal itself.

### `accounts`

Purpose: one balance of the double-entry ledger ([ADR-0008](adr/0008-currency-and-ledger.md)),
in whole credits.

Key constraints:

- Primary key: `id`
- Foreign key: `player_id -> players.id` (nullable, `ON DELETE SET NULL`)
- Unique `(player_id, kind)` where `player_id` is not null (`accounts_player_kind_unique_idx`): one
  wallet and one transit account per player
- Unique `kind` where `kind = 'treasury'` (`accounts_treasury_unique_idx`): one treasury
- Foreign key: `hub_id -> hubs.id` (nullable, no `ON DELETE` action)
- Unique `(hub_id, kind)` where `hub_id` is not null (`accounts_hub_kind_unique_idx`): one `hub`
  account per hub, and later one `contract` account per issuing hub
- Check `accounts_system_account_has_no_player_chk`: only a `wallet` or `transit` row has a
  `player_id`
- Check `accounts_hub_account_has_hub_chk`: a `hub` or `contract` row has a `hub_id`, and no other
  row has one
- Check `accounts_balance_non_negative_chk`: `balance >= 0`, except for the system accounts
  (`hub`, `contract`, `treasury`), whose negative balance is what they paid out to players
- Check `accounts_balance_safe_integer_chk`: `balance` between `-9007199254740991` and
  `9007199254740991`, so the API reads it as an exact JavaScript number

| Column       | Type           | Description                                                                                                     |
| ------------ | -------------- | --------------------------------------------------------------------------------------------------------------- |
| `id`         | `uuid`         | Account id. A transaction locks several accounts in ascending id.                                               |
| `kind`       | `account_kind` | `wallet`, `transit`, `hub`, `contract` or `treasury`.                                                           |
| `player_id`  | `uuid \| null` | Owner of a `wallet` or `transit` account; `null` for a system account and for the accounts of a deleted player. |
| `hub_id`     | `text \| null` | Hub of a `hub` or `contract` account; `null` for every other kind.                                              |
| `balance`    | `bigint`       | Credits, a whole number. Always the sum of the account's `ledger_entries`. Default `0`.                         |
| `created_at` | `timestamptz`  | Creation timestamp.                                                                                             |

Current runtime behavior:

- The world bootstrap inserts the treasury when it is missing, the `hub` account of each hub
  with the hub, and the `contract` account of each issuing hub of `gameconfig/contracts.json` after
  the hubs. The station repository posts the `contract_reward` of a delivery trip that a commit
  added from the contract account of each contract's issuer (`Ledger.findContractAccountIds`).
  The delivery commit of roadmap item `P6-18` adds those trips.
- `createStationForPlayer` opens a player's `wallet` and `transit` rows at zero, in the
  transaction that creates the station, and posts the starting grant into the wallet.
- Only `DrizzleLedger.post` (`apps/api/src/infra/ledger.ts`) changes a balance, in the
  transaction that appends the entries. The station repository reads the `wallet` and `transit`
  balances into the station aggregate and posts through it the `transit_release` of a trip that
  arrived, at a hub or at the cycler. No code deletes an account.

### `ledger_entries`

Purpose: the append-only postings of the ledger. Every movement of credits is two rows of one
kind: a negative one on the account the credits leave and a positive one on the account they
reach. The rows written for one cause share a `transaction_id` and sum to zero.

Key constraints:

- Primary key: `id` (`bigint`, generated always as identity)
- Foreign key: `account_id -> accounts.id` (no `ON DELETE` action)
- Indexes: `transaction_id`, `(account_id, effective_at, id)` for a player's entries, newest
  first, and `effective_at` for the money supply report
- Check `ledger_entries_amount_chk`: `amount <> 0`, between `-9007199254740991` and
  `9007199254740991`
- Trigger `ledger_entries_append_only` (function `ledger_entries_refuse_change`): any `UPDATE` or
  `DELETE` of a row fails with `restrict_violation`. `TRUNCATE`, which only a reset or a test runs,
  still works.
- Constraint trigger `ledger_entries_balanced_transaction` (function
  `ledger_entries_check_balanced`), `DEFERRABLE INITIALLY DEFERRED`: at commit, for every inserted
  row, the rows of its `transaction_id` must sum to zero, or the commit fails with
  `check_violation`. A transaction may insert its rows in any order.

| Column           | Type                | Description                                                                                                                                                                                       |
| ---------------- | ------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `id`             | `bigint`            | Entry id, increasing with insertion.                                                                                                                                                              |
| `transaction_id` | `uuid`              | The ledger transaction: every row written for one cause (a starting grant, a trip commit).                                                                                                        |
| `account_id`     | `uuid`              | The account whose balance the row changes.                                                                                                                                                        |
| `kind`           | `ledger_entry_kind` | Kind of the movement; its tag is a constant of the domain.                                                                                                                                        |
| `amount`         | `bigint`            | Signed credits, never zero: negative where credits leave, positive where they arrive.                                                                                                             |
| `effective_at`   | `timestamptz`       | Effective time of the command that wrote the row (ADR-0003, section 2), or, for a row that a settle writes, the instant of the change it applied: the trip's `arrive_at` for a `transit_release`. |
| `created_at`     | `timestamptz`       | Insert timestamp.                                                                                                                                                                                 |

What the database does not enforce:

- That a balance equals the sum of its entries. Nothing in the database ties `accounts.balance` to
  `ledger_entries`: an `UPDATE` of a balance, or an `INSERT` of an account with a balance, written
  beside `DrizzleLedger.post` would pass. The rule holds because `post` is the only writer, and
  `apps/api/src/infra/ledger.property.test.ts` checks it.
- That a movement follows the rule of its kind (a `starting_grant` from the treasury to a wallet,
  and so on). `ledgerPostings` of `@beltwork/domain` checks it before `post` writes.
- Anything against the owner of the tables or a superuser, and the API of the local stack connects
  as both (`docker-compose.yml`). Both triggers can be switched off
  (`ALTER TABLE ... DISABLE TRIGGER`, or `session_replication_role = replica` for a superuser), and
  `TRUNCATE ledger_entries` alone empties the ledger and leaves every balance as it was. The
  triggers guard against a bug in the API's code, not against someone with the database's
  credentials.

### `hubs`

Purpose: the trading hubs ([ADR-0009](adr/0009-hub-markets.md), section 1), one row per hub of
`gameconfig/hubs.json`. The name, the operator and the position stay in the config; the row is what
the hub lock locks and what the hub's other rows reference. The world bootstrap creates it, with
the hub's `hub` account, and nothing deletes it: a hub removed from the config keeps its rows and
is no longer listed or traded, and is listed again with the same stocks when the config names it
again (ADR-0009, section 4).

Key constraints:

- Primary key: `id`, the config id of the hub

| Column       | Type          | Description                          |
| ------------ | ------------- | ------------------------------------ |
| `id`         | `text`        | Config id, such as `ares_depot`.     |
| `created_at` | `timestamptz` | When the world bootstrap created it. |

### `hub_commodities`

Purpose: the state of each commodity of each hub (ADR-0009, sections 1 and 4): the stock and the
parameters last applied. There is no hub settle and no clock: the stored stock is the hub's state,
and it changes only when a trade is committed (D21). The hub lock covers these rows.

Key constraints:

- Primary key: `(hub_id, resource_id)`
- Foreign key: `hub_id -> hubs.id` (no `ON DELETE` action)
- Check `hub_commodities_stock_chk`: `stock` between `0` and `9007199254740991`
- Check `hub_commodities_parameters_chk`: `target_stock`, `max_stock` and `base_price` at least 1,
  `elasticity > 0`, `0 <= spread < 2`. The database does not require `target_stock < max_stock`,
  as the domain does not: the config schema does.

| Column         | Type               | Description                                                                            |
| -------------- | ------------------ | -------------------------------------------------------------------------------------- |
| `hub_id`       | `text`             | The hub.                                                                               |
| `resource_id`  | `text`             | The resource traded, an id of `resources.json`.                                        |
| `stock`        | `bigint`           | Whole units, never negative. Seeded at `target_stock`. May lie above `max_stock`.      |
| `target_stock` | `bigint`           | Parameter last applied: the stock at which the spot price is `base_price`.             |
| `max_stock`    | `bigint`           | Parameter last applied: the hub buys nothing that would take its stock above it.       |
| `base_price`   | `bigint`           | Parameter last applied: the spot price at `target_stock`, whole credits per unit.      |
| `elasticity`   | `double precision` | Parameter last applied: how fast the price moves with the stock.                       |
| `spread`       | `double precision` | Parameter last applied: `ask - bid` as a fraction of the spot price.                   |
| `hub_buys`     | `boolean`          | Parameter last applied: false for a good the hub sells and never buys.                 |
| `created_at`   | `timestamptz`      | When the world bootstrap created it. When and why it changed since is in `hub_trades`. |

Current runtime behavior:

- The world bootstrap (`bootstrapHubs`, `apps/api/src/application/hub/bootstrap-hubs.ts`) inserts
  every configured commodity that is missing, with its stock at `target_stock`. When the configured
  parameters of an existing row differ from the stored ones (`elasticity` and `spread` with the
  file's defaults applied, `hub_buys` true when absent), it stores the new ones under the hub lock,
  leaves the stock as it is, and writes one `retune` row to `hub_trades`, with the parameters it
  replaced. A row whose commodity left the config is kept as it is and is not traded or shown; when
  the config lists the commodity again, it is traded again from the stock that was kept.
- `GET /v1/hubs` prices the stored stock with the stored parameters, so a change of the config
  shows only after the bootstrap has stored it.
- `GET /v1/hubs` and `GET /v1/hubs/:hubId/commodities/:resource/history` read `hub_trades` without
  a lock for the 24-hour statistics and the price history. They show the stored `spot_price_after`
  and `spot_price_before`, and before the first row of a commodity its seed price, the base price
  at its target stock: the `previous_base_price` of its first `retune`, or its `base_price` when it
  has none.
- Only the trip commit of roadmap item `P6-05` changes a stock, under the hub lock, at the commit.
- The `occurred_at` of a commodity's rows in `hub_trades` never goes back. A writer reads the clock
  before it waits for the hub lock, so the one that writes second may hold the earlier clock time:
  `appendTrades` then stores the time of the commodity's last row. Time order is therefore commit
  order (`id`), and the last row in time order holds the current spot price.

### `hub_trades`

Purpose: what moved a hub stock or its price, in commit order (`id`): one row per trade line and
one `retune` row per change of parameters. The spot price after each row is stored, never
derived later, so a change of parameters does not rewrite the past. A `retune` row also keeps the
parameters it replaced: the trades before it were priced with those, the trades after the last
`retune` with the parameters on the `hub_commodities` row, and the seed of a commodity is the
`previous_target_stock` of its first `retune`, or its `target_stock` when it has none (ADR-0009,
section 4). No column names a player or a station, and no route shows one.

Key constraints:

- Primary key: `id` (`bigint`, generated always as identity)
- Foreign key: `(hub_id, resource_id) -> hub_commodities (hub_id, resource_id)` (no `ON DELETE`
  action, `hub_trades_hub_commodity_fk`)
- Index `hub_trades_hub_resource_occurred_idx` on `(hub_id, resource_id, occurred_at, id)`: the
  price history and the 24-hour market statistics (roadmap item `P6-08`) read with it the last row
  of a commodity at or before an instant and its rows in a time range
- Partial index `hub_trades_hub_resource_retune_idx` on `(hub_id, resource_id, occurred_at, id)`
  where `kind = 'retune'`: the same reads find with it the first `retune` of a commodity, whose
  `previous_base_price` is the seed price, without reading its trades
- Check `hub_trades_quantity_chk`: a `retune` row has `quantity = 0`, `total_credits = 0` and a
  `spot_price_before`; a `sale` or `purchase` row has `quantity >= 1`, `total_credits >= 0` and no
  `spot_price_before`
- Check `hub_trades_previous_parameters_chk`: a `retune` row has all six `previous_` columns, a
  `sale` or `purchase` row has none
- Check `hub_trades_amounts_chk`: `quantity`, `total_credits` and `stock_after` at most
  `9007199254740991`, `stock_after` at least 0

| Column                  | Type                       | Description                                                                                                                                   |
| ----------------------- | -------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------- |
| `id`                    | `bigint`                   | Order of insertion, which is the order of the commits.                                                                                        |
| `hub_id`                | `text`                     | The hub.                                                                                                                                      |
| `resource_id`           | `text`                     | The commodity.                                                                                                                                |
| `kind`                  | `hub_trade_kind`           | `sale`, `purchase` or `retune`.                                                                                                               |
| `quantity`              | `bigint`                   | Units traded; 0 for a `retune`.                                                                                                               |
| `total_credits`         | `bigint`                   | Proceeds of a sale or cost of a purchase before commission; 0 for a `retune`.                                                                 |
| `stock_after`           | `bigint`                   | The stock after the row; the unchanged stock for a `retune`.                                                                                  |
| `spot_price_before`     | `double precision \| null` | The spot price before a `retune`, under the old parameters; `null` for a trade.                                                               |
| `spot_price_after`      | `double precision`         | The spot price at `stock_after` under the parameters in force after the row.                                                                  |
| `previous_target_stock` | `bigint \| null`           | `target_stock` until a `retune`; `null` for a trade, like the five below.                                                                     |
| `previous_max_stock`    | `bigint \| null`           | `max_stock` until a `retune`.                                                                                                                 |
| `previous_base_price`   | `bigint \| null`           | `base_price` until a `retune`.                                                                                                                |
| `previous_elasticity`   | `double precision \| null` | `elasticity` until a `retune`.                                                                                                                |
| `previous_spread`       | `double precision \| null` | `spread` until a `retune`.                                                                                                                    |
| `previous_hub_buys`     | `boolean \| null`          | `hub_buys` until a `retune`.                                                                                                                  |
| `occurred_at`           | `timestamptz`              | Effective time of the commit or of the bootstrap run (the injected clock's time), or the time of the commodity's last row when that is later. |

Current runtime behavior:

- The world bootstrap writes the `retune` rows. The trip commit of roadmap item `P6-05` adds one
  `sale` or `purchase` row per trade line, dated at the commit, under the hub lock.

### `trade_trips`

Purpose: the freighter trips of a station: one freighter from the station to one destination and
back. The destination is a hub ([ADR-0009](adr/0009-hub-markets.md), section 5), with trade lines
priced at commit, or the Aldrin Cycler of a contract week
([ADR-0011](adr/0011-delivery-contracts.md), section 7), with delivery lines and the meeting point.
The rows are station-owned: the station lock covers them. The trip commit of roadmap item `P6-05`
inserts the trips to hubs, and the delivery commit of `P6-18` inserts the trips to the cycler.
Everything but `phase` is fixed at commit. The station repository
(`apps/api/src/infra/station-trade-trips.ts` holds its trip queries) loads every trip of the station that is not
`completed`, with its lines, into the station aggregate, and its save writes `phase` when the
settle moves it: to `returning` at `arrive_at`, when it posts the `transit_release` of what the
trip left in transit (net sale proceeds or the delivery reward), dated `arrive_at`, and to
`completed` at `return_at`, when the goods bought enter the inventory and the freighter is free.
The settle reads only these rows and the player's accounts: never the hub, the contract or the
contract week, and it never computes where the cycler is. A trip is never deleted while its station
exists: there is no recall (D20), and a completed trip stays as history.

Key constraints:

- Primary key: `id`
- Foreign keys: `station_id -> stations.id` (`ON DELETE CASCADE`), `hub_id -> hubs.id` and
  `contract_week_id -> contract_weeks.id` and `help_request_id -> help_requests.id` (no `ON DELETE` action)
- Index `trade_trips_station_active_idx` on `(station_id)` where `phase <> 'completed'`, by which
  the repository loads the active trips of a station and `GET /v1/map/ships` those of every station
- Index `trade_trips_station_launched_idx` on `(station_id, launched_at, id)`, by which
  `GET /v1/trade/trips` reads the latest completed trips of a station
- Unique index `trade_trips_id_contract_week_unique_idx` on `(id, contract_week_id)`, the target of
  `trade_trip_lines_trip_week_fk`
- Check `trade_trips_destination_chk`: exactly one of `hub_id`, `contract_week_id` and
  `help_request_id` is set
- Check `trade_trips_meeting_point_chk`: `meet_x` and `meet_y` are set exactly when
  `hub_id` is not
- Check `trade_trips_legs_chk`: `arrive_at >= launched_at`, `return_at >= arrive_at`, and for a trip
  to a hub `return_at - arrive_at = arrive_at - launched_at`, two legs of one duration. The return
  leg of a trip to the cycler starts at the meeting point and may differ from its outbound leg,
  which met a moving cycler.

| Column             | Type               | Description                                                                                                                                                                  |
| ------------------ | ------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `id`               | `uuid`             | Trip id.                                                                                                                                                                     |
| `station_id`       | `uuid`             | Owning station.                                                                                                                                                              |
| `hub_id`           | `text`             | Destination hub of a trip to a hub; null for a trip to the cycler.                                                                                                           |
| `contract_week_id` | `uuid`             | The contract week whose cycler a delivery trip meets; null for a trip to a hub.                                                                                              |
| `help_request_id`  | `uuid`             | The request that a help trip answers; null for the other trips.                                                                                                              |
| `meet_x`           | `double precision` | Where a delivery trip meets the cycler, at `arrive_at` (`meetCycler`), or where the station that a help trip flies to was at the launch; null for a trip to a hub.           |
| `meet_y`           | `double precision` |                                                                                                                                                                              |
| `phase`            | `trade_trip_phase` | `outbound`, `returning` or `completed`.                                                                                                                                      |
| `launched_at`      | `timestamptz`      | Effective time of the commit.                                                                                                                                                |
| `arrive_at`        | `timestamptz`      | The freighter reaches its destination: `launched_at` plus one leg for a hub, the meeting time of `meetCycler` for the cycler. The credits left in transit are released then. |
| `return_at`        | `timestamptz`      | The freighter is home and free: `arrive_at` plus one leg for a hub, plus the flight from the meeting point for the cycler. The goods bought enter the inventory then.        |
| `created_at`       | `timestamptz`      | Creation timestamp.                                                                                                                                                          |
| `updated_at`       | `timestamptz`      | Last update timestamp: the instant the station was settled to when the phase was last written.                                                                               |

### `trade_trip_lines`

Purpose: the lines of a trip, one per resource, with the amount that the commit fixed (D19): the
price of a sale or a purchase at a hub, or the reward of a delivery to a contract. What the trip
leaves in transit, and so releases at `arrive_at`, follows from them alone: the total minus the
commission of the sale lines, plus the rewards of the delivery lines, minus the totals of the
purchase lines, and zero if that is negative (ADR-0009, section 6, and ADR-0011, section 7). The
goods of the purchase lines enter the inventory at `return_at`, above the storage capacity too
(D7). The domain keeps the sale and purchase lines on trips to a hub and the delivery lines on
trips to the cycler. The database ties a delivery line to its trip: the line repeats its trip's
contract week, and two composite foreign keys check that the trip has that week and that the
contract belongs to it, so a trip to a hub carries no delivery line and a delivery line names no
contract of another week. Nothing in the database keeps a sale or a purchase line off a trip to the
cycler. The rows never change after the commit.

Key constraints:

- Primary key: `(trip_id, resource_id)`: a resource appears at most once in a trip
- Foreign keys: `trip_id -> trade_trips.id` (`ON DELETE CASCADE`);
  `trade_trip_lines_trip_week_fk`, `(trip_id, contract_week_id) -> trade_trips (id, contract_week_id)`
  (`ON DELETE CASCADE`); and `trade_trip_lines_contract_week_fk`,
  `(contract_id, contract_week_id) -> contracts (id, contract_week_id)` (no `ON DELETE` action).
  Both composite keys are checked only on a delivery line: a sale or a purchase line has a null
  `contract_week_id`, and a key with a null column is not checked (`MATCH SIMPLE`)
- Check `trade_trip_lines_amounts_chk`: `quantity` from 1 to `9007199254740991`, `total_credits`
  from 0 to `9007199254740991`, and `commission_credits` from 0 to `total_credits`
- Check `trade_trip_lines_purchase_commission_chk`: only a `sale` line has a commission
- Check `trade_trip_lines_contract_chk`: `contract_id` is set exactly on a `deliver` line. It compares
  `side` as text, because PostgreSQL refuses a literal of an enum value that the same transaction adds.
- Check `trade_trip_lines_contract_week_chk`: `contract_week_id` is set exactly when `contract_id`
  is

| Column               | Type         | Description                                                                                                                                      |
| -------------------- | ------------ | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| `trip_id`            | `uuid`       | The trip.                                                                                                                                        |
| `resource_id`        | `text`       | The commodity, or the resource a contract asks for.                                                                                              |
| `side`               | `trade_side` | `sale` or `purchase` on a trip to a hub, `deliver` on a trip to the cycler, `help` on one to another station.                                    |
| `contract_id`        | `uuid`       | The contract a `deliver` line delivered to; null for a sale or a purchase.                                                                       |
| `contract_week_id`   | `uuid`       | The week of that contract, which is the week of the line's trip; null for a sale or a purchase.                                                  |
| `quantity`           | `bigint`     | Whole units.                                                                                                                                     |
| `total_credits`      | `bigint`     | Final proceeds of a sale or cost of a purchase, before commission, or the reward of a delivery (`quantity * reward_per_unit`), in whole credits. |
| `commission_credits` | `bigint`     | Commission of a sale in whole credits; 0 for a purchase and a delivery.                                                                          |

### `help_requests`

Purpose: the help crates that players asked for ([ADR-0023](adr/0023-help-crates.md)). A request is open
while `sent_at` is null and `expires_at` is in the future; nothing writes the row when it expires. The lock of the station of `player_id` covers the row: the sender takes it
too. The settle of the receiver adds the goods at `arrive_at` and sets `received_at`.

Key constraints:

- Primary key: `id`
- Foreign keys: `player_id -> players.id` and `sender_player_id -> players.id` (`ON DELETE SET NULL`)
- Index `help_requests_open_idx` on `(player_id, expires_at)` where `sent_at` is null, for the map
- Index `help_requests_incoming_idx` on `player_id` where the crate was sent and not received, for the settle
- Index `help_requests_player_requested_idx` on `(player_id, requested_at)`, for the requests of the day
- Index `help_requests_sender_idx` on `sender_player_id`, for the recount of the belt reputation
- Check `help_requests_reputation_chk`: `reputation` is not negative
- Check `help_requests_expiry_chk`: `expires_at` is after `requested_at`
- Check `help_requests_sent_chk`: `sent_at` and `arrive_at` are set together, in order and with the
  request still open, and only then a sender and `received_at`

| Column             | Type          | Description                                                     |
| ------------------ | ------------- | --------------------------------------------------------------- |
| `id`               | `uuid`        | Request id.                                                     |
| `player_id`        | `uuid`        | Who asked. Null once they are deleted.                          |
| `resources`        | `jsonb`       | The goods, as `{ resource_key, amount }`, fixed by the request. |
| `reputation`       | `bigint`      | What the sender gets, fixed by the request.                     |
| `requested_at`     | `timestamptz` | It counts for the day it lies in.                               |
| `expires_at`       | `timestamptz` | From then on nobody can send the crate.                         |
| `sender_player_id` | `uuid`        | Who sent the crate. Null before, and once they are deleted.     |
| `sent_at`          | `timestamptz` | When the freighter left.                                        |
| `arrive_at`        | `timestamptz` | When the crate reaches the station.                             |
| `received_at`      | `timestamptz` | The settle instant that added the goods to the inventory.       |

### `player_connection_days`

Purpose: one row per player and UTC day on which the player connected (D32,
[ADR-0011](adr/0011-delivery-contracts.md), section 5). The last connection date alone cannot be
counted per day, since each connection overwrites it; these rows are written at the moment of the
connection and never change, so the seven days before a contract week are complete when its
contracts are created.

Key constraints:

- Primary key: `(player_id, day)`: one row per player and day
- Foreign key: `player_id -> players.id` (`ON DELETE CASCADE`)
- Index `player_connection_days_day_idx` on `day`, for the count of a week

| Column      | Type   | Description                  |
| ----------- | ------ | ---------------------------- |
| `player_id` | `uuid` | The player.                  |
| `day`       | `date` | The UTC day of a connection. |

Current runtime behavior:

- The authentication step inserts the row of the request's day, with `ON CONFLICT DO NOTHING`, in
  the statement that moves `players.last_seen_at`, when the stored `last_seen_at` was `null` or lay
  in an earlier UTC day (section `players`). So a row for a player and a day exists exactly when the
  player's last connection date lay in that day at some moment. Guests get rows too.
- The creation of a contract week counts the rows of the seven UTC days before its `opens_at` whose
  player is not a guest (`DrizzlePlayerActivity`, `apps/api/src/infra/player-connections.ts`). The
  count joins the player's current `auth_type`, so a guest who registers is counted with all their
  earlier days. Bot players are counted while `population.count_in_contract_budgets` of
  `gameconfig/bots.json` is on.

### `contract_weeks`

Purpose: the contract weeks ([ADR-0011](adr/0011-delivery-contracts.md), section 2), one row per ISO
week in UTC that has contracts, with the path of its Aldrin Cycler. The row is what the cycler lock
locks (section "Row locks"). Rows are never changed or deleted.

Key constraints:

- Primary key: `id`
- Unique index `contract_weeks_opens_at_unique_idx` on `opens_at`: one row per week
- Check `contract_weeks_iso_week_chk`: `opens_at` is a Monday at 00:00 UTC and `closes_at` is
  `opens_at` plus seven days

| Column       | Type               | Description                                                |
| ------------ | ------------------ | ---------------------------------------------------------- |
| `id`         | `uuid`             | Week id.                                                   |
| `opens_at`   | `timestamptz`      | Monday at 00:00 UTC.                                       |
| `closes_at`  | `timestamptz`      | `opens_at` plus seven days, the next week's `opens_at`.    |
| `entry_x`    | `double precision` | Where the cycler is at `opens_at`, on one side of the map. |
| `entry_y`    | `double precision` |                                                            |
| `exit_x`     | `double precision` | Where the cycler is at `closes_at`, on the opposite side.  |
| `exit_y`     | `double precision` |                                                            |
| `created_at` | `timestamptz`      | Insert timestamp: when a caller first needed the week.     |

Current runtime behavior:

- `ensureContractWeek` (`apps/api/src/application/contract/ensure-contract-week.ts`) creates a
  week and its contracts in one transaction: it reads the week without a lock and stops when it
  exists; it locks the predecessor week with the cycler lock; it stops, creating nothing, when a
  later week exists; it inserts the row with `ON CONFLICT DO NOTHING` on `opens_at`, with the path
  that `cyclerPath` of `@beltwork/domain` draws from `cycler.seed`, `cycler.edge_margin_permille`,
  the map bounds and `opens_at`; and it inserts one contract per template (section `contracts`).
  Two callers for one week therefore create one row and one set of contracts.
- Three callers use it: the world bootstrap, for the week of its time; the handler of
  `contracts.week.open.v1`, for the week of the clock's time; and, from roadmap items `P6-18` and
  `P7-11`, the read routes of the current week, through `currentContractWeek`, when the week has no
  row. A week in which no caller ran has no row.
- The path is stored, never recomputed: a later change of the seed, the margin or the map moves no
  cycler. The cycler's position is a function of the row and the time (`cyclerPosition`), and
  nothing writes it.

### `contracts`

Purpose: the delivery contracts ([ADR-0011](adr/0011-delivery-contracts.md), section 1): one row per
contract week since 2027-01-01, whose template (issuing hub and resource) takes its turn, and one per
template in older weeks. The reward, the demand, the budget and the
count they were sized from are fixed when the row is created. Rows are never deleted.

Key constraints:

- Primary key: `id`
- Foreign keys: `contract_week_id -> contract_weeks.id` and `hub_id -> hubs.id` (no `ON DELETE`
  action)
- Unique index `contracts_week_hub_resource_unique_idx` on `(contract_week_id, hub_id, resource_id)`
- Index `contracts_hub_resource_idx` on `(hub_id, resource_id)`, for the predecessor of a template
- Unique index `contracts_id_contract_week_unique_idx` on `(id, contract_week_id)`, the target of
  `trade_trip_lines_contract_week_fk`
- Check `contracts_terms_chk`: `reward_per_unit` and `demand_units` at least 1, `budget_credits` at
  least `reward_per_unit`, `active_player_days` at least 1, and the amounts at most
  `9007199254740991`
- Check `contracts_committed_units_chk`: `committed_units` between 0 and `demand_units`
- Check `contracts_filled_at_chk`: `filled_at` is set exactly when `committed_units` equals
  `demand_units`

| Column               | Type                  | Description                                                                                                 |
| -------------------- | --------------------- | ----------------------------------------------------------------------------------------------------------- |
| `id`                 | `uuid`                | Contract id.                                                                                                |
| `contract_week_id`   | `uuid`                | The week, which gives `opens_at` and `closes_at`.                                                           |
| `hub_id`             | `text`                | The issuing hub, whose `contract` account pays the reward.                                                  |
| `resource_id`        | `text`                | The resource requested, an id of `resources.json`.                                                          |
| `reward_per_unit`    | `bigint`              | Whole credits per unit delivered, in the price range of the template.                                       |
| `demand_units`       | `bigint`              | Whole units requested: `floor(budget_credits / reward_per_unit)`.                                           |
| `budget_credits`     | `bigint`              | `floor(base_budget_credits * active_player_days / 7)`.                                                      |
| `active_player_days` | `integer`             | Connection days of registered players over the seven UTC days before the week, at least the config's floor. |
| `committed_units`    | `bigint`              | Whole units delivered so far, the sum of the contributions. Default `0`.                                    |
| `filled_at`          | `timestamptz \| null` | Commit time of the delivery that reached the demand; `null` while the contract is not full.                 |
| `created_at`         | `timestamptz`         | Insert timestamp.                                                                                           |

Current runtime behavior:

- `ensureContractWeek` inserts the contract of a new week. For the template of
  `gameconfig/contracts.json` whose turn it is, it reads the predecessor, the template's latest contract in a week
  that opened earlier however old, and sizes the new one with `sizeContract` of `@beltwork/domain`
  from the predecessor's reward, demand, progress and fill time and the count of active player days
  (section `player_connection_days`). All of them are final once the week before is over, but for
  the two small exceptions of ADR-0011, section 6: a guest who registers later is then counted, and
  a connection of the last instant of Sunday can commit after a creation at the boundary. A
  template without a predecessor starts at its `seed_price_credits`. A change of the config alters no existing row.
- Only the delivery commit (`commitDeliveryTripForPlayer`, roadmap item `P6-18`) changes
  `committed_units` and `filled_at`, under the cycler lock of the contract's week, in the
  transaction that writes the trip. `DrizzleContractRepository.recordDelivery` raises
  `committed_units` with a condition on the value the commit read, and writes `filled_at`, the
  commit time, in the commit that reaches the demand. Once a later week exists, no commit changes
  a contract of the earlier week (`contract_closed`).
- `GET /v1/contracts` and `GET /v1/contracts/:contractId/leaderboard` read the rows without a
  lock.

### `contract_contributions`

Purpose: what one player has delivered to one contract, the rows of its leaderboard
([ADR-0011](adr/0011-delivery-contracts.md), section 8). Rows are never deleted.

Key constraints:

- Foreign keys: `contract_id -> contracts.id` (no `ON DELETE` action) and
  `player_id -> players.id` (`ON DELETE SET NULL`)
- Unique index `contract_contributions_contract_player_unique_idx` on `(contract_id, player_id)`
- Index `contract_contributions_leaderboard_idx` on `contract_id`, `units` descending,
  `reached_at` and `player_id`: the order of the leaderboard
- Index `contract_contributions_player_idx` on `player_id`, for the recount of the reputation
- Check `contract_contributions_reputation_bonus_chk`: `reputation_bonus` is not negative
- Check `contract_contributions_units_chk`: `units` from 1 to `9007199254740991`

| Column             | Type           | Description                                                            |
| ------------------ | -------------- | ---------------------------------------------------------------------- |
| `contract_id`      | `uuid`         | The contract.                                                          |
| `player_id`        | `uuid \| null` | The contributor; `null` once the player was deleted.                   |
| `units`            | `bigint`       | Whole units the player has delivered to the contract.                  |
| `reached_at`       | `timestamptz`  | Commit time of the player's latest delivery to the contract.           |
| `reputation_bonus` | `bigint`       | The bonus, in points, the player got when the week ended. Default `0`. |

Current runtime behavior:

- Only the delivery commit of roadmap item `P6-18` writes a row, for its own player only, under the
  cycler lock of the contract's week: `DrizzleContractRepository.addContribution` inserts the row
  or adds the units to it, and sets `reached_at` to the commit time. A guest's deliveries count
  like anyone's.
- The creation of the next week writes `reputation_bonus` of the top contributors once
  (`awardReputationBonuses`), under the cycler lock of the closed week.
- `DrizzleContractRepository.findContribution` reads one player's row with its rank, for the
  caller's contribution in `GET /v1/contracts`.
- `DrizzleContractRepository.readLeaderboard` reads a page of a contract's board in the order of
  `rankContributions` of `@beltwork/domain`: more units first, then the earlier `reached_at`, then
  the player id, with the rows of deleted players last among equals.

### `sessions`

Purpose: server-side auth sessions. The world-scoped event `world.old_rows.cleanup.v1` deletes a
session one day after it expired or was revoked.

Key constraints:

- Primary key: `id`
- Foreign key: `player_id -> players.id`
- Unique `session_token`
- Indexes: `player_id`, `(expires_at, revoked_at)`, and `(revoked_at)` where it is not null
  (`sessions_revoked_idx`), both for the cleanup

| Column          | Type                  | Description                                                                                                                                                 |
| --------------- | --------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `id`            | `uuid`                | Session id.                                                                                                                                                 |
| `player_id`     | `uuid`                | Signed-in player.                                                                                                                                           |
| `session_token` | `text`                | Random token (32 bytes, base64url) that the signed session cookie carries.                                                                                  |
| `created_at`    | `timestamptz`         | Creation timestamp.                                                                                                                                         |
| `expires_at`    | `timestamptz`         | 30 days after the last visit. An expired session is not accepted.                                                                                           |
| `revoked_at`    | `timestamptz \| null` | Revocation time: logout, a later sign-in in the same browser, or a change of credentials (`docs/route.md`, section 1.2). A revoked session is not accepted. |

### `password_reset_tokens`

Purpose: the links of the password reset emails that still work. Added by migration
`0038_password_reset_tokens.sql`.

Key constraints:

- Primary key: `id`
- Foreign key: `player_id -> players.id`
- Unique `token_hash`
- Indexes: `player_id`, and `expires_at` for the cleanup

| Column       | Type          | Description                                                            |
| ------------ | ------------- | ---------------------------------------------------------------------- |
| `id`         | `uuid`        | Row id.                                                                |
| `player_id`  | `uuid`        | The player whose password the link sets.                               |
| `token_hash` | `text`        | SHA-256 (hex) of the token. The token itself is only in the email.     |
| `created_at` | `timestamptz` | When the link was made. The next email waits until 2 minutes after it. |
| `expires_at` | `timestamptz` | One hour later. An expired token is not accepted.                      |

Using a token deletes every row of its player, and so does saving an email and a password. The row of
an email that could not be sent is deleted at once. The world-scoped event
`world.old_rows.cleanup.v1` deletes the expired ones.

### `idempotency_keys`

Purpose: the response of each idempotent command a player sent with an `Idempotency-Key` header
(`docs/route.md`, section 1.10), so that a repeated request gets the same response and the command
runs once. Added by migration `0013_idempotency_keys.sql`.

Key constraints:

- Primary key: `(player_id, key)`, named `idempotency_keys_pkey`
- Foreign key: `player_id -> players.id`
- Index `idempotency_keys_created_at_idx` on `created_at`, for the cleanup
- Check `idempotency_keys_key_length_chk`: `key` has 1 to 255 characters

| Column          | Type          | Description                                                                                                                                        |
| --------------- | ------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| `player_id`     | `uuid`        | Player who sent the key.                                                                                                                           |
| `key`           | `text`        | The `Idempotency-Key` header, as sent.                                                                                                             |
| `route`         | `text`        | Route of the command, `"<METHOD> <path pattern>"`, such as `POST /v1/mining/operations`.                                                           |
| `request_hash`  | `text`        | SHA-256 (hex) of the route and of the parsed path parameters, query and body. A request with the same key and another hash is refused.             |
| `response_body` | `json`        | The `200` body sent for the command. `json`, not `jsonb`, so that the text keeps its key order and a replay sends the same bytes.                  |
| `created_at`    | `timestamptz` | Effective time of the command (the clock time of the request), not the database's `now()`. The cleanup compares it with the `due_at` of its event. |

Current runtime behavior:

- A command reads the key and, when it is unused, writes the row in its own transaction, after it
  has taken the station lock of the player's station (`DrizzleIdempotencyKeys`,
  `apps/api/src/infra/idempotency-keys.ts`). The row therefore exists exactly when the command
  committed: a refused command rolls it back with everything else. The station lock covers the
  player's keys (section "Row locks"), so the insert never meets a conflict; were that rule broken,
  the primary key would refuse the second row.
- No status is stored: only a command that succeeded writes a row, and success is always `200`.
- The world-scoped event `world.idempotency_keys.cleanup.v1` deletes the rows whose `created_at`
  is more than `IDEMPOTENCY_KEY_RETENTION_HOURS` (24 by default) before its `due_at`, then moves its
  own row one hour later. It holds no station lock. The rows it deletes are locked by no command:
  a command only reads a key without a lock and inserts a key it found unused, so the delete waits
  for nobody, and a command that reads a key while it is deleted either replays it or finds it
  gone.

### `chat_messages`

Purpose: the messages of the world chat, one conversation of every player (`docs/route.md`, section
1.16). A message is never changed. Added by migration `0028_chat_messages.sql`.

Key constraints:

- Primary key: `id`
- No foreign key on `player_id`: it stays when a guest is deleted, so that their messages stay hidden
  from the players who blocked them
- Index `chat_messages_player_sent_at_idx` on `player_id`, `sent_at`, for the deletion of a player and
  for a block
- Index `chat_messages_sent_at_idx` on `sent_at`, for the cleanup
- Check `chat_messages_body_chk`: `body` has 1 to 280 characters

| Column        | Type          | Description                                                                        |
| ------------- | ------------- | ---------------------------------------------------------------------------------- |
| `id`          | `bigint`      | Identity, always generated. It is the cursor of the readers.                       |
| `player_id`   | `uuid`        | The author, who may be deleted. `null` for guests deleted before migration `0044`. |
| `author_name` | `text`        | The author's display name when they posted.                                        |
| `body`        | `text`        | The normalized text, on one line.                                                  |
| `sent_at`     | `timestamptz` | The clock time of the post, not the database's `now()`.                            |

Current runtime behavior:

- A post (`postChatMessage`, `apps/api/src/services/chat.service.ts`) takes the `chatPost` advisory
  lock and a key share lock on its author, checks that the player is not banned or suspended (`chat_standings`), inserts the row and sends the
  `chat` notification, in one transaction. Posts therefore run one at a time: ids become visible in
  their order, so a reader of the messages after an id misses none. It takes no station lock.
- The world-scoped event `world.chat_messages.cleanup.v1` deletes the rows whose `sent_at` is more
  than `CHAT_MESSAGE_RETENTION_DAYS` (30 by default) before its `due_at`.
- The deletion of an account deletes the player's messages and the blocks of them. The deletion of a guest keeps them.
- A decision on a report (`chat_reports`) deletes one message or all of an author, under the
  `chatPost` lock.

### `chat_standings`

Purpose: where each player who ever sent a chat message stands with the pace limit and the bans of
the world chat (`docs/route.md`, section 1.16). Added by migration `0031_chat_standings.sql`.

Key constraints:

- Primary key: `player_id`
- Foreign key: `player_id -> players.id`, `ON DELETE CASCADE`

| Column            | Type                  | Description                                                                               |
| ----------------- | --------------------- | ----------------------------------------------------------------------------------------- |
| `player_id`       | `uuid`                | The player.                                                                               |
| `recent_attempts` | `timestamptz[]`       | When their latest messages were sent, posted or not. `CHAT_POST_MAX` entries at most.     |
| `ban_count`       | `integer`             | Bans in a row, which set the length of the next one.                                      |
| `banned_until`    | `timestamptz \| null` | End of the last ban, `null` for a player who never had one.                               |
| `suspended_at`    | `timestamptz \| null` | When the publisher last stopped the player from posting, `null` for never or once lifted. |
| `suspended_until` | `timestamptz \| null` | End of that suspension, `null` when only the publisher ends it.                           |

Current runtime behavior (`apps/api/src/services/chat-standing.service.ts`):

- Before a message is checked, a transaction creates the row if it is missing, locks it
  (`lockChatStanding`), refuses a banned player and one over the pace limit, and adds the message to
  `recent_attempts`.
- When the check refuses the message, a second transaction locks the row and sets the ban. A message
  refused while its author is already banned was sent before the ban, and does not lengthen it.
- A decision on a report sets or clears the suspension. It is apart from the bans, so the check
  neither shortens nor lengthens it.

### `chat_blocks`

Purpose: the players whose chat messages a player does not want to see (`docs/route.md`, section 1.16).
Added by migration `0044_chat_reports_and_blocks.sql`.

Key constraints:

- Primary key: `player_id`, `blocked_player_id`
- Foreign key: `player_id -> players.id`, `ON DELETE CASCADE`. `blocked_player_id` has none, like the
  author of a message
- Check `chat_blocks_not_self_chk`: a player does not block themselves

| Column              | Type          | Description                                           |
| ------------------- | ------------- | ----------------------------------------------------- |
| `player_id`         | `uuid`        | The player who blocked.                               |
| `blocked_player_id` | `uuid`        | The author they blocked, who may be deleted.          |
| `blocked_name`      | `text`        | The name on the author's latest message at that time. |
| `blocked_at`        | `timestamptz` | The clock time of the block.                          |

### `chat_reports`

Purpose: the reports of chat messages, one per message and player who reported it
(`docs/architecture.md`, section 4.22). Added by migration `0044_chat_reports_and_blocks.sql`.

Key constraints:

- Primary key: `id`
- Foreign key: `reporter_id -> players.id`, `ON DELETE SET NULL`. `message_id` and
  `reported_player_id` have none: the message may be deleted first, and a guest may leave
- Unique index `chat_reports_message_reporter_uq` on `message_id`, `reporter_id`
- Unique index `chat_reports_token_hash_uq` on `token_hash`
- Indexes `chat_reports_reporter_idx` and `chat_reports_reported_player_idx`, for the deletion of a
  player, and `chat_reports_created_at_idx`, for the cleanup

| Column                           | Type                          | Description                                                                        |
| -------------------------------- | ----------------------------- | ---------------------------------------------------------------------------------- |
| `id`                             | `uuid`                        | The report.                                                                        |
| `message_id`                     | `bigint`                      | The message.                                                                       |
| `reporter_id`                    | `uuid \| null`                | Who reported it, `null` once they are deleted.                                     |
| `reported_player_id`             | `uuid \| null`                | The author, who may be deleted.                                                    |
| `author_name`, `body`, `sent_at` | `text`, `text`, `timestamptz` | A copy of the message.                                                             |
| `reason`                         | `text`                        | `abuse`, `sexual`, `spam` or `other`.                                              |
| `created_at`                     | `timestamptz`                 | The clock time of the report.                                                      |
| `token_hash`                     | `text \| null`                | SHA-256 of the token in the publisher's email, `null` for a report that sent none. |

Current runtime behavior:

- The deletion of an account deletes the reports about the player.
- `world.chat_messages.cleanup.v1` deletes the reports older than `CHAT_REPORT_RETENTION_DAYS` (365 by
  default), but not those about a player who is still suspended.

### `bot_players`

Purpose: the players that the bots process plays ([ADR-0015](adr/0015-bot-players.md)). A bot is an
ordinary player with a row here, and this table is the only place that tells the two apart. No route
of the API reads it. Added by migration `0029_bot_players.sql`, like the three tables that follow.

Key constraints:

- Primary key: `player_id`
- Foreign key: `player_id -> players.id` (`ON DELETE CASCADE`)
- Index `bot_players_status_next_session_idx` on `(status, next_session_at)`, for the due sessions

| Column                 | Type                  | Description                                                                                                     |
| ---------------------- | --------------------- | --------------------------------------------------------------------------------------------------------------- |
| `player_id`            | `uuid`                | The player.                                                                                                     |
| `profile_id`           | `text`                | Id of its profile in `gameconfig/bots.json`.                                                                    |
| `status`               | `bot_status`          | `active` or `retired`.                                                                                          |
| `chats`                | `boolean`             | Whether it chats, drawn at its creation from its profile.                                                       |
| `character`            | `jsonb \| null`       | How it plays and types, written by the model; `null` before that. Added by migration `0030_bot_characters.sql`. |
| `memory`               | `text`                | The text that its strategy and chat calls share.                                                                |
| `strategy`             | `jsonb \| null`       | Its current strategy; `null` before the first one.                                                              |
| `last_chat_message_id` | `bigint \| null`      | The last chat message it has read.                                                                              |
| `next_session_at`      | `timestamptz \| null` | Start of its next session; `null` once retired.                                                                 |
| `next_session_minutes` | `integer \| null`     | Length of its next session.                                                                                     |
| `created_at`           | `timestamptz`         | Creation, by the clock of the bots process.                                                                     |
| `retired_at`           | `timestamptz \| null` | Retirement.                                                                                                     |
| `retired_reason`       | `text \| null`        | `real_players_joined` or `daily_replacement`.                                                                   |

Current runtime behavior:

- The row is written in the transaction that inserts the player, so a bot is never counted as a
  real player. The station follows in the transaction of its own service, and the population loop
  completes a bot that a crash left without one.
- The time of the last daily replacement is read from `retired_at` and `retired_reason`. Rows of
  retired bots are therefore kept.
- Retiring a bot revokes its rows in `sessions`.

### `bot_sessions`

Purpose: the play sessions of the bots, for the operator. The bots process deletes a session, with
its actions and calls, `ai.log_retention_days` after it started.

Key constraints:

- Primary key: `id`
- Foreign key: `player_id -> bot_players.player_id` (`ON DELETE CASCADE`)
- Indexes: `bot_sessions_player_started_idx` on `(player_id, started_at)` and
  `bot_sessions_started_idx` on `started_at`

| Column           | Type                  | Description                                                                                                  |
| ---------------- | --------------------- | ------------------------------------------------------------------------------------------------------------ |
| `id`             | `uuid`                | Session id. Not a session of `sessions`: a sign-in lasts for many of these.                                  |
| `player_id`      | `uuid`                | The bot.                                                                                                     |
| `status`         | `bot_session_status`  | State of the session.                                                                                        |
| `started_at`     | `timestamptz`         | Start.                                                                                                       |
| `planned_end_at` | `timestamptz`         | When it ends unless it is interrupted.                                                                       |
| `ended_at`       | `timestamptz \| null` | End. For a session that a crash cut short, the earlier of the planned end and the start of the next process. |
| `error`          | `text \| null`        | Message of the error that ended a `failed` session.                                                          |

### `bot_ai_calls`

Purpose: every call to the language model with its full prompt and answer, in the order of `id`.
Prompts of chat calls hold what players wrote in the chat. The calls of a UTC day, but those with the
status `budget`, are counted against `ai.max_calls_per_day`.

Key constraints:

- Primary key: `id`
- Foreign key: `session_id -> bot_sessions.id` (`ON DELETE CASCADE`)
- Indexes: `bot_ai_calls_session_idx` on `(session_id, id)` and `bot_ai_calls_started_idx` on
  `started_at`

| Column                                                 | Type              | Description                                                                                     |
| ------------------------------------------------------ | ----------------- | ----------------------------------------------------------------------------------------------- |
| `id`                                                   | `bigint`          | Call id.                                                                                        |
| `session_id`                                           | `uuid`            | The session.                                                                                    |
| `purpose`                                              | `text`            | `character`, `strategy` or `chat`.                                                              |
| `model`                                                | `text`            | Provider and model.                                                                             |
| `status`                                               | `text`            | `ok`, `invalid_output`, `refused`, `truncated`, `timeout`, `rate_limited`, `error` or `budget`. |
| `system_prompt`, `prompt`                              | `text`            | The stable and the changing part of the prompt.                                                 |
| `response_text`                                        | `text \| null`    | The answer as received.                                                                         |
| `parsed`                                               | `jsonb \| null`   | The validated answer.                                                                           |
| `error`                                                | `text \| null`    | What went wrong.                                                                                |
| `input_tokens`, `cached_input_tokens`, `output_tokens` | `integer \| null` | Token counts; `null` where the provider reports none.                                           |
| `started_at`                                           | `timestamptz`     | Start of the call.                                                                              |
| `latency_ms`                                           | `integer`         | Time to the answer.                                                                             |
| `memory_before`, `memory_after`                        | `text`            | The bot's memory around the call.                                                               |

### `bot_actions`

Purpose: what the bots did or tried in the game, in the order of `id`.

Key constraints:

- Primary key: `id`
- Foreign key: `session_id -> bot_sessions.id` (`ON DELETE CASCADE`)
- Index `bot_actions_session_idx` on `(session_id, id)`

| Column       | Type           | Description                                                  |
| ------------ | -------------- | ------------------------------------------------------------ |
| `id`         | `bigint`       | Action id.                                                   |
| `session_id` | `uuid`         | The session.                                                 |
| `at`         | `timestamptz`  | Time of the action.                                          |
| `kind`       | `text`         | What it was, such as `launch_rig` or `trade`.                |
| `outcome`    | `text`         | `ok`, `refused`, `skipped` (left out on purpose) or `error`. |
| `code`       | `text \| null` | Error code of a refusal.                                     |
| `reason`     | `text`         | The rule or part of the strategy behind it.                  |
| `detail`     | `jsonb`        | What it acted on.                                            |

### `shop_offers`

Purpose: when a player first saw a deal of `gameconfig/shop.json`, and when it ends for them.

Key constraints:

- Primary key: `(player_id, deal_id)`
- Foreign key: `player_id -> players.id`
- Check `shop_offers_interval_chk`: `ends_at` is after `shown_at`

| Column      | Type          | Description                        |
| ----------- | ------------- | ---------------------------------- |
| `player_id` | `uuid`        | Player id.                         |
| `deal_id`   | `text`        | Deal id of `gameconfig/shop.json`. |
| `shown_at`  | `timestamptz` | When the player first saw it.      |
| `ends_at`   | `timestamptz` | When it ends for this player.      |

### `daily_gifts`

Purpose: the last daily gift of each player. The gift of a new day replaces the row.

Key constraints:

- Primary key: `player_id`
- Foreign key: `player_id -> players.id`
- Check `daily_gifts_credits_non_negative_chk`: `credits` is not negative

| Column       | Type          | Description                                                        |
| ------------ | ------------- | ------------------------------------------------------------------ |
| `player_id`  | `uuid`        | Player id.                                                         |
| `claimed_at` | `timestamptz` | When the player opened it.                                         |
| `credits`    | `integer`     | The credits in it, `0` for a raw material.                         |
| `resources`  | `jsonb`       | The goods in it, as `{ resource_key, amount }`, empty for credits. |

### `purchases`

Purpose: one row per checkout, of a deal or of the VIP subscription. It holds no card or billing data.

Key constraints:

- Primary key: `id`
- Foreign key: `player_id -> players.id`, `ON DELETE SET NULL`
- Unique `checkout_session_id`
- Unique `(store, store_transaction_id)`, so that no transaction of a store is delivered twice
- Unique `(player_id, product_id)` while `status` is `open` or `processing`, over all stores
- Indexes on `(player_id, product_id)` and on `payment_id`
- Checks: `amount_cents` above 0, `credits` 0 or more, `paid_at` set exactly when `status` is `paid`
  or `refunded`

| Column                   | Type              | Description                                                                                                |
| ------------------------ | ----------------- | ---------------------------------------------------------------------------------------------------------- |
| `id`                     | `uuid`            | Purchase id. Stripe and the phone stores keep it with the payment.                                         |
| `player_id`              | `uuid`            | The buyer, or `null` once the player is deleted.                                                           |
| `product_id`             | `text`            | Id of the deal or of `vip` in `gameconfig/shop.json`.                                                      |
| `product_name`           | `text`            | Its name at checkout.                                                                                      |
| `credits`                | `bigint`          | Credits it gives, fixed at checkout. `0` for VIP.                                                          |
| `resources`              | `jsonb`           | Resources it gives, fixed at checkout. Empty for VIP.                                                      |
| `amount_cents`           | `integer`         | Price on the web at checkout, taxes included. The stores charge their local price.                         |
| `currency`               | `text`            | ISO 4217 code in lower case.                                                                               |
| `status`                 | `purchase_status` | Section `purchase_status`.                                                                                 |
| `checkout_session_id`    | `text`            | Stripe's checkout, `null` until Stripe has answered.                                                       |
| `checkout_client_secret` | `text`            | Opens the payment form in the player's browser.                                                            |
| `store`                  | `shop_store`      | Where it is bought.                                                                                        |
| `store_transaction_id`   | `text`            | The store's transaction or purchase token of a deal. `null` on the web, for VIP and until it is known.     |
| `is_test`                | `boolean`         | Whether it was paid with a store's test money.                                                             |
| `payment_id`             | `text`            | Stripe's payment, which a refund names. `null` for a subscription.                                         |
| `delivery_requested_at`  | `timestamptz`     | When the buyer asked for delivery at once, or `null` (ADR-0016).                                           |
| `language`               | `text`            | Of the page that opened the checkout, for the confirmation email. `null` for an older purchase (ADR-0024). |
| `created_at`             | `timestamptz`     | When the checkout was asked for.                                                                           |
| `expires_at`             | `timestamptz`     | When Stripe closes the unpaid checkout.                                                                    |
| `paid_at`                | `timestamptz`     | When the contents were given.                                                                              |

### `vip_subscriptions`

Purpose: the VIP subscriptions, as Stripe or the phone store last reported them. A player may have several over time.

Key constraints:

- Primary key: `id`
- Foreign keys: `player_id -> players.id`, `ON DELETE SET NULL`; `purchase_id -> purchases.id`
- Unique `purchase_id` and unique `subscription_id`
- Indexes on `(player_id, created_at)` and on `payment_id`

| Column            | Type                      | Description                                                                     |
| ----------------- | ------------------------- | ------------------------------------------------------------------------------- |
| `id`              | `uuid`                    | Row id.                                                                         |
| `player_id`       | `uuid`                    | The subscriber, or `null` once the player is deleted.                           |
| `purchase_id`     | `uuid`                    | The checkout that opened it.                                                    |
| `subscription_id` | `text`                    | Stripe's subscription, Apple's original transaction or Google's purchase token. |
| `store`           | `shop_store`              | Where it was bought.                                                            |
| `customer_id`     | `text`                    | Stripe's customer, `null` for a phone store.                                    |
| `payment_id`      | `text`                    | Payment of the last paid period, which a refund names.                          |
| `status`          | `vip_subscription_status` | Section `vip_subscription_status`.                                              |
| `paid_until`      | `timestamptz`             | End of the last paid period. `null` when it was refunded or never paid.         |
| `revision`        | `integer`                 | Rises with every write.                                                         |
| `created_at`      | `timestamptz`             | When the subscription was first stored.                                         |
| `updated_at`      | `timestamptz`             | When it was last stored.                                                        |

Current runtime behavior:

- `refreshVipSubscription` (`apps/api/src/services/vip-subscription.service.ts`) reads the subscription
  from Stripe or its store outside any transaction, then stores it and `stations.vip_until` in one transaction
  under the station lock. The write applies only if `revision` is still the one read before it
  was asked; otherwise it asks again.
- A subscription whose player is deleted ends at Stripe or Google at its next event, so it charges
  nobody. Apple's cannot be ended by the API (ADR-0019, section 7).

### Analytics

Purpose: what the statistics keep of the players and their trades, also after a player is deleted
([ADR-0021](adr/0021-analytics-in-the-database.md)). None of these tables has a foreign key, and no route
reads them.

| Table                         | Primary key                        | Holds                                                                                                                                                                                                                                                                |
| ----------------------------- | ---------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `analytics_players`           | `id`, random                       | `player_id` (unique, `null` once the player is deleted), `created_at`, `first_platform`, `last_activity_at`, and the first time of `registered_at`, `first_paid_at`, `first_subscribed_at` and `deleted_at`. `milestones_read_at` is when the journal was last read. |
| `analytics_sessions`          | `id`                               | One play session: `analytics_player_id`, `platform` (`web_desktop`, `web_phone`, `android`, `ios`), `status` (`guest`, `registered`, `paid_once`, `subscribed`) at its last activity, `started_at`, `last_activity_at`.                                              |
| `analytics_player_days`       | `(analytics_player_id, day)`       | `net_worth`, `credits` and `building_levels` (their sum) at the end of a UTC day with play.                                                                                                                                                                          |
| `analytics_milestones`        | `milestone`                        | The milestones of the current config: `step`, their order, and `title`.                                                                                                                                                                                              |
| `analytics_player_milestones` | `(analytics_player_id, milestone)` | `reached_at`, the first time.                                                                                                                                                                                                                                        |
| `analytics_trades`            | `(trip_id, resource_id)`           | One line of a freighter trip: `analytics_player_id`, `hub_id` (`null` for the cycler), `side`, `quantity`, `total_credits`, `traded_at`.                                                                                                                             |
| `analytics_deleted_purchases` | `id`                               | The purchases of deleted players: `analytics_player_id`, `product_id`, `store`, `status`, `amount_cents`, `currency`, and the day, `paid_on`. No id of the purchase.                                                                                                 |

Current runtime behavior:

- `recordPlayerActivity` (`apps/api/src/infra/analytics-activity.ts`) writes the first two, in a
  transaction of its own in the authentication step, while no other lock is held. It locks the player's
  row `for key share`, so it waits for a deletion and then records nothing, and gives up after a second.
- `captureAnalytics` (`infra/analytics-capture.ts`) writes the others every hour
  (`world.analytics.capture.v1`), and for one player before they are deleted. It takes the advisory lock
  `analyticsCapture` first, after the station lock and the player's row of a deletion. It reads the
  journal from 7 days before `milestones_read_at`, and all of it after a milestone was added.
- The bootstrap lets a capture event that was parked after repeated failures run again.

The dashboards read the views of the schema `analytics`, which migrations write by hand:

| View            | One row per                      | For                                                                                                                    |
| --------------- | -------------------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| `players`       | player                           | Cohorts, `last_status`, the last milestone, and `has_left` after 7 days without play.                                  |
| `sessions`      | play session                     | Length, number and time of the sessions.                                                                               |
| `player_days`   | player and day with play         | Active players, time played and sessions a day, and progress by `account_age_days`.                                    |
| `retention`     | player and day number (1 to 90)  | The average of `returned_on_day` is the retention. `status` is from before the day. Days that are not over are absent. |
| `milestones`    | player and milestone             | The share that reached each, and the time to it, elapsed and played.                                                   |
| `trades`        | line of a trip                   | Who trades what: `sale`, `purchase` or `deliver`.                                                                      |
| `market_prices` | change of a hub's stock or price | Prices and stocks over time, bots included.                                                                            |
| `contracts`     | contract and week                | Demand against deliveries.                                                                                             |
| `purchases`     | purchase                         | What was bought. Renewals of VIP are not in it.                                                                        |
