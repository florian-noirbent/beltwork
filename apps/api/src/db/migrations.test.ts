import { describe, expect, it } from 'vitest'
import { DrizzleLedger } from '../infra/ledger.js'
import { DrizzleStationRepository } from '../infra/station.repository.js'
import { migrateUpTo } from '../test/migrationTesting.js'
import { db, pool } from './client.js'
import { runMigrations } from './migrate.js'
import { dropDatabaseSchemas } from './reset.js'

const runDbTests = process.env.RUN_DB_TESTS === '1'

const PLAYER_ID = '00000000-0000-4000-8000-00000000a001'
const STATION_ID = '00000000-0000-4000-8000-00000000b001'

/**
 * Runs `seed` on a database migrated up to and including `before`, then applies every later
 * migration. The database ends fully migrated even when the seed or a migration fails, so the
 * other test files still find the current schema.
 */
async function migrateOverSeededRows(before: string, seed: () => Promise<void>): Promise<void> {
  await dropDatabaseSchemas(db)
  try {
    await migrateUpTo(db, before)
    await seed()
    await runMigrations(db)
  } catch (error) {
    await dropDatabaseSchemas(db)
    await runMigrations(db)
    throw error
  }
}

describe.runIf(runDbTests)('migrations over existing rows', () => {
  describe('0010_integer_quantities', () => {
    /** Amounts as `numeric(20,4)` text before the migration, and the whole units expected after. */
    const amounts: ReadonlyArray<[resourceKey: string, before: string, after: string]> = [
      ['water', '100', '100'],
      ['metals', '12.9999', '12'],
      ['ice', '0.5000', '0'],
      ['conductors', '0', '0'],
      ['station_parts', '7.0001', '7'],
      // The largest value numeric(20,4) holds is above the largest safe integer.
      ['platinum', '9999999999999999.9999', '9007199254740991'],
    ]

    it('truncates fractional amounts, caps them at the largest safe integer and adds a zero remainder', async () => {
      await migrateOverSeededRows('0009_event_scheduler_hardening', async () => {
        await pool.query(`insert into players (id, display_name) values ($1, 'Pilot')`, [PLAYER_ID])
        await pool.query(`insert into stations (id, player_id, x, y) values ($1, $2, 0, 0)`, [
          STATION_ID,
          PLAYER_ID,
        ])
        for (const [resourceKey, before] of amounts) {
          await pool.query(
            `insert into station_inventory (station_id, resource_key, amount) values ($1, $2, $3)`,
            [STATION_ID, resourceKey, before],
          )
        }
      })

      const column = await pool.query<{ data_type: string; column_default: string }>(
        `select data_type, column_default from information_schema.columns
         where table_name = 'station_inventory' and column_name = 'amount'`,
      )
      expect(column.rows).toEqual([{ data_type: 'bigint', column_default: '0' }])

      const rows = await pool.query<{
        resource_key: string
        amount: string
        consumption_remainder: number
      }>(
        `select resource_key, amount::text as amount, consumption_remainder from station_inventory
         where station_id = $1 order by resource_key`,
        [STATION_ID],
      )
      expect(rows.rows).toEqual(
        amounts
          .map(([resourceKey, , after]) => ({
            resource_key: resourceKey,
            amount: after,
            consumption_remainder: 0,
          }))
          .sort((a, b) => (a.resource_key < b.resource_key ? -1 : 1)),
      )

      // The converted rows load as whole quantities.
      const repository = new DrizzleStationRepository(new DrizzleLedger())
      const station = await db.transaction((tx) => repository.load(tx, STATION_ID))
      expect(station?.inventory.get('metals')).toBe(12)
      expect(station?.inventory.get('platinum')).toBe(Number.MAX_SAFE_INTEGER)
    })
  })

  describe('0011_wallet_ledger', () => {
    it('applies over existing players and stations, and gives them no wallet (roadmap section 3.8)', async () => {
      await migrateOverSeededRows('0010_integer_quantities', async () => {
        await pool.query(`insert into players (id, display_name) values ($1, 'Pilot')`, [PLAYER_ID])
        await pool.query(`insert into stations (id, player_id, x, y) values ($1, $2, 0, 0)`, [
          STATION_ID,
          PLAYER_ID,
        ])
      })

      const ledger = new DrizzleLedger()
      expect(await db.transaction((tx) => ledger.findPlayerAccounts(tx, PLAYER_ID))).toBeNull()
      const counts = await pool.query<{ accounts: string; entries: string }>(
        `select (select count(*) from accounts)::text as accounts,
                (select count(*) from ledger_entries)::text as entries`,
      )
      expect(counts.rows).toEqual([{ accounts: '0', entries: '0' }])
    })
  })

  describe('0012_hub_state', () => {
    it('applies over a ledger with a treasury and player accounts, and creates no hub (roadmap section 3.8)', async () => {
      await migrateOverSeededRows('0011_wallet_ledger', async () => {
        await pool.query(`insert into players (id, display_name) values ($1, 'Pilot')`, [PLAYER_ID])
        await pool.query(`insert into accounts (kind) values ('treasury')`)
        await pool.query(
          `insert into accounts (kind, player_id) values ('wallet', $1), ('transit', $1)`,
          [PLAYER_ID],
        )
      })

      const accountRows = await pool.query<{ kind: string; hub_id: string | null }>(
        `select kind::text, hub_id from accounts order by kind`,
      )
      expect(accountRows.rows).toEqual([
        { kind: 'transit', hub_id: null },
        { kind: 'treasury', hub_id: null },
        { kind: 'wallet', hub_id: null },
      ])
      const counts = await pool.query<{ hubs: string; commodities: string; trades: string }>(
        `select (select count(*) from hubs)::text as hubs,
                (select count(*) from hub_commodities)::text as commodities,
                (select count(*) from hub_trades)::text as trades`,
      )
      expect(counts.rows).toEqual([{ hubs: '0', commodities: '0', trades: '0' }])
    })
  })
  describe('0014_building_lifecycle', () => {
    const IDLE_ID = '00000000-0000-4000-8000-00000000c001'
    const UPGRADING_ID = '00000000-0000-4000-8000-00000000c002'
    const OVERDUE_ID = '00000000-0000-4000-8000-00000000c003'
    const LAST_SIMULATED_AT = Date.parse('2026-03-11T18:00:00.000Z')
    /** An upgrade that runs past the station's simulated time. */
    const UPGRADING_STARTED_AT = LAST_SIMULATED_AT - 20_000
    /** An upgrade whose 60 seconds ended before the station's simulated time. */
    const OVERDUE_STARTED_AT = LAST_SIMULATED_AT - 90_000

    it('makes a row without an upgrade idle and one with an upgrade upgrading, finishing 60 seconds after its start', async () => {
      await migrateOverSeededRows('0013_idempotency_keys', async () => {
        await pool.query(`insert into players (id, display_name) values ($1, 'Pilot')`, [PLAYER_ID])
        await pool.query(
          `insert into stations (id, player_id, x, y, last_simulated_at) values ($1, $2, 0, 0, $3)`,
          [STATION_ID, PLAYER_ID, new Date(LAST_SIMULATED_AT)],
        )
        await pool.query(
          `insert into station_buildings (id, station_id, slot_index, building_type, level, upgrade_started_at) values
             ($1, $4, 1, 'mining_docks', 3, null),
             ($2, $4, 2, 'storage', 1, $5),
             ($3, $4, 3, 'refinery', 2, $6)`,
          [
            IDLE_ID,
            UPGRADING_ID,
            OVERDUE_ID,
            STATION_ID,
            new Date(UPGRADING_STARTED_AT),
            new Date(OVERDUE_STARTED_AT),
          ],
        )
      })

      const rows = await pool.query<{
        id: string
        level: number
        status: string
        upgrade_started_at: Date | null
        finish_at: Date | null
      }>(
        `select id, level, status::text, upgrade_started_at, finish_at from station_buildings
         where station_id = $1 order by slot_index`,
        [STATION_ID],
      )
      expect(rows.rows).toEqual([
        { id: IDLE_ID, level: 3, status: 'idle', upgrade_started_at: null, finish_at: null },
        {
          id: UPGRADING_ID,
          level: 1,
          status: 'upgrading',
          upgrade_started_at: new Date(UPGRADING_STARTED_AT),
          finish_at: new Date(UPGRADING_STARTED_AT + 60_000),
        },
        {
          id: OVERDUE_ID,
          level: 2,
          status: 'upgrading',
          upgrade_started_at: new Date(OVERDUE_STARTED_AT),
          finish_at: new Date(OVERDUE_STARTED_AT + 60_000),
        },
      ])

      // The migrated rows load with their stored finish; the next settle completes the overdue one.
      const repository = new DrizzleStationRepository(new DrizzleLedger())
      const station = await db.transaction((tx) => repository.load(tx, STATION_ID))
      expect(station?.buildings.map((building) => building.upgrade)).toEqual([
        null,
        { startedAt: UPGRADING_STARTED_AT, finishAt: UPGRADING_STARTED_AT + 60_000 },
        { startedAt: OVERDUE_STARTED_AT, finishAt: OVERDUE_STARTED_AT + 60_000 },
      ])
    })
  })

  describe('0015_factory_job_persistence', () => {
    it('deletes the rows of the old shape, which no code wrote (roadmap section 3.8)', async () => {
      await migrateOverSeededRows('0014_building_lifecycle', async () => {
        await pool.query(`insert into players (id, display_name) values ($1, 'Pilot')`, [PLAYER_ID])
        await pool.query(`insert into stations (id, player_id, x, y) values ($1, $2, 0, 0)`, [
          STATION_ID,
          PLAYER_ID,
        ])
        await pool.query(
          `insert into factory_jobs (station_id, factory_building_id, blueprint_key) values ($1, null, null)`,
          [STATION_ID],
        )
      })

      const counts = await pool.query<{ jobs: string; stations: string }>(
        `select (select count(*) from factory_jobs)::text as jobs,
                (select count(*) from stations)::text as stations`,
      )
      expect(counts.rows).toEqual([{ jobs: '0', stations: '1' }])
    })
  })
  describe('0016_mining_reservation', () => {
    const ASTEROID_ID = '00000000-0000-4000-8000-00000000c001'
    const OTHER_ASTEROID_ID = '00000000-0000-4000-8000-00000000c002'
    /** Operations before the migration: status, launch, phase start and finish, cargo, target. */
    const operations = [
      // Mining since 18:01 after a 60 s flight: it takes its 600 units first.
      ['d001', 'mining', '18:00:00', '18:01:00', '18:11:00', 600, 600, null],
      // Flying out, launched first: 100 units are left for it.
      ['d002', 'flying_to_destination', '18:02:00', '18:02:00', '18:02:45', 600, 0, null],
      // Flying out, launched last: nothing is left.
      ['d003', 'flying_to_destination', '18:03:00', '18:03:00', '18:03:30', 600, 0, null],
      // Flying home with what it mined, and a finished trip: neither changes.
      ['d004', 'returning', '17:00:00', '17:20:00', '17:21:00', 600, 40, null],
      ['d005', 'returning', '16:00:00', '16:20:00', '16:21:00', 600, 600, '16:21:00'],
    ] as const

    it('reserves the units the active operations will mine and stores their flight time (roadmap section 3.8)', async () => {
      const at = (time: string) => `2026-03-11T${time}.000Z`
      await migrateOverSeededRows('0015_factory_job_persistence', async () => {
        await pool.query(`insert into players (id, display_name) values ($1, 'Pilot')`, [PLAYER_ID])
        await pool.query(`insert into stations (id, player_id, x, y) values ($1, $2, 0, 0)`, [
          STATION_ID,
          PLAYER_ID,
        ])
        await pool.query(
          `insert into asteroid (id, template_id, x, y, remaining_units, seed)
           values ($1, 'common_chondrite', 10, 10, 700, 'a'), ($2, 'common_chondrite', 20, 20, 50, 'b')`,
          [ASTEROID_ID, OTHER_ASTEROID_ID],
        )
        for (const [
          suffix,
          status,
          startedAt,
          phaseStartedAt,
          phaseFinishAt,
          cargo,
          target,
          completedAt,
        ] of operations) {
          await pool.query(
            `insert into mining_operations (id, station_id, asteroid_id, status, started_at,
               phase_started_at, phase_finish_at, completed_at, cargo_capacity, quantity,
               quantity_target, asteroid_remaining_units_at_mining_start)
             values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, 700)`,
            [
              `00000000-0000-4000-8000-00000000${suffix}`,
              STATION_ID,
              ASTEROID_ID,
              status,
              at(startedAt),
              at(phaseStartedAt),
              at(phaseFinishAt),
              completedAt === null ? null : at(completedAt),
              cargo,
              // Only a rig flying home has mined its units.
              status === 'returning' ? target : 0,
              target,
            ],
          )
        }
      })

      const rows = await pool.query<{
        id: string
        quantity: number
        quantity_target: number
        travel_ms: number
        asteroid_remaining_units_at_launch: number | null
      }>(
        `select right(id::text, 4) as id, quantity, quantity_target, travel_ms,
                asteroid_remaining_units_at_launch
         from mining_operations order by id`,
      )
      expect(rows.rows).toEqual([
        {
          id: 'd001',
          quantity: 0,
          quantity_target: 600,
          travel_ms: 60_000,
          asteroid_remaining_units_at_launch: 100,
        },
        {
          id: 'd002',
          quantity: 0,
          quantity_target: 100,
          travel_ms: 45_000,
          asteroid_remaining_units_at_launch: 0,
        },
        {
          id: 'd003',
          quantity: 0,
          quantity_target: 0,
          travel_ms: 30_000,
          asteroid_remaining_units_at_launch: 0,
        },
        {
          id: 'd004',
          quantity: 40,
          quantity_target: 40,
          travel_ms: 0,
          asteroid_remaining_units_at_launch: null,
        },
        {
          id: 'd005',
          quantity: 600,
          quantity_target: 600,
          travel_ms: 0,
          asteroid_remaining_units_at_launch: null,
        },
      ])
      const asteroids = await pool.query<{ remaining_units: number; is_depleted: boolean }>(
        `select remaining_units, is_depleted from asteroid order by id`,
      )
      expect(asteroids.rows).toEqual([
        { remaining_units: 0, is_depleted: true },
        { remaining_units: 50, is_depleted: false },
      ])
    })
  })

  describe('0017_mining_settle', () => {
    const ASTEROID_ID = '00000000-0000-4000-8000-00000000c001'
    const at = (time: string) => `2026-03-11T${time}.000Z`
    /** Operations before the migration: status, phase start, completion. */
    const operations = [
      // Flying home with a queued return event that carries its reason.
      ['e001', 'returning', '18:10:00', null],
      // Flying home after a recall: its return event carries no reason.
      ['e002', 'returning', '18:11:00', null],
      // Flying home, but the queued event is of an earlier phase start: it does not match.
      ['e003', 'returning', '18:12:00', null],
      // Mining, and a finished trip.
      ['e004', 'mining', '18:05:00', null],
      ['e005', 'returning', '17:00:00', '17:01:00'],
    ] as const
    /** Queued return events: operation, phase start in the payload, reason. */
    const returnEvents = [
      ['e001', '18:10:00', 'asteroid_depleted'],
      ['e002', '18:11:00', null],
      ['e003', '18:02:00', 'cargo_full'],
    ] as const

    it('moves the reason of each queued return event onto its operation (roadmap section 3.8)', async () => {
      await migrateOverSeededRows('0016_mining_reservation', async () => {
        await pool.query(`insert into players (id, display_name) values ($1, 'Pilot')`, [PLAYER_ID])
        await pool.query(`insert into stations (id, player_id, x, y) values ($1, $2, 0, 0)`, [
          STATION_ID,
          PLAYER_ID,
        ])
        await pool.query(
          `insert into asteroid (id, template_id, x, y, remaining_units, seed)
           values ($1, 'common_chondrite', 10, 10, 700, 'a')`,
          [ASTEROID_ID],
        )
        for (const [suffix, status, phaseStartedAt, completedAt] of operations) {
          await pool.query(
            `insert into mining_operations (id, station_id, asteroid_id, status, started_at,
               phase_started_at, phase_finish_at, completed_at, cargo_capacity, quantity,
               quantity_target)
             values ($1, $2, $3, $4, $5, $5, $6, $7, 600, 0, 0)`,
            [
              `00000000-0000-4000-8000-00000000${suffix}`,
              STATION_ID,
              ASTEROID_ID,
              status,
              at(phaseStartedAt),
              at(completedAt ?? '19:00:00'),
              completedAt === null ? null : at(completedAt),
            ],
          )
        }
        for (const [suffix, phaseStartedAt, reason] of returnEvents) {
          const operationId = `00000000-0000-4000-8000-00000000${suffix}`
          await pool.query(
            `insert into domain_events (scope_type, scope_id, station_id, event_type, payload_json,
               idempotency_key, due_at)
             values ('station', $1, $1, 'station.mining.rig.returned.v1', $2, $3, $4)`,
            [
              STATION_ID,
              JSON.stringify({
                operation_id: operationId,
                phase_started_at: at(phaseStartedAt),
                ...(reason === null ? {} : { return_reason: reason }),
              }),
              `station.mining.rig.returned.v1:${operationId}:${at(phaseStartedAt)}`,
              at('19:00:00'),
            ],
          )
        }
      })

      const rows = await pool.query<{ id: string; return_reason: string | null }>(
        `select right(id::text, 4) as id, return_reason from mining_operations order by id`,
      )
      expect(rows.rows).toEqual([
        { id: 'e001', return_reason: 'asteroid_depleted' },
        { id: 'e002', return_reason: null },
        { id: 'e003', return_reason: null },
        { id: 'e004', return_reason: null },
        { id: 'e005', return_reason: null },
      ])
      // The queued events stay: their handler settles the station at their due time.
      const events = await pool.query<{ count: number }>(
        `select count(*)::integer as count from domain_events`,
      )
      expect(events.rows[0]?.count).toBe(returnEvents.length)
    })
  })

  describe('0019_mining_rate', () => {
    const ASTEROID_ID = '00000000-0000-4000-8000-00000000c002'

    it('gives existing operations the rate the code applied before, 60 units per minute, and drops the unused columns (roadmap section 3.8)', async () => {
      await migrateOverSeededRows('0018_trade_trips', async () => {
        await pool.query(`insert into players (id, display_name) values ($1, 'Pilot')`, [PLAYER_ID])
        await pool.query(`insert into stations (id, player_id, x, y) values ($1, $2, 0, 0)`, [
          STATION_ID,
          PLAYER_ID,
        ])
        await pool.query(
          `insert into asteroid (id, template_id, x, y, remaining_units, seed)
           values ($1, 'metal_rich', 10, 10, 700, 'a')`,
          [ASTEROID_ID],
        )
        await pool.query(
          `insert into mining_operations (id, station_id, asteroid_id, status, cargo_capacity,
             quantity, quantity_target, rig_power, distance_multiplier, idempotency_key)
           values ('00000000-0000-4000-8000-00000000f001', $1, $2, 'mining', 600, 0, 300, 1, 1,
                   null),
                  ('00000000-0000-4000-8000-00000000f002', $1, $2, 'flying_to_destination', 600,
                   0, 600, 1, 1, 'never-written')`,
          [STATION_ID, ASTEROID_ID],
        )
      })

      const rows = await pool.query<{ id: string; mining_rate_units_per_min: number }>(
        `select right(id::text, 4) as id, mining_rate_units_per_min
         from mining_operations order by id`,
      )
      expect(rows.rows).toEqual([
        { id: 'f001', mining_rate_units_per_min: 60 },
        { id: 'f002', mining_rate_units_per_min: 60 },
      ])
      const columns = await pool.query<{ column_name: string; column_default: string | null }>(
        `select column_name, column_default from information_schema.columns
         where table_name = 'mining_operations'
           and column_name in ('rig_power', 'distance_multiplier', 'idempotency_key',
             'mining_rate_units_per_min')`,
      )
      // The default only filled the existing rows: a launch always writes the rate.
      expect(columns.rows).toEqual([
        { column_name: 'mining_rate_units_per_min', column_default: null },
      ])
    })
  })

  describe('0023_delivery_trips', () => {
    it('keeps the existing trips to hubs and their lines, which name no contract (roadmap section 3.8)', async () => {
      await migrateOverSeededRows('0022_contract_weeks', async () => {
        await pool.query(`insert into players (id, display_name) values ($1, 'Trader')`, [
          PLAYER_ID,
        ])
        await pool.query(`insert into stations (id, player_id, x, y) values ($1, $2, 0, 0)`, [
          STATION_ID,
          PLAYER_ID,
        ])
        await pool.query(`insert into hubs (id) values ('old_hub')`)
        await pool.query(
          `insert into trade_trips (id, station_id, hub_id, phase, launched_at, arrive_at, return_at)
           values ('00000000-0000-4000-8000-00000000d001', $1, 'old_hub', 'returning',
                   '2026-12-15T10:00:00Z', '2026-12-15T10:15:00Z', '2026-12-15T10:30:00Z')`,
          [STATION_ID],
        )
        await pool.query(
          `insert into trade_trip_lines (trip_id, resource_id, side, quantity, total_credits,
             commission_credits)
           values ('00000000-0000-4000-8000-00000000d001', 'metals', 'sale', 10, 900, 45),
                  ('00000000-0000-4000-8000-00000000d001', 'water', 'purchase', 5, 400, 0)`,
        )
      })

      const trips = await pool.query(
        'select hub_id, contract_week_id, meet_x, meet_y, phase from trade_trips',
      )
      expect(trips.rows).toEqual([
        {
          hub_id: 'old_hub',
          contract_week_id: null,
          meet_x: null,
          meet_y: null,
          phase: 'returning',
        },
      ])
      const lines = await pool.query(
        'select resource_id, side, contract_id from trade_trip_lines order by resource_id',
      )
      expect(lines.rows).toEqual([
        { resource_id: 'metals', side: 'sale', contract_id: null },
        { resource_id: 'water', side: 'purchase', contract_id: null },
      ])
    })
  })
  describe('0024_delivery_line_contract_week', () => {
    const WEEK_ID = '00000000-0000-4000-8000-00000000e001'
    const CONTRACT_ID = '00000000-0000-4000-8000-00000000e002'
    const TRIP_ID = '00000000-0000-4000-8000-00000000d002'

    it('gives an existing delivery line the week of its trip, and a sale line none (roadmap section 3.8)', async () => {
      await migrateOverSeededRows('0023_delivery_trips', async () => {
        await pool.query(`insert into players (id, display_name) values ($1, 'Trader')`, [
          PLAYER_ID,
        ])
        await pool.query(`insert into stations (id, player_id, x, y) values ($1, $2, 0, 0)`, [
          STATION_ID,
          PLAYER_ID,
        ])
        await pool.query(`insert into hubs (id) values ('mars')`)
        await pool.query(
          `insert into contract_weeks (id, opens_at, closes_at, entry_x, entry_y, exit_x, exit_y)
           values ($1, '2027-01-04T00:00:00Z', '2027-01-11T00:00:00Z', 0, 3000, 10000, 6000)`,
          [WEEK_ID],
        )
        await pool.query(
          `insert into contracts (id, contract_week_id, hub_id, resource_id, reward_per_unit,
             demand_units, budget_credits, active_player_days)
           values ($1, $2, 'mars', 'station_parts', 3000, 800, 2400000, 7)`,
          [CONTRACT_ID, WEEK_ID],
        )
        await pool.query(
          `insert into trade_trips (id, station_id, contract_week_id, meet_x, meet_y, phase,
             launched_at, arrive_at, return_at)
           values ($1, $2, $3, 1, 2, 'outbound',
                   '2027-01-06T12:00:00Z', '2027-01-06T12:03:24Z', '2027-01-06T12:06:48Z')`,
          [TRIP_ID, STATION_ID, WEEK_ID],
        )
        await pool.query(
          `insert into trade_trip_lines (trip_id, resource_id, side, contract_id, quantity,
             total_credits, commission_credits)
           values ($1, 'station_parts', 'deliver', $2, 10, 30000, 0)`,
          [TRIP_ID, CONTRACT_ID],
        )
      })

      const lines = await pool.query(
        'select resource_id, contract_id, contract_week_id from trade_trip_lines',
      )
      expect(lines.rows).toEqual([
        { resource_id: 'station_parts', contract_id: CONTRACT_ID, contract_week_id: WEEK_ID },
      ])
    })
  })

  describe('0027_station_net_worth', () => {
    it('applies over existing stations and leaves their rows to the world bootstrap, which counts them with the config (roadmap section 3.8)', async () => {
      await migrateOverSeededRows('0026_away_summary', async () => {
        await pool.query(`insert into players (id, display_name) values ($1, 'Pilot')`, [PLAYER_ID])
        await pool.query(`insert into stations (id, player_id, x, y) values ($1, $2, 0, 0)`, [
          STATION_ID,
          PLAYER_ID,
        ])
      })

      const rows = await pool.query('select count(*)::int as rows from station_net_worth')
      expect(rows.rows).toEqual([{ rows: 0 }])
      const stations = await pool.query('select id from stations')
      expect(stations.rows).toEqual([{ id: STATION_ID }])
    })
  })
})
