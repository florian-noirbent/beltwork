import {
  BUILDING_STATUSES,
  isDomainError,
  toQuantity,
  type Quantity,
  type StationBuildingState,
  type StationState,
} from '@beltwork/domain'
import { sql } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { db, pool } from '../db/client.js'
import { withStationLock } from '../db/row-locks.js'
import { buildingStatusEnum } from '../db/schema.js'
import { clearTestDatabase } from '../test/testDatabase.js'
import { DrizzleStationRepository } from './station.repository.js'

const runDbTests = process.env.RUN_DB_TESTS === '1'

/** Duration of the seeded upgrade and of the one a test starts. No duration is fixed any more. */
const UPGRADE_MS = 95_000
const repository = new DrizzleStationRepository()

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

/**
 * Inserts a station with three buildings (one upgrading) and three inventory rows, and a second
 * station of another player with one building and one inventory row, which no save may touch.
 */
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
       ('00000000-0000-4000-8000-00000000c009', $5, 1, 'storage', 1, 'idle', null, null, $6, $6)`,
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
      job: null,
    },
    { id: STORAGE_ID, buildingType: 'storage', slotIndex: 7, level: 4, upgrade: null, job: null },
  ],
  inventory: new Map([
    ['conductors', toQuantity(0)],
    ['metals', toQuantity(12)],
    ['water', toQuantity(100)],
  ]),
}

/**
 * Every stored row of both stations with its `xmin`, the id of the transaction that last wrote
 * it. A row that a save did not write keeps its `xmin`.
 */
async function rowVersions(): Promise<Map<string, string>> {
  const result = await pool.query<{ key: string; xmin: string }>(
    `select 'station:' || id as key, xmin::text as xmin from stations
     union all select 'building:' || id, xmin::text from station_buildings
     union all select 'inventory:' || station_id || ':' || resource_key, xmin::text from station_inventory`,
  )
  return new Map(result.rows.map((row) => [row.key, row.xmin]))
}

/**
 * Keys of the rows that were written, inserted or deleted between two calls of `rowVersions`.
 */
function changedRows(before: Map<string, string>, after: Map<string, string>): string[] {
  const keys = new Set([...before.keys(), ...after.keys()])
  return [...keys].filter((key) => before.get(key) !== after.get(key)).sort()
}

/** Loads the seeded station under its lock, saves `change(loaded)` and commits. */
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

/** Loads a station in a transaction of its own. */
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
 * Runs `change` on the seeded rows with the two status checks of `station_buildings` dropped, then
 * loads the station, all in one transaction that is rolled back, so that a test can show what the
 * repository does with a row the checks would refuse.
 *
 * @returns What the load threw.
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

    it('keeps the consumption remainder of a row whose amount it updates, and inserts rows with 0', async () => {
      await seedStations()
      await pool.query(
        `update station_inventory set consumption_remainder = 999920 where station_id = $1 and resource_key = 'water'`,
        [STATION_ID],
      )

      await saveChange((loaded) => ({
        ...loaded,
        inventory: new Map([
          ...loaded.inventory,
          ['water', toQuantity(99)],
          ['ice', toQuantity(4)],
        ]),
      }))

      const rows = await pool.query<{
        resource_key: string
        amount: string
        consumption_remainder: number
      }>(
        `select resource_key, amount, consumption_remainder from station_inventory
         where station_id = $1 and resource_key in ('water', 'ice') order by resource_key`,
        [STATION_ID],
      )
      expect(rows.rows).toEqual([
        { resource_key: 'ice', amount: '4', consumption_remainder: 0 },
        { resource_key: 'water', amount: '99', consumption_remainder: 999_920 },
      ])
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
      ['a moved station', (loaded) => ({ ...loaded, position: { x: 0, y: 0 } }), /never change/],
      [
        'a factory job, which it does not store yet',
        (loaded) =>
          withBuilding(loaded, REFINERY_ID, {
            job: {
              status: 'blocked',
              blockedReason: 'missing_inputs',
              blueprintId: 'refine_metal_plates',
              targetCycles: null,
              cyclesCompleted: 0,
              outputRemainders: new Map(),
            },
          }),
        /factory jobs are stored from roadmap item P3-03/,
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
