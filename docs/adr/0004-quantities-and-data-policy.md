# ADR-0004: Integer quantities and the policy for existing data

- **Status:** Accepted
- **Date:** 2026-12-15
- **Amended:** 2026-12-16 (the deployment of roadmap item `P8-07` puts the rule of section 3 for
  after release in force)
- **Roadmap decision:** D3 (quantity representation) and D16 (existing data before release)
- **Supersedes:** none
- **Superseded by:** none

## Context

Every rule that moves resources (mining, construction costs, factory cycles, hub trades,
deliveries, water burning) reads and writes the station inventory. Settling a station must give
the same result however its interval is split (ADR-0001, ADR-0003), and the ledger and the hubs
already count credits and stock in whole numbers (ADR-0008, ADR-0009). The representation of a
quantity is therefore fixed before any of those rules writes the inventory.

All paths below are under `apps/api/src` unless they name a package.

### What existed before this record

- **A decimal column.** `station_inventory.amount` (`db/schema.ts`) was `numeric(20,4)`. Drizzle
  returns such a column as a string, so the station repository (`infra/station.repository.ts`)
  converted it with `Number(row.amount)` on load and with `String(amount)` on save, and the
  starting kit (`services/station.service.ts`) and the mining credit
  (`creditStationInventory` in `services/domain-events/game-domain-event-utils.ts`) wrote strings
  too. An amount with more than four decimals was rounded by the database and loaded back as
  another number, and a value above `Number.MAX_SAFE_INTEGER` (which `numeric(20,4)` can hold)
  loaded back rounded.
- **A number type with no rule.** The station aggregate (`packages/domain/src/station/state.ts`)
  typed the inventory as `ReadonlyMap<string, number>` and checked only that each amount was
  finite and not negative. The snapshot contract (`packages/contracts/src/station.ts`) accepted any
  number, and the storage panel of the web client formatted up to two decimals.
- **Whole numbers everywhere else.** Mining cargo and asteroid units are `integer` columns, the
  config schemas (`packages/game-config`) already require whole units for blueprint inputs and
  outputs, construction costs and the starting kit, and the cargo split
  (`allocateResourceBreakdown`) already returns whole units.
- **Two fractional flows are planned.** The refinery's efficiency multiplier adds a fraction of a
  unit per cycle (ADR-0006, section 3), and the reactor and life support burn water at 0.05 and
  0.03 units per second (ADR-0007, section 6).
- **Development data only.** No database with players to keep exists. Roadmap section 3.8 allows
  a wipe of development databases until the first public deployment (`P8-07`), and
  `npm run db:reset` (`P0-11`) performs one.

## Decision

### 1. Every stored amount is a whole number of units (D3)

- `station_inventory.amount` is a `bigint`, with the checks `amount >= 0` and
  `amount <= 9007199254740991` (`Number.MAX_SAFE_INTEGER`). The upper bound lets the API read the
  column as a JavaScript number (Drizzle's `bigint` in `number` mode) and stay exact: every value
  the table holds is a safe integer, and every safe integer round-trips unchanged.
- `packages/domain/src/quantity.ts` defines `Quantity`, a branded `number` that is a whole number
  from 0 to `Number.MAX_SAFE_INTEGER`. `toQuantity` is the one way to make one from a plain number
  and throws the domain code `invalid_quantity` for anything else. `addQuantities` refuses a sum
  outside the safe range, and `subtractQuantities` refuses to go below zero. A `Quantity` is still
  a `number`, so reading, comparing and formatting it need no conversion.
- `StationInventory` is `ReadonlyMap<string, Quantity>`, and `assertStationState` refuses an
  amount that is not one. The repository brands each loaded amount with `toQuantity` and writes
  the number as it is: no string conversion remains.
- The snapshot contract types `amount` as a whole number of at least zero (`countSchema`), so a
  fractional amount in a response fails the contract tests.
- Mining cargo, asteroid units and blueprint amounts are already whole numbers and keep their
  columns and schemas.

### 2. A fractional flow carries its own remainder

Nothing fractional is stored in an amount. Each of the two fractional flows of D3 keeps the
fraction beside the amount, so nothing is lost and splitting an interval changes nothing:

- **Continuous consumption** keeps one remainder per station and resource:
  `station_inventory.consumption_remainder`, an `integer` in millionths of a unit, from 0 to
  999 999 (check `station_inventory_consumption_remainder_range_chk`). The unit is millionths,
  as ADR-0007, section 6, requires: a rate of 0.05 per second over an interval that is not a
  multiple of 20 ms burns a fraction of a thousandth. A rate of `r` thousandths of a unit per
  second is exactly `r` millionths per millisecond, so the config rates need no conversion
  factor. `consumeContinuously(stock, rateMillionthsPerMs, elapsedMs)` in `quantity.ts` applies
  the formula of ADR-0007 to an amount and its remainder with exact `bigint` arithmetic. The column
  is added now so that roadmap item `P4-03` needs no migration. Until then it is zero on every row,
  and the station aggregate does not carry it: the repository leaves it untouched on update and
  new rows take the default of zero. `P4-03` adds it to `StationState`.
- **Refinery efficiency** keeps one remainder per job in thousandths, as ADR-0006, section 3,
  decides. Roadmap item `P3-03` stores it in `factory_jobs.output_remainder`, one value per output
  line.

### 3. Existing data: wipe before release, preserve after (D16)

- Until the first public deployment (`P8-07`), databases hold only development and test data, and
  a change may require `npm run db:reset`. A migration does not backfill new concepts for existing
  rows (wallets, starting buildings, starting credits).
- Every migration still applies without error on a database that holds rows of the previous
  schema. A migration that changes the type or the meaning of a column converts the existing rows
  in its own SQL, and a test seeds rows in the previous schema, applies the migration and checks
  the result (`db/migrations.test.ts`, with `migrateUpTo` from `test/migrationTesting.ts`).
- A pull request whose migration needs a wipe to give a playable result says so in its
  description and in `docs/database.md`.
- From `P8-07` on, every migration preserves player data, and a new concept is backfilled for the
  rows that exist. `P8-07` has landed: `docs/deployment.md` ("Migrations preserve player data")
  adds that a migration keeps the previous release working, since that release runs on the
  migrated schema during a rollout and after a rollback.

The integer migration, `drizzle/0010_integer_quantities.sql`, applies this policy: it converts
each amount to `least(trunc(amount), 9007199254740991)`, so a fraction is dropped (section 3.8 of
the roadmap allows it) and a value above the largest safe integer is lowered to it. It adds
`consumption_remainder` as zero. No wipe is needed: every existing station stays playable.

## Consequences

- Rules compute with integers only. A rule that takes units from the inventory checks first that
  they are there; `subtractQuantities` turns a missed check into `invalid_quantity` (a `500`), never
  a negative amount.
- A fraction can no longer appear in an amount, so the split invariance of a settle depends only on
  the remainder rules of ADR-0006 and ADR-0007, which are exact integer arithmetic.
- The brand catches, at compile time, a plain `number` stored as an amount. Test fixtures and new
  rules build amounts with `toQuantity`.
- The station aggregate changed its inventory value type from `number` to `Quantity`. Code that
  only reads amounts is unaffected; code that builds an inventory map from plain numbers must
  brand them.
- `invalid_quantity` is a new domain code, mapped to `500 internal_error` like the other input
  checks of the domain (`errors/domain-error.ts`).
- `P4-03` adds the consumption remainder to `StationState` and to the repository, and calls
  `consumeContinuously`. `P3-03` stores the output remainder of a factory job.
- An amount above `Number.MAX_SAFE_INTEGER` cannot be stored. No game value comes near it, and the
  check refuses it at the database rather than letting it round.

## Alternatives considered

- **Keep `numeric(20,4)`** (D3, option b). Rejected: four decimals cannot hold the millionths that
  water burning needs, the database rounds what it cannot store, so two splits of one interval can
  differ, and every read and write needs a string conversion.
- **`bigint` read as a JavaScript `bigint`.** Exact for any 64-bit value, but every rule, contract
  and JSON response would need conversions, and the hub and ledger code already uses safe-integer
  `number`s. The check on the column gives the same exactness for every value the game can reach.
- **A plain `number` with a runtime check only.** Rejected: nothing would stop a rule from storing a
  decimal it computed, until the check failed at run time. The brand moves that to compile time.
- **The remainder in thousandths**, as `P1-09` first planned. Rejected by ADR-0007, section 6: it
  loses the fraction of a thousandth that a short interval burns.
- **Backfill every new concept from now on** (D16, option b). Rejected while no database with
  players exists: it would cost a backfill in every migration for data nobody keeps.
