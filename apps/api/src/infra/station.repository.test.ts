import {
  BUILDING_STATUSES,
  FACTORY_BLOCKED_REASONS,
  STATION_CONDITION_KINDS,
  isDomainError,
  toQuantity,
  type FactoryJob,
  type MiningOperation,
  type Quantity,
  type StationBuildingState,
  type StationConditionRecord,
  type StationState,
} from '@beltwork/domain'
import { readFileSync } from 'node:fs'
import { sql } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { db, pool } from '../db/client.js'
import { withStationLock } from '../db/row-locks.js'
import {
  buildingStatusEnum,
  factoryBlockedReasonEnum,
  factoryJobStatusEnum,
  stationConditionKindEnum,
} from '../db/schema.js'
import { clearTestDatabase } from '../test/testDatabase.js'
import { DrizzleLedger } from './ledger.js'
import { DrizzleStationRepository } from './station.repository.js'

const runDbTests = process.env.RUN_DB_TESTS === '1'

const UPGRADE_MS = 95_000
const repository = new DrizzleStationRepository(new DrizzleLedger())

const PLAYER_ID = '00000000-0000-4000-8000-00000000a001'
const STATION_ID = '00000000-0000-4000-8000-00000000b001'
const OTHER_PLAYER_ID = '00000000-0000-4000-8000-00000000a002'
const OTHER_STATION_ID = '00000000-0000-4000-8000-00000000b002'
const DOCKS_ID = '00000000-0000-4000-8000-00000000c001'
const REFINERY_ID = '00000000-0000-4000-8000-00000000c002'
const STORAGE_ID = '00000000-0000-4000-8000-00000000c003'
const ASSEMBLER_ID = '00000000-0000-4000-8000-00000000c004'

const SPAWNED_AT = Date.parse('2026-03-11T17:00:00.000Z')
const LAST_SIMULATED_AT = Date.parse('2026-03-11T18:00:00.000Z')
const UPGRADE_STARTED_AT = Date.parse('2026-03-11T17:59:30.000Z')
const CYCLE_STARTED_AT = Date.parse('2026-03-11T17:59:50.000Z')

/** The job of the seeded refinery: a continuous job with a cycle in progress and a remainder. */
const seededJob: FactoryJob = {
  status: 'running',
  blueprintId: 'refine_metal_plates',
  targetCycles: null,
  cyclesCompleted: 4,
  outputRemainders: new Map([['metal_plates', 80]]),
  cycle: { startedAt: CYCLE_STARTED_AT, durationMs: 53_572, outputPermille: 1020 },
}

/** The second station belongs to another player: no save may touch it. */
async function seedStations(): Promise<void> {
  await clearTestDatabase()
  await pool.query(
    `insert into players (id, display_name, auth_type) values ($1, 'Ada', 'guest'), ($2, 'Ben', 'guest')`,
    [PLAYER_ID, OTHER_PLAYER_ID],
  )
  await pool.query(
    `insert into stations (id, player_id, x, y, spawned_at, last_simulated_at, created_at, updated_at) values
       ($1, $2, 120, -45, $5, $6, $5, $5),
       ($3, $4, 0, 0, $5, $5, $5, $5)`,
    [
      STATION_ID,
      PLAYER_ID,
      OTHER_STATION_ID,
      OTHER_PLAYER_ID,
      new Date(SPAWNED_AT),
      new Date(LAST_SIMULATED_AT),
    ],
  )
  await pool.query(
    `insert into station_buildings (id, station_id, slot_index, building_type, level, status, upgrade_started_at, finish_at, created_at, updated_at) values
       ($1, $4, 1, 'mining_docks', 2, 'idle', null, null, $6, $6),
       ($2, $4, 3, 'refinery', 1, 'upgrading', $7, $8, $6, $6),
       ($3, $4, 7, 'storage', 4, 'idle', null, null, $6, $6),
       ('00000000-0000-4000-8000-00000000c009', $5, 1, 'refinery', 1, 'idle', null, null, $6, $6)`,
    [
      DOCKS_ID,
      REFINERY_ID,
      STORAGE_ID,
      STATION_ID,
      OTHER_STATION_ID,
      new Date(SPAWNED_AT),
      new Date(UPGRADE_STARTED_AT),
      new Date(UPGRADE_STARTED_AT + UPGRADE_MS),
    ],
  )
  await pool.query(
    `insert into factory_jobs (station_id, factory_building_id, blueprint_key, status, blocked_reason,
       cycle_started_at, cycle_duration_ms, cycle_output_permille, cycles_completed, target_cycles,
       output_remainder, created_at, updated_at) values
       ($1, $2, 'refine_metal_plates', 'running', null, $4, 53572, 1020, 4, null, '{"metal_plates": 80}', $5, $5),
       ($3, '00000000-0000-4000-8000-00000000c009', 'refine_metal_plates', 'blocked', 'missing_inputs',
        null, null, null, 0, null, '{}', $5, $5)`,
    [STATION_ID, REFINERY_ID, OTHER_STATION_ID, new Date(CYCLE_STARTED_AT), new Date(SPAWNED_AT)],
  )
  await pool.query(
    `insert into station_inventory (station_id, resource_key, amount, created_at, updated_at) values
       ($1, 'water', '100', $3, $3), ($1, 'metals', '12', $3, $3), ($1, 'conductors', '0', $3, $3),
       ($2, 'water', '5', $3, $3)`,
    [STATION_ID, OTHER_STATION_ID, new Date(SPAWNED_AT)],
  )
}

/** The seeded station as the repository must load it. */
const seededState: StationState = {
  id: STATION_ID,
  playerId: PLAYER_ID,
  position: { x: 120, y: -45 },
  course: null,
  miningOperations: [],
  lastSimulatedAt: LAST_SIMULATED_AT,
  buildings: [
    {
      id: DOCKS_ID,
      buildingType: 'mining_docks',
      slotIndex: 1,
      level: 2,
      upgrade: null,
      job: null,
    },
    {
      id: REFINERY_ID,
      buildingType: 'refinery',
      slotIndex: 3,
      level: 1,
      upgrade: { startedAt: UPGRADE_STARTED_AT, finishAt: UPGRADE_STARTED_AT + UPGRADE_MS },
      job: seededJob,
    },
    { id: STORAGE_ID, buildingType: 'storage', slotIndex: 7, level: 4, upgrade: null, job: null },
  ],
  inventory: new Map([
    ['conductors', toQuantity(0)],
    ['metals', toQuantity(12)],
    ['water', toQuantity(100)],
  ]),
  // The seeded player has no accounts (they were created before the ledger) and no trip.
  tradeTrips: [],
  walletCredits: 0,
  transitCredits: 0,
  vipUntil: null,
  waitingBuilds: [],
  waitingTrips: [],
  incomingCrates: [],
  asteroids: new Map(),
  consumptionRemainders: new Map(),
  conditions: [],
}

/** Every stored row of both stations with its `xmin`: a row that a save did not write keeps it. */
async function rowVersions(): Promise<Map<string, string>> {
  const result = await pool.query<{ key: string; xmin: string }>(
    `select 'station:' || id as key, xmin::text as xmin from stations
     union all select 'building:' || id, xmin::text from station_buildings
     union all select 'job:' || factory_building_id, xmin::text from factory_jobs
     union all select 'inventory:' || station_id || ':' || resource_key, xmin::text from station_inventory
     union all select 'condition:' || id, xmin::text from station_conditions`,
  )
  return new Map(result.rows.map((row) => [row.key, row.xmin]))
}

/** Written, inserted or deleted between two calls of `rowVersions`. */
function changedRows(before: Map<string, string>, after: Map<string, string>): string[] {
  const keys = new Set([...before.keys(), ...after.keys()])
  return [...keys].filter((key) => before.get(key) !== after.get(key)).sort()
}

async function saveChange(change: (loaded: StationState) => StationState): Promise<void> {
  await db.transaction(async (tx) => {
    await withStationLock(tx, STATION_ID)
    const loaded = await repository.load(tx, STATION_ID)
    if (!loaded) {
      throw new Error('seeded station not found')
    }
    await repository.save(tx, loaded, change(loaded))
  })
}

function loadStation(stationId: string): Promise<StationState | null> {
  return db.transaction((tx) => repository.load(tx, stationId))
}

/** Replaces one building of a state. */
function withBuilding(
  state: StationState,
  id: string,
  changes: Partial<StationBuildingState>,
): StationState {
  return {
    ...state,
    buildings: state.buildings.map((building) =>
      building.id === id ? { ...building, ...changes } : building,
    ),
  }
}

/**
 * Drops the two status checks of `station_buildings` in a transaction that is rolled back, to show
 * what the repository does with a row the checks would refuse.
 */
async function loadErrorWithoutStatusChecks(change: string): Promise<unknown> {
  const rolledBack = new Error('rolled back')
  let loadError: unknown = undefined
  await db
    .transaction(async (tx) => {
      await tx.execute(
        sql.raw(`alter table station_buildings
          drop constraint station_buildings_level_status_chk,
          drop constraint station_buildings_timer_status_chk`),
      )
      await tx.execute(sql.raw(change))
      loadError = await repository.load(tx, STATION_ID).then(
        () => undefined,
        (thrown: unknown) => thrown,
      )
      throw rolledBack
    })
    .catch((thrown: unknown) => {
      if (thrown !== rolledBack) {
        throw thrown
      }
    })
  if (loadError === undefined) {
    throw new Error('the load did not throw')
  }
  return loadError
}

describe('DrizzleStationRepository', () => {
  it('stores the building statuses of the domain, in its order', () => {
    expect(buildingStatusEnum.enumValues).toEqual([...BUILDING_STATUSES])
  })

  it('stores every status of a job but pending, and every blocked reason of the domain', () => {
    expect(factoryJobStatusEnum.enumValues).toEqual(['running', 'blocked', 'completed'])
    expect(factoryBlockedReasonEnum.enumValues).toEqual([...FACTORY_BLOCKED_REASONS])
  })

  it('stores every condition kind of the domain, in its order', () => {
    expect(stationConditionKindEnum.enumValues).toEqual([...STATION_CONDITION_KINDS])
  })

  describe.runIf(runDbTests)('with the database', () => {
    it('finds the station of a player, and nothing for a player without one', async () => {
      await seedStations()

      await db.transaction(async (tx) => {
        expect(await repository.findStationIdOfPlayer(tx, PLAYER_ID)).toBe(STATION_ID)
        expect(
          await repository.findStationIdOfPlayer(tx, '00000000-0000-4000-8000-00000000a0ff'),
        ).toBeNull()
      })
    })

    it('loads buildings in slot order with the upgrade finish, and every inventory row', async () => {
      await seedStations()

      expect(await loadStation(STATION_ID)).toEqual(seededState)
      expect(await loadStation('00000000-0000-4000-8000-00000000b0ff')).toBeNull()
    })

    it('loads a building under construction at level 0, and saves its completion', async () => {
      await seedStations()
      const finishAt = LAST_SIMULATED_AT + 30_000
      await pool.query(
        `update station_buildings set level = 0, status = 'constructing', upgrade_started_at = $2, finish_at = $3
         where id = $1`,
        [STORAGE_ID, new Date(LAST_SIMULATED_AT), new Date(finishAt)],
      )

      const loaded = await loadStation(STATION_ID)
      expect(loaded?.buildings[2]).toEqual({
        id: STORAGE_ID,
        buildingType: 'storage',
        slotIndex: 7,
        level: 0,
        upgrade: { startedAt: LAST_SIMULATED_AT, finishAt },
        job: null,
      })

      await saveChange((state) => ({
        ...withBuilding(state, STORAGE_ID, { level: 1, upgrade: null }),
        lastSimulatedAt: finishAt,
      }))
      const storage = await pool.query<{
        level: number
        status: string
        upgrade_started_at: Date | null
        finish_at: Date | null
      }>(
        'select level, status, upgrade_started_at, finish_at from station_buildings where id = $1',
        [STORAGE_ID],
      )
      expect(storage.rows[0]).toEqual({
        level: 1,
        status: 'idle',
        upgrade_started_at: null,
        finish_at: null,
      })
    })

    it('refuses to load a building that breaks an invariant of the aggregate', async () => {
      await seedStations()

      const error = await loadErrorWithoutStatusChecks(
        `update station_buildings set level = 0 where id = '${STORAGE_ID}'`,
      )

      expect(isDomainError(error) && error.code).toBe('invalid_station_state')
    })

    it.each([
      [
        'a status that is not the one of its level and timer',
        `update station_buildings set status = 'constructing' where id = '${REFINERY_ID}'`,
        /stored as constructing but its state is upgrading/,
      ],
      [
        'an upgrade start without a finish',
        `update station_buildings set finish_at = null where id = '${REFINERY_ID}'`,
        /stores only one of upgrade_started_at and finish_at/,
      ],
    ])('refuses to load %s', async (_name, change, expected) => {
      await seedStations()

      const error = await loadErrorWithoutStatusChecks(change)

      expect(error).toBeInstanceOf(Error)
      expect((error as Error).message).toMatch(expected)
    })

    it('writes no row when the state did not change', async () => {
      await seedStations()
      const before = await rowVersions()

      await saveChange((loaded) => loaded)
      await saveChange((loaded) => ({
        ...loaded,
        buildings: loaded.buildings.map((building) => ({ ...building })),
        inventory: new Map(loaded.inventory),
      }))

      expect(changedRows(before, await rowVersions())).toEqual([])
    })

    it('writes only the station row when only the simulated time moves', async () => {
      await seedStations()
      const before = await rowVersions()

      await saveChange((loaded) => ({ ...loaded, lastSimulatedAt: LAST_SIMULATED_AT + 5_000 }))

      expect(changedRows(before, await rowVersions())).toEqual([`station:${STATION_ID}`])
      const stationRow = await pool.query<{ last_simulated_at: Date; updated_at: Date }>(
        'select last_simulated_at, updated_at from stations where id = $1',
        [STATION_ID],
      )
      expect(stationRow.rows[0]).toEqual({
        last_simulated_at: new Date(LAST_SIMULATED_AT + 5_000),
        updated_at: new Date(LAST_SIMULATED_AT + 5_000),
      })
    })

    it('writes only the changed building and inventory rows, dated at the settle instant', async () => {
      await seedStations()
      const before = await rowVersions()
      const settledAt = UPGRADE_STARTED_AT + UPGRADE_MS

      await saveChange((loaded) => ({
        ...withBuilding(loaded, REFINERY_ID, { level: 2, upgrade: null }),
        lastSimulatedAt: settledAt,
        inventory: new Map([...loaded.inventory, ['metals', toQuantity(7)]]),
      }))

      expect(changedRows(before, await rowVersions())).toEqual([
        `building:${REFINERY_ID}`,
        `inventory:${STATION_ID}:metals`,
        `station:${STATION_ID}`,
      ])
      const refinery = await pool.query<{
        level: number
        status: string
        upgrade_started_at: Date | null
        finish_at: Date | null
        updated_at: Date
      }>(
        'select level, status, upgrade_started_at, finish_at, updated_at from station_buildings where id = $1',
        [REFINERY_ID],
      )
      expect(refinery.rows[0]).toEqual({
        level: 2,
        status: 'idle',
        upgrade_started_at: null,
        finish_at: null,
        updated_at: new Date(settledAt),
      })
      const metals = await pool.query<{ amount: string; updated_at: Date }>(
        `select amount, updated_at from station_inventory where station_id = $1 and resource_key = 'metals'`,
        [STATION_ID],
      )
      expect(metals.rows[0]).toEqual({ amount: '7', updated_at: new Date(settledAt) })
    })

    it('inserts and deletes buildings and inventory rows, and reloads the saved state', async () => {
      await seedStations()
      const before = await rowVersions()
      const startedAt = LAST_SIMULATED_AT
      const next: StationState = {
        ...seededState,
        buildings: [
          {
            ...seededState.buildings[0],
            upgrade: { startedAt, finishAt: startedAt + UPGRADE_MS },
          },
          seededState.buildings[1],
          // The storage in slot 7 is deleted, and an assembler takes its slot in the same save.
          {
            id: ASSEMBLER_ID,
            buildingType: 'assembler',
            slotIndex: 7,
            level: 1,
            upgrade: null,
            job: null,
          },
        ],
        inventory: new Map([
          ['conductors', toQuantity(0)],
          ['metals', toQuantity(12)],
          ['station_parts', toQuantity(3)],
        ]),
      }

      await saveChange(() => next)

      expect(await loadStation(STATION_ID)).toEqual(next)
      const docks = await pool.query<{ status: string; finish_at: Date | null }>(
        'select status, finish_at from station_buildings where id = $1',
        [DOCKS_ID],
      )
      expect(docks.rows[0]).toEqual({
        status: 'upgrading',
        finish_at: new Date(startedAt + UPGRADE_MS),
      })
      expect(changedRows(before, await rowVersions())).toEqual([
        `building:${DOCKS_ID}`,
        `building:${STORAGE_ID}`,
        `building:${ASSEMBLER_ID}`,
        `inventory:${STATION_ID}:station_parts`,
        `inventory:${STATION_ID}:water`,
      ])
      const assembler = await pool.query<{ created_at: Date; updated_at: Date }>(
        'select created_at, updated_at from station_buildings where id = $1',
        [ASSEMBLER_ID],
      )
      expect(assembler.rows[0]).toEqual({
        created_at: new Date(LAST_SIMULATED_AT),
        updated_at: new Date(LAST_SIMULATED_AT),
      })
    })

    it('saves the queues in their order, also when no time passed', async () => {
      await seedStations()
      const next: StationState = {
        ...seededState,
        waitingBuilds: [
          {
            id: 'job-2',
            buildingId: DOCKS_ID,
            buildingType: 'mining_docks',
            slotIndex: 1,
            level: 4,
          },
          { id: 'job-1', buildingId: 'new', buildingType: 'radiators', slotIndex: 9, level: 1 },
        ],
        waitingTrips: [
          { id: 'trip-2', asteroidId: 'asteroid-1' },
          { id: 'trip-1', asteroidId: 'asteroid-2' },
        ],
      }
      const before = await rowVersions()

      await saveChange(() => next)

      expect(await loadStation(STATION_ID)).toEqual(next)
      expect(changedRows(before, await rowVersions())).toEqual([`station:${STATION_ID}`])
    })

    it('saves a course, a stop on the way and the parking, with exact positions', async () => {
      await seedStations()
      const drifting: StationState = {
        ...seededState,
        course: {
          to: { x: 500, y: 700 },
          speedUnitsPerHour: 4,
          startedAt: seededState.lastSimulatedAt,
        },
      }
      await saveChange(() => drifting)
      expect(await loadStation(STATION_ID)).toEqual(drifting)

      const waiting: StationState = {
        ...drifting,
        position: { x: 120 + 1 / 3, y: -45 + 2 / 7 },
        course: { to: { x: 500, y: 700 }, speedUnitsPerHour: 4, startedAt: null },
      }
      await saveChange(() => waiting)
      expect(await loadStation(STATION_ID)).toEqual(waiting)

      const parked: StationState = { ...waiting, position: { x: 500, y: 700 }, course: null }
      await saveChange(() => parked)
      expect(await loadStation(STATION_ID)).toEqual(parked)
    })

    it('loads the consumption remainder of each row, leaving out a remainder of zero', async () => {
      await seedStations()
      await pool.query(
        `update station_inventory set consumption_remainder = 999920 where station_id = $1 and resource_key = 'water'`,
        [STATION_ID],
      )

      expect((await loadStation(STATION_ID))?.consumptionRemainders).toEqual(
        new Map([['water', 999_920]]),
      )
    })

    it('writes the amount and remainder of a burned row, a row whose remainder alone changed, and a new row', async () => {
      await seedStations()
      await pool.query(
        `update station_inventory set consumption_remainder = 500000 where station_id = $1 and resource_key = 'metals'`,
        [STATION_ID],
      )
      const before = await rowVersions()

      await saveChange((loaded) => ({
        ...loaded,
        inventory: new Map([
          ...loaded.inventory,
          ['water', toQuantity(99)],
          ['ice', toQuantity(4)],
        ]),
        consumptionRemainders: new Map([
          ['water', 999_920],
          ['ice', 250_000],
        ]),
      }))

      expect(changedRows(before, await rowVersions())).toEqual([
        `inventory:${STATION_ID}:ice`,
        `inventory:${STATION_ID}:metals`,
        `inventory:${STATION_ID}:water`,
      ])
      const rows = await pool.query<{
        resource_key: string
        amount: string
        consumption_remainder: number
      }>(
        `select resource_key, amount, consumption_remainder from station_inventory
         where station_id = $1 order by resource_key`,
        [STATION_ID],
      )
      expect(rows.rows).toEqual([
        { resource_key: 'conductors', amount: '0', consumption_remainder: 0 },
        { resource_key: 'ice', amount: '4', consumption_remainder: 250_000 },
        { resource_key: 'metals', amount: '12', consumption_remainder: 0 },
        { resource_key: 'water', amount: '99', consumption_remainder: 999_920 },
      ])
      expect((await loadStation(STATION_ID))?.consumptionRemainders).toEqual(
        new Map([
          ['ice', 250_000],
          ['water', 999_920],
        ]),
      )
    })

    it('stores and loads the largest safe amount exactly', async () => {
      await seedStations()
      const largest = toQuantity(Number.MAX_SAFE_INTEGER)

      await saveChange((loaded) => ({
        ...loaded,
        inventory: new Map([...loaded.inventory, ['metals', largest]]),
      }))

      expect((await loadStation(STATION_ID))?.inventory.get('metals')).toBe(largest)
    })

    it.each([
      ['level 0 for a building that is not constructing', `level = 0`],
      ['a constructing building above level 0', `status = 'constructing'`],
      ['a negative level', `level = -1, status = 'constructing'`],
      ['an idle building with a timer', `status = 'idle'`],
      ['a running upgrade without a finish', `finish_at = null`],
      ['an upgrade that finishes when it starts', `finish_at = upgrade_started_at`],
    ])('the building table refuses %s', async (_name, assignment) => {
      await seedStations()

      await expect(
        pool.query(`update station_buildings set ${assignment} where id = $1`, [REFINERY_ID]),
      ).rejects.toThrow(/violates check constraint/)
    })

    it.each([
      ['an amount above the largest safe integer', `amount = 9007199254740992`],
      ['a negative consumption remainder', `consumption_remainder = -1`],
      ['a consumption remainder of a whole unit', `consumption_remainder = 1000000`],
    ])('the table refuses %s', async (_name, assignment) => {
      await seedStations()

      await expect(
        pool.query(`update station_inventory set ${assignment} where station_id = $1`, [
          STATION_ID,
        ]),
      ).rejects.toThrow(/violates check constraint/)
    })

    describe('mining operations', () => {
      const ASTEROID_ID = '00000000-0000-4000-8000-00000000d001'
      const FLYING_ID = '00000000-0000-4000-8000-00000000e001'
      const MINING_ID = '00000000-0000-4000-8000-00000000e002'
      const DONE_ID = '00000000-0000-4000-8000-00000000e003'
      const OTHER_ID = '00000000-0000-4000-8000-00000000e004'

      /** The operation that flies out, launched 20 seconds before the seeded settle instant. */
      const flying: MiningOperation = {
        id: FLYING_ID,
        asteroidId: ASTEROID_ID,
        asteroidTemplateId: 'icy_rare',
        phase: 'flying_to_destination',
        startedAt: LAST_SIMULATED_AT - 20_000,
        phaseStartedAt: LAST_SIMULATED_AT - 20_000,
        phaseFinishAt: LAST_SIMULATED_AT + 40_000,
        completedAt: null,
        cargoCapacity: 600,
        travelMs: 60_000,
        miningRateUnitsPerMin: 75.21,
        quantity: 0,
        quantityTarget: 300,
        returnReason: null,
        estimatedAsteroidRemainingUnits: 900,
        asteroidRemainingUnitsAtLaunch: 900,
      }

      /** The operation that mines, launched before `flying`. */
      const mining: MiningOperation = {
        ...flying,
        id: MINING_ID,
        phase: 'mining',
        startedAt: LAST_SIMULATED_AT - 90_000,
        phaseStartedAt: LAST_SIMULATED_AT - 30_000,
        phaseFinishAt: LAST_SIMULATED_AT + 270_000,
        estimatedAsteroidRemainingUnits: null,
        asteroidRemainingUnitsAtLaunch: 1200,
      }

      /** With a completed one, on one asteroid. */
      async function seedOperations(): Promise<void> {
        await seedStations()
        await pool.query(
          `insert into asteroid (id, template_id, x, y, remaining_units)
           values ($1, 'icy_rare', 10, 10, 600)`,
          [ASTEROID_ID],
        )
        for (const operation of [flying, mining]) {
          await pool.query(
            `insert into mining_operations (id, station_id, asteroid_id, status, started_at,
               phase_started_at, phase_finish_at, cargo_capacity, travel_ms,
               mining_rate_units_per_min, quantity, quantity_target,
               estimated_asteroid_remaining_units, asteroid_remaining_units_at_launch,
               created_at, updated_at)
             values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $5, $5)`,
            [
              operation.id,
              STATION_ID,
              ASTEROID_ID,
              operation.phase,
              new Date(operation.startedAt),
              new Date(operation.phaseStartedAt),
              new Date(operation.phaseFinishAt ?? 0),
              operation.cargoCapacity,
              operation.travelMs,
              operation.miningRateUnitsPerMin,
              operation.quantity,
              operation.quantityTarget,
              operation.estimatedAsteroidRemainingUnits,
              operation.asteroidRemainingUnitsAtLaunch,
            ],
          )
        }
        await pool.query(
          `insert into mining_operations (id, station_id, asteroid_id, status, started_at,
             phase_started_at, phase_finish_at, completed_at, cargo_capacity, travel_ms,
             mining_rate_units_per_min, quantity, quantity_target, return_reason)
           values ($1, $2, $3, 'returning', $4, $4, $4, $4, 600, 0, 60, 0, 0, 'cargo_full')`,
          [DONE_ID, STATION_ID, ASTEROID_ID, new Date(SPAWNED_AT)],
        )
      }

      /** With its `xmin`. */
      async function operationVersions(): Promise<Map<string, string>> {
        const result = await pool.query<{ id: string; xmin: string }>(
          `select id, xmin::text as xmin from mining_operations`,
        )
        return new Map(result.rows.map((row) => [row.id, row.xmin]))
      }

      async function operationRow(id: string) {
        const result = await pool.query<{
          status: string
          quantity: number
          return_reason: string | null
          completed_at: Date | null
          updated_at: Date
        }>(
          `select status, quantity, return_reason, completed_at, updated_at
           from mining_operations where id = $1`,
          [id],
        )
        return result.rows[0]
      }

      it('loads the active operations in launch order with their template, and leaves the completed one out', async () => {
        await seedOperations()

        const loaded = await loadStation(STATION_ID)

        expect(loaded?.miningOperations).toEqual([mining, flying])
        expect((await loadStation(OTHER_STATION_ID))?.miningOperations).toEqual([])
      })

      it('writes only the operation whose phase ended, with its reason and the end of the next phase', async () => {
        await seedOperations()
        const before = await operationVersions()
        const settledAt = LAST_SIMULATED_AT + 50_000
        const returning: MiningOperation = {
          ...mining,
          phase: 'returning',
          phaseStartedAt: settledAt,
          phaseFinishAt: settledAt + 60_000,
          quantity: 80,
          quantityTarget: 80,
          returnReason: 'asteroid_depleted',
        }

        await saveChange((loaded) => ({
          ...loaded,
          lastSimulatedAt: settledAt,
          miningOperations: [returning, flying],
        }))

        expect(changedRows(before, await operationVersions())).toEqual([MINING_ID])
        expect(await operationRow(MINING_ID)).toEqual({
          status: 'returning',
          quantity: 80,
          return_reason: 'asteroid_depleted',
          completed_at: null,
          updated_at: new Date(settledAt),
        })
        expect((await loadStation(STATION_ID))?.miningOperations).toEqual([returning, flying])
      })

      it('stores a completed operation with no due instant, and no longer loads it', async () => {
        await seedOperations()
        const returnedAt = LAST_SIMULATED_AT + 10_000
        const completed: MiningOperation = {
          ...flying,
          phase: 'returning',
          phaseStartedAt: LAST_SIMULATED_AT,
          phaseFinishAt: returnedAt,
          completedAt: returnedAt,
          returnReason: null,
        }

        await saveChange((loaded) => ({
          ...loaded,
          lastSimulatedAt: returnedAt,
          miningOperations: [mining, completed],
        }))

        expect(await operationRow(FLYING_ID)).toMatchObject({
          status: 'returning',
          completed_at: new Date(returnedAt),
        })
        expect((await loadStation(STATION_ID))?.miningOperations).toEqual([mining])
      })

      it('inserts the operation a launch adds', async () => {
        await seedOperations()
        const launched: MiningOperation = {
          ...flying,
          id: OTHER_ID,
          startedAt: LAST_SIMULATED_AT,
          phaseStartedAt: LAST_SIMULATED_AT,
          phaseFinishAt: LAST_SIMULATED_AT + 60_000,
        }
        const before = await operationVersions()

        await saveChange((loaded) => ({
          ...loaded,
          miningOperations: [...loaded.miningOperations, launched],
        }))

        expect(changedRows(before, await operationVersions())).toEqual([OTHER_ID])
        expect(await operationRow(OTHER_ID)).toMatchObject({
          status: 'flying_to_destination',
          updated_at: new Date(LAST_SIMULATED_AT),
        })
        expect((await loadStation(STATION_ID))?.miningOperations).toEqual([
          mining,
          flying,
          launched,
        ])
      })

      it.each<[string, (loaded: StationState) => StationState, RegExp]>([
        [
          'a state that drops an active operation',
          (loaded) => ({ ...loaded, miningOperations: [mining] }),
          /without its mining operation/,
        ],
        [
          'an operation moved to another asteroid',
          (loaded) => ({
            ...loaded,
            miningOperations: [{ ...mining, asteroidId: OTHER_ID }, flying],
          }),
          /with another asteroid/,
        ],
        [
          'an operation with another cargo capacity',
          (loaded) => ({
            ...loaded,
            miningOperations: [mining, { ...flying, cargoCapacity: 700 }],
          }),
          /with another asteroid/,
        ],
      ])('refuses to save %s and writes nothing', async (_name, change, expected) => {
        await seedOperations()
        const before = await operationVersions()

        const error: unknown = await saveChange(change).catch((thrown: unknown) => thrown)

        expect(error).toBeInstanceOf(Error)
        expect((error as Error).message).toMatch(expected)
        expect(changedRows(before, await operationVersions())).toEqual([])
      })
    })

    describe('factory jobs', () => {
      async function jobRow(buildingId: string) {
        const result = await pool.query<{
          id: string
          station_id: string
          status: string
          output_remainder: Record<string, number>
          created_at: Date
          updated_at: Date
        }>(
          `select id, station_id, status::text as status, output_remainder, created_at, updated_at
           from factory_jobs where factory_building_id = $1`,
          [buildingId],
        )
        return result.rows[0]
      }

      it.each<[string, FactoryJob]>([
        [
          'a running batch job with two remainders',
          {
            status: 'running',
            blueprintId: 'refine_metal_plates',
            targetCycles: 5,
            cyclesCompleted: 3,
            outputRemainders: new Map([
              ['metal_plates', 999],
              ['conductors', 1],
            ]),
            cycle: { startedAt: LAST_SIMULATED_AT, durationMs: 1, outputPermille: 0 },
          },
        ],
        [
          'a job blocked on missing inputs',
          {
            status: 'blocked',
            blockedReason: 'missing_inputs',
            blueprintId: 'refine_metal_plates',
            targetCycles: null,
            cyclesCompleted: 12,
            outputRemainders: new Map([['metal_plates', 240]]),
          },
        ],
        [
          'a job blocked on full storage',
          {
            status: 'blocked',
            blockedReason: 'storage_full',
            blueprintId: 'refine_metal_plates',
            targetCycles: 2,
            cyclesCompleted: 1,
            outputRemainders: new Map(),
          },
        ],
        [
          'a completed batch job',
          {
            status: 'completed',
            blueprintId: 'refine_metal_plates',
            targetCycles: 2,
            cyclesCompleted: 2,
            outputRemainders: new Map(),
          },
        ],
      ])('stores and reloads %s in the row of the building', async (_name, job) => {
        await seedStations()
        const { id: rowId } = (await jobRow(REFINERY_ID)) ?? { id: undefined }

        await saveChange((loaded) => withBuilding(loaded, REFINERY_ID, { job }))

        const reloaded = await loadStation(STATION_ID)
        expect(reloaded).toEqual(withBuilding(seededState, REFINERY_ID, { job }))
        // A building keeps one row, whatever its job.
        expect((await jobRow(REFINERY_ID))?.id).toBe(rowId)
      })

      it('writes only the job row when a cycle ends and the next starts, dated at the settle instant', async () => {
        await seedStations()
        const before = await rowVersions()
        const settledAt = CYCLE_STARTED_AT + 53_572
        const next: FactoryJob = {
          ...seededJob,
          cyclesCompleted: 5,
          outputRemainders: new Map([['metal_plates', 200]]),
          cycle: { startedAt: settledAt, durationMs: 53_572, outputPermille: 1020 },
        }

        await saveChange((loaded) => ({
          ...withBuilding(loaded, REFINERY_ID, { job: next }),
          lastSimulatedAt: settledAt,
        }))

        expect(changedRows(before, await rowVersions())).toEqual([
          `job:${REFINERY_ID}`,
          `station:${STATION_ID}`,
        ])
        const row = await jobRow(REFINERY_ID)
        expect(row?.output_remainder).toEqual({ metal_plates: 200 })
        expect(row?.created_at).toEqual(new Date(SPAWNED_AT))
        expect(row?.updated_at).toEqual(new Date(settledAt))
        expect((await loadStation(STATION_ID))?.buildings[1]?.job).toEqual(next)
      })

      it('writes no job row when the job is equal, with its remainders in another order', async () => {
        await seedStations()
        await saveChange((loaded) =>
          withBuilding(loaded, REFINERY_ID, {
            job: {
              ...seededJob,
              outputRemainders: new Map([
                ['metal_plates', 80],
                ['conductors', 5],
              ]),
            },
          }),
        )
        const before = await rowVersions()

        await saveChange((loaded) =>
          withBuilding(loaded, REFINERY_ID, {
            job: {
              ...seededJob,
              outputRemainders: new Map([
                ['conductors', 5],
                ['metal_plates', 80],
              ]),
            },
          }),
        )

        expect(changedRows(before, await rowVersions())).toEqual([])
      })

      it('inserts the job of a building that had none, and deletes the job that ends', async () => {
        await seedStations()
        const before = await rowVersions()
        const docksJob: FactoryJob = {
          status: 'blocked',
          blockedReason: 'missing_inputs',
          blueprintId: 'refine_metal_plates',
          targetCycles: null,
          cyclesCompleted: 0,
          outputRemainders: new Map(),
        }

        await saveChange((loaded) =>
          withBuilding(withBuilding(loaded, REFINERY_ID, { job: null }), DOCKS_ID, {
            job: docksJob,
          }),
        )

        expect(changedRows(before, await rowVersions())).toEqual([
          `job:${DOCKS_ID}`,
          `job:${REFINERY_ID}`,
        ])
        expect(await jobRow(REFINERY_ID)).toBeUndefined()
        expect(await jobRow(DOCKS_ID)).toMatchObject({
          station_id: STATION_ID,
          status: 'blocked',
          output_remainder: {},
          created_at: new Date(LAST_SIMULATED_AT),
          updated_at: new Date(LAST_SIMULATED_AT),
        })
        const reloaded = await loadStation(STATION_ID)
        expect(reloaded?.buildings.map((building) => building.job)).toEqual([docksJob, null, null])
      })

      it('deletes the job with its building, and inserts the job of a new building', async () => {
        await seedStations()
        const assemblerJob: FactoryJob = {
          status: 'completed',
          blueprintId: 'assemble_emergency_coolant_pack',
          targetCycles: 1,
          cyclesCompleted: 1,
          outputRemainders: new Map(),
        }
        // The refinery in slot 3 is deleted; an assembler with a job is built in slot 8.
        const next: StationState = {
          ...seededState,
          buildings: [
            seededState.buildings[0],
            seededState.buildings[2],
            {
              id: ASSEMBLER_ID,
              buildingType: 'assembler',
              slotIndex: 8,
              level: 1,
              upgrade: null,
              job: assemblerJob,
            },
          ],
        }

        await saveChange(() => next)

        expect(await jobRow(REFINERY_ID)).toBeUndefined()
        expect(await jobRow(ASSEMBLER_ID)).toMatchObject({ status: 'completed' })
        expect(await loadStation(STATION_ID)).toEqual(next)
      })

      it('loads a job as stored, also one whose blueprint the config does not run', async () => {
        await seedStations()
        await pool.query(
          `update factory_jobs set blueprint_key = 'retired_blueprint' where factory_building_id = $1`,
          [REFINERY_ID],
        )

        expect((await loadStation(STATION_ID))?.buildings[1]?.job).toEqual({
          ...seededJob,
          blueprintId: 'retired_blueprint',
        })
      })

      it('refuses to load a job whose building belongs to another station', async () => {
        await seedStations()
        await pool.query(`update factory_jobs set station_id = $1 where factory_building_id = $2`, [
          STATION_ID,
          '00000000-0000-4000-8000-00000000c009',
        ])

        const error: unknown = await loadStation(STATION_ID).catch((thrown: unknown) => thrown)

        expect(isDomainError(error) && error.code).toBe('invalid_station_state')
      })

      it('refuses to load a job of a building under construction (P2-02)', async () => {
        await seedStations()
        await pool.query(
          `update station_buildings set level = 0, status = 'constructing' where id = $1`,
          [REFINERY_ID],
        )

        const error: unknown = await loadStation(STATION_ID).catch((thrown: unknown) => thrown)

        expect(isDomainError(error) && error.code).toBe('invalid_station_state')
      })

      it('refuses to save a job on a building under construction', async () => {
        await seedStations()
        const before = await rowVersions()

        const error: unknown = await saveChange((loaded) =>
          withBuilding(loaded, REFINERY_ID, { level: 0 }),
        ).catch((thrown: unknown) => thrown)

        expect(isDomainError(error) && error.code).toBe('invalid_station_state')
        expect(changedRows(before, await rowVersions())).toEqual([])
      })

      it.each([
        ['a running job without its cycle start', `cycle_started_at = null`],
        ['a cycle of zero milliseconds', `cycle_duration_ms = 0`],
        ['a negative output permille', `cycle_output_permille = -1`],
        ['a blocked reason on a running job', `blocked_reason = 'missing_inputs'`],
        ['a blocked job with a cycle', `status = 'blocked', blocked_reason = 'missing_inputs'`],
        [
          'a blocked job without a reason',
          `status = 'blocked', cycle_started_at = null, cycle_duration_ms = null, cycle_output_permille = null`,
        ],
        [
          'a completed job that did not reach its target',
          `status = 'completed', target_cycles = 5, cycle_started_at = null, cycle_duration_ms = null, cycle_output_permille = null`,
        ],
        [
          'a completed continuous job',
          `status = 'completed', cycle_started_at = null, cycle_duration_ms = null, cycle_output_permille = null`,
        ],
        ['a running job past its target', `target_cycles = 4`],
        ['a remainder of a whole unit', `output_remainder = '{"metal_plates": 1000}'`],
        ['a negative remainder', `output_remainder = '{"metal_plates": -1}'`],
        ['a fractional remainder', `output_remainder = '{"metal_plates": 1.5}'`],
        ['a remainder that is not a number', `output_remainder = '{"metal_plates": "80"}'`],
        ['remainders that are not an object', `output_remainder = '[80]'`],
      ])('the table refuses %s', async (_name, assignment) => {
        await seedStations()

        await expect(
          pool.query(`update factory_jobs set ${assignment} where factory_building_id = $1`, [
            REFINERY_ID,
          ]),
        ).rejects.toThrow(/violates check constraint/)
      })

      it('the table refuses a second job for one building', async () => {
        await seedStations()

        await expect(
          pool.query(
            `insert into factory_jobs (station_id, factory_building_id, blueprint_key, status, blocked_reason)
             values ($1, $2, 'refine_metal_plates', 'blocked', 'missing_inputs')`,
            [STATION_ID, REFINERY_ID],
          ),
        ).rejects.toThrow(/factory_jobs_building_unique_idx/)
      })
    })

    describe('condition records', () => {
      /** One record of each kind, in key order, as `StationState.conditions` keeps them. */
      const records: StationConditionRecord[] = [
        {
          condition: {
            kind: 'factory_blocked',
            buildingId: REFINERY_ID,
            buildingType: 'refinery',
            blueprintId: 'refine_metal_plates',
            reason: 'missing_inputs',
          },
          openedAt: SPAWNED_AT,
          clearedAt: LAST_SIMULATED_AT - 60_000,
          occurrences: 12,
        },
        {
          condition: { kind: 'resource_dry', resourceKey: 'water' },
          openedAt: LAST_SIMULATED_AT - 1,
          clearedAt: null,
          occurrences: 1,
        },
        {
          condition: { kind: 'station_throttled' },
          openedAt: SPAWNED_AT + 1,
          clearedAt: null,
          occurrences: 3,
        },
        {
          condition: { kind: 'storage_over_capacity' },
          openedAt: LAST_SIMULATED_AT,
          clearedAt: LAST_SIMULATED_AT,
          occurrences: 1,
        },
      ]

      it('stores a record of every kind and loads them in key order', async () => {
        await seedStations()

        await saveChange((loaded) => ({ ...loaded, conditions: records }))

        expect((await loadStation(STATION_ID))?.conditions).toEqual(records)
        expect((await loadStation(OTHER_STATION_ID))?.conditions).toEqual([])
      })

      it('writes no condition row when the records are equal, and replaces them when one changes', async () => {
        await seedStations()
        await saveChange((loaded) => ({ ...loaded, conditions: records }))
        const before = await rowVersions()

        await saveChange((loaded) => ({ ...loaded, conditions: [...records] }))
        expect(changedRows(before, await rowVersions())).toEqual([])

        const continued = records.map((record, index) =>
          index === 2 ? { ...record, occurrences: 4 } : record,
        )
        await saveChange((loaded) => ({ ...loaded, conditions: continued.slice(1) }))
        expect((await loadStation(STATION_ID))?.conditions).toEqual(continued.slice(1))
      })

      it('deletes the record of a blocked job with its building', async () => {
        await seedStations()
        await saveChange((loaded) => ({ ...loaded, conditions: records }))

        await saveChange((loaded) => ({
          ...loaded,
          buildings: loaded.buildings.filter((building) => building.id !== REFINERY_ID),
        }))

        expect((await loadStation(STATION_ID))?.conditions).toEqual(records.slice(1))
      })

      it('the table refuses a record without the subject of its kind, or two records of one subject', async () => {
        await seedStations()
        const insert = (kind: string, resourceKey: string | null) =>
          pool.query(
            `insert into station_conditions (station_id, kind, resource_key, opened_at, occurrences)
             values ($1, $2, $3, $4, 1)`,
            [STATION_ID, kind, resourceKey, new Date(SPAWNED_AT)],
          )

        await expect(insert('resource_dry', null)).rejects.toThrow(/station_conditions_subject_chk/)
        await expect(insert('station_throttled', 'water')).rejects.toThrow(
          /station_conditions_subject_chk/,
        )
        await insert('station_throttled', null)
        await expect(insert('station_throttled', null)).rejects.toThrow(
          /station_conditions_subject_unique/,
        )
      })

      it('migration 0025 opens a record for every job already blocked', async () => {
        await seedStations()
        const migration = readFileSync(
          new URL('../../drizzle/0025_station_conditions.sql', import.meta.url),
          'utf8',
        )
        const backfill = migration.slice(migration.indexOf('INSERT INTO "station_conditions"'))

        await pool.query(backfill)

        // Its row was last written at the spawn instant, before the station was last settled.
        expect((await loadStation(OTHER_STATION_ID))?.conditions).toEqual([
          {
            condition: {
              kind: 'factory_blocked',
              buildingId: '00000000-0000-4000-8000-00000000c009',
              buildingType: 'refinery',
              blueprintId: 'refine_metal_plates',
              reason: 'missing_inputs',
            },
            openedAt: SPAWNED_AT,
            clearedAt: null,
            occurrences: 1,
          },
        ])
        expect((await loadStation(STATION_ID))?.conditions).toEqual([])
      })
    })

    it.each<[string, (loaded: StationState) => StationState, RegExp | string]>([
      [
        'a state that moves back in time',
        (loaded) => ({ ...loaded, lastSimulatedAt: loaded.lastSimulatedAt - 1 }),
        /back in time/,
      ],
      [
        'a state of another station',
        (loaded) => ({ ...loaded, id: OTHER_STATION_ID }),
        /never change/,
      ],
      [
        'a parked station that moved',
        (loaded) => ({ ...loaded, position: { x: 0, y: 0 } }),
        /only a course moves it/,
      ],
      [
        'a pending factory job, which never leaves an instant',
        (loaded) =>
          withBuilding(loaded, REFINERY_ID, {
            job: {
              status: 'pending',
              blueprintId: 'refine_metal_plates',
              targetCycles: null,
              cyclesCompleted: 0,
              outputRemainders: new Map(),
            },
          }),
        'invalid_station_state',
      ],
      [
        'a state that breaks an invariant',
        (loaded) => ({ ...loaded, inventory: new Map([['water', -1 as Quantity]]) }),
        'invalid_station_state',
      ],
    ])('refuses to save %s and writes nothing', async (_name, change, expected) => {
      await seedStations()
      const before = await rowVersions()

      const error: unknown = await saveChange(change).catch((thrown: unknown) => thrown)

      if (typeof expected === 'string') {
        expect(isDomainError(error) && error.code).toBe(expected)
      } else {
        expect(error).toBeInstanceOf(Error)
        expect((error as Error).message).toMatch(expected)
      }
      expect(changedRows(before, await rowVersions())).toEqual([])
    })
  })
})
