import type { ApiErrorResponse, StationSnapshotResponse } from '@beltwork/contracts'
import type { GameCatalog } from '@beltwork/game-config'
import type { FastifyInstance, LightMyRequestResponse } from 'fastify'
import { describe, expect, it } from 'vitest'
import { pool } from '../db/client.js'
import { processDueDomainEventsOnce } from '../services/domain-events.service.js'
import { holdStationLock, waitUntilBlockedBy } from '../test/rowLocks.js'
import { getSessionCookiePair } from '../test/sessionCookie.js'
import { placeBuilding, setStationInventory } from '../test/stationFixtures.js'
import { createTestClock, TEST_CLOCK_START, type TestClock } from '../test/testClock.js'
import { clearTestDatabase } from '../test/testDatabase.js'
import { testCatalogWithBuilding, testGameCatalog } from '../test/testGameConfig.js'
import { buildTestServerWithServices } from '../test/testServer.js'
import type { AppServices } from '../types/api.js'

const runDbTests = process.env.RUN_DB_TESTS === '1'
const T0 = TEST_CLOCK_START.getTime()

/**
 * Levels of storage in gameconfig/buildings.json (50 metals and 25 carbon materials and 120
 * seconds at level 1, cost multiplier 1.55, time multiplier 1.7, `max_level` 12), computed by hand
 * as `base * multiplier ^ (level - 1)` rounded up.
 *
 * - Level 2: 77.5 metals, 38.75 carbon materials, 204 seconds.
 * - Level 4: 186.19 metals, 93.10 carbon materials, 589.56 seconds.
 */
const STORAGE_LEVEL_2 = { cost: { metals: 78, carbon_materials: 39 }, durationMs: 204_000 }
const STORAGE_LEVEL_4 = { cost: { metals: 187, carbon_materials: 94 }, durationMs: 590_000 }
/**
 * Level 6 of storage, the first that its extra level cost reaches (4 station parts from level 6,
 * multiplier 1.6): 50 * 1.55 ^ 5 = 447.33 metals, 223.67 carbon materials, and 4 station parts.
 */
const STORAGE_LEVEL_6_COST = { metals: 448, carbon_materials: 224, station_parts: 4 }
/** Level 2 of the radiators: 15 * 1.5 = 22.5 carbon materials and 40 * 1.5 = 60 water. */
const RADIATORS_LEVEL_2_COST = { carbon_materials: 23, water: 60 }
/** The starting kit of gameconfig/new-station.json, by resource key. */
const STARTING_KIT: Record<string, number> = Object.fromEntries(
  testGameCatalog.config.newStation.startup_resources.map((line) => [
    line.resource_key,
    line.amount,
  ]),
)
/** More of every solid resource than any upgrade of these tests costs. */
const PLENTY = { carbon_materials: 5_000, conductors: 5_000, metals: 5_000 }

type Pilot = {
  app: FastifyInstance
  services: AppServices
  clock: TestClock
  cookie: string
  stationId: string
}

async function startPilot(catalog: GameCatalog = testGameCatalog): Promise<Pilot> {
  await clearTestDatabase()
  const clock = createTestClock()
  const { app, services } = buildTestServerWithServices({
    checkReadiness: async () => {},
    clock,
    catalog,
  })
  const started = await app.inject({ method: 'POST', url: '/v1/session/start-now' })
  const cookie = getSessionCookiePair(started.headers['set-cookie'])
  const station = await app.inject({ method: 'GET', url: '/v1/station', headers: { cookie } })
  return {
    app,
    services,
    clock,
    cookie,
    stationId: station.json<StationSnapshotResponse>().id,
  }
}

function upgrade(
  pilot: Pick<Pilot, 'app' | 'cookie'>,
  buildingId: string,
  payload: unknown = { action: 'upgrade' },
): Promise<LightMyRequestResponse> {
  return pilot.app.inject({
    method: 'PATCH',
    url: `/v1/station/buildings/${buildingId}`,
    headers: { cookie: pilot.cookie },
    payload: payload as Record<string, unknown>,
  })
}

async function snapshot(pilot: Pilot): Promise<StationSnapshotResponse> {
  const response = await pilot.app.inject({
    method: 'GET',
    url: '/v1/station',
    headers: { cookie: pilot.cookie },
  })
  expect(response.statusCode).toBe(200)
  return response.json<StationSnapshotResponse>()
}

/** The inventory of a snapshot as one record, by resource key. */
function inventoryOf(station: StationSnapshotResponse): Record<string, number> {
  return Object.fromEntries(station.inventory.map((line) => [line.resource_key, line.amount]))
}

/** Every amount of `held` less the cost. */
function minus(held: Record<string, number>, cost: Record<string, number>): Record<string, number> {
  return Object.fromEntries(
    Object.entries(held).map(([key, amount]) => [key, amount - (cost[key] ?? 0)]),
  )
}

async function wakeDueAt(stationId: string): Promise<Date[]> {
  const result = await pool.query<{ due_at: Date }>(
    `select due_at from domain_events where station_id = $1 and event_type = 'station.wake.v1'`,
    [stationId],
  )
  return result.rows.map((row) => row.due_at)
}

/**
 * The journal of the station without the constraint entries of roadmap item `P4-07`: the funds of
 * these tests take the station over its storage capacity, which is not what they are about.
 */
async function journal(stationId: string) {
  const result = await pool.query<{
    event_type: string
    description: string
    occurred_at: Date
    metadata_json: unknown
  }>(
    `select event_type, description, occurred_at, metadata_json
     from player_journal_entries
     where player_id = (select player_id from stations where id = $1)
       and event_type not like 'station.constraint.%'
     order by occurred_at, id`,
    [stationId],
  )
  return result.rows
}

describe('PATCH /v1/station/buildings/:buildingId', () => {
  it.runIf(runDbTests)(
    'takes the cost of the next level, starts its upgrade and schedules the wake row at its finish',
    async () => {
      const pilot = await startPilot()
      const storageId = await placeBuilding(pilot.app, pilot.cookie, 'storage', 2)
      const held = { ...STARTING_KIT, carbon_materials: 40, metals: 100 }
      await setStationInventory(pilot.stationId, held)
      pilot.clock.advance(60_000)
      const orderedAt = pilot.clock.now()
      const finishAt = new Date(orderedAt.getTime() + STORAGE_LEVEL_2.durationMs)

      const response = await upgrade(pilot, storageId)

      expect(response.statusCode).toBe(200)
      const station = response.json<StationSnapshotResponse>()
      expect(station.buildings).toEqual([
        {
          id: storageId,
          building_type: 'storage',
          level: 1,
          status: 'upgrading',
          upgrade_started_at: orderedAt.toISOString(),
          upgrade_finish_at: finishAt.toISOString(),
          slot_index: 2,
          factory_job: null,
          next_level: {
            level: 2,
            cost: [
              { resource_key: 'metals', amount: 78 },
              { resource_key: 'carbon_materials', amount: 39 },
            ],
            duration_sec: 204,
            unmet_prerequisites: [],
            // 60 m3 at level 1, and 40 m3 more per level.
            effects: [{ kind: 'storage_capacity_cm3', current: 60_000_000, next: 100_000_000 }],
            life_support_gate: null,
          },
        },
      ])
      expect(inventoryOf(station)).toEqual(minus(held, STORAGE_LEVEL_2.cost))
      expect(await wakeDueAt(pilot.stationId)).toEqual([finishAt])
      const rows = await pool.query<{
        status: string
        level: number
        upgrade_started_at: Date
        finish_at: Date
      }>(
        `select status::text as status, level, upgrade_started_at, finish_at
         from station_buildings where id = $1`,
        [storageId],
      )
      expect(rows.rows).toEqual([
        { status: 'upgrading', level: 1, upgrade_started_at: orderedAt, finish_at: finishAt },
      ])
    },
  )

  it.runIf(runDbTests)(
    'takes the cost and the time of the level it reaches, and completes on the first read after its finish',
    async () => {
      const pilot = await startPilot()
      const storageId = await placeBuilding(pilot.app, pilot.cookie, 'storage', 2, 3)
      await setStationInventory(pilot.stationId, PLENTY)

      const response = await upgrade(pilot, storageId)

      expect(response.statusCode).toBe(200)
      const finishAt = new Date(T0 + STORAGE_LEVEL_4.durationMs)
      expect(response.json<StationSnapshotResponse>().buildings[0]).toMatchObject({
        level: 3,
        status: 'upgrading',
        upgrade_finish_at: finishAt.toISOString(),
        next_level: { level: 4, duration_sec: 590 },
      })
      expect(inventoryOf(response.json<StationSnapshotResponse>())).toEqual({
        ...STARTING_KIT,
        ...minus(PLENTY, STORAGE_LEVEL_4.cost),
      })

      // The building keeps its level until the finish.
      pilot.clock.set(new Date(finishAt.getTime() - 1))
      expect((await snapshot(pilot)).buildings[0]).toMatchObject({ level: 3, status: 'upgrading' })
      expect(await journal(pilot.stationId)).toEqual([])

      // No event handler runs: the read settles the station past the finish.
      pilot.clock.set(new Date(finishAt.getTime() + 10 * 60_000))
      const station = await snapshot(pilot)

      expect(station.buildings[0]).toMatchObject({
        level: 4,
        status: 'idle',
        upgrade_started_at: null,
        upgrade_finish_at: null,
        next_level: { level: 5 },
      })
      expect(await journal(pilot.stationId)).toEqual([
        {
          event_type: 'station.building.upgrade.finalize.v1',
          description: 'Storage upgraded to level 4!',
          occurred_at: finishAt,
          metadata_json: { building_type: 'storage', level: 4 },
        },
      ])
      expect(await wakeDueAt(pilot.stationId)).toEqual([])
    },
  )

  it.runIf(runDbTests)('completes through the wake row when the worker runs', async () => {
    const pilot = await startPilot()
    const storageId = await placeBuilding(pilot.app, pilot.cookie, 'storage', 2)
    await setStationInventory(pilot.stationId, PLENTY)
    expect((await upgrade(pilot, storageId)).statusCode).toBe(200)

    pilot.clock.advance(STORAGE_LEVEL_2.durationMs)
    await processDueDomainEventsOnce(pilot.services)

    expect(await wakeDueAt(pilot.stationId)).toEqual([])
    expect(await journal(pilot.stationId)).toEqual([
      expect.objectContaining({
        description: 'Storage upgraded to level 2!',
        occurred_at: new Date(T0 + STORAGE_LEVEL_2.durationMs),
      }),
    ])
    const levels = await pool.query<{ level: number; status: string }>(
      'select level, status::text as status from station_buildings where id = $1',
      [storageId],
    )
    expect(levels.rows).toEqual([{ level: 2, status: 'idle' }])
  })

  it.runIf(runDbTests)(
    'answers 409 max_level_reached at the cap and shows no next level',
    async () => {
      const pilot = await startPilot()
      const storageId = await placeBuilding(pilot.app, pilot.cookie, 'storage', 2, 12)
      await setStationInventory(pilot.stationId, PLENTY)

      const response = await upgrade(pilot, storageId)

      expect(response.statusCode).toBe(409)
      expect(response.json()).toEqual({ error: 'max_level_reached' })
      const station = await snapshot(pilot)
      expect(station.buildings[0]).toMatchObject({ level: 12, status: 'idle', next_level: null })
      expect(inventoryOf(station)).toEqual({ ...STARTING_KIT, ...PLENTY })
    },
  )

  it.runIf(runDbTests)(
    'answers 409 life_support_level_too_low for a factory above the level of life support, dry or not',
    async () => {
      const pilot = await startPilot()
      const lifeSupportId = await placeBuilding(pilot.app, pilot.cookie, 'life_support', 5, 2)
      const refineryId = await placeBuilding(pilot.app, pilot.cookie, 'refinery', 6, 2)
      // The radiators that the refinery requires (P7-12), so that only the gate refuses.
      await placeBuilding(pilot.app, pilot.cookie, 'radiators', 7)
      // No water: life support is dry, and the gate still allows its level, 2 (P4-05).
      await setStationInventory(pilot.stationId, { ...PLENTY, water: 0 })

      const refused = await upgrade(pilot, refineryId)

      expect(refused.statusCode).toBe(409)
      expect(refused.json()).toEqual({ error: 'life_support_level_too_low' })
      expect(inventoryOf(await snapshot(pilot))).toMatchObject(PLENTY)

      // Life support at level 3 allows level 3 of the refinery.
      await setStationInventory(pilot.stationId, { water: 1_000 })
      expect((await upgrade(pilot, lifeSupportId)).statusCode).toBe(200)
      pilot.clock.advance(60 * 60_000)
      const upgraded = await upgrade(pilot, refineryId)
      expect(upgraded.statusCode).toBe(200)
      const refinery = upgraded
        .json<StationSnapshotResponse>()
        .buildings.find((building) => building.id === refineryId)
      expect(refinery).toMatchObject({ level: 2, status: 'upgrading' })
    },
  )

  it.runIf(runDbTests)(
    'answers 409 construction_queue_full while another building is constructing or upgrading',
    async () => {
      const pilot = await startPilot()
      await setStationInventory(pilot.stationId, { ...PLENTY, water: 500 })
      const storageId = await placeBuilding(pilot.app, pilot.cookie, 'storage', 2)
      const radiatorsId = await placeBuilding(pilot.app, pilot.cookie, 'radiators', 3)

      const build = await pilot.app.inject({
        method: 'POST',
        url: '/v1/station/buildings',
        headers: { cookie: pilot.cookie },
        payload: { building_type: 'life_support', slot_index: 1 },
      })
      expect(build.statusCode).toBe(200)
      const duringConstruction = await upgrade(pilot, storageId)

      pilot.clock.advance(10 * 60_000)
      expect((await upgrade(pilot, radiatorsId)).statusCode).toBe(200)
      const duringUpgrade = await upgrade(pilot, storageId)

      for (const response of [duringConstruction, duringUpgrade]) {
        expect(response.statusCode).toBe(409)
        expect(response.json()).toEqual({ error: 'construction_queue_full' })
      }
    },
  )

  it.runIf(runDbTests)(
    'answers 409 building_under_construction and building_already_upgrading for the building of the running job',
    async () => {
      const pilot = await startPilot()
      await setStationInventory(pilot.stationId, { ...PLENTY, water: 500 })
      const build = await pilot.app.inject({
        method: 'POST',
        url: '/v1/station/buildings',
        headers: { cookie: pilot.cookie },
        payload: { building_type: 'life_support', slot_index: 1 },
      })
      const lifeSupportId = build.json<StationSnapshotResponse>().buildings[0]?.id ?? ''

      const whileConstructing = await upgrade(pilot, lifeSupportId)

      pilot.clock.advance(10 * 60_000)
      expect((await upgrade(pilot, lifeSupportId)).statusCode).toBe(200)
      const whileUpgrading = await upgrade(pilot, lifeSupportId)

      expect(whileConstructing.statusCode).toBe(409)
      expect(whileConstructing.json()).toEqual({ error: 'building_under_construction' })
      expect(whileUpgrading.statusCode).toBe(409)
      expect(whileUpgrading.json()).toEqual({ error: 'building_already_upgrading' })
      expect(await wakeDueAt(pilot.stationId)).toHaveLength(1)
    },
  )

  it.runIf(runDbTests)(
    'answers 409 prerequisite_not_met when the config raised a prerequisite after the build',
    async () => {
      const pilot = await startPilot(
        testCatalogWithBuilding('refinery', {
          unlock_prereqs: { buildings_required: ['life_support:2'] },
        }),
      )
      await setStationInventory(pilot.stationId, PLENTY)
      await placeBuilding(pilot.app, pilot.cookie, 'life_support', 1)
      const refineryId = await placeBuilding(pilot.app, pilot.cookie, 'refinery', 2)

      const response = await upgrade(pilot, refineryId)

      expect(response.statusCode).toBe(409)
      expect(response.json()).toEqual({ error: 'prerequisite_not_met' })
      expect((await snapshot(pilot)).buildings[1]?.next_level?.unmet_prerequisites).toEqual([
        { building_type: 'life_support', level: 2, current_level: 1 },
      ])
    },
  )

  it.runIf(runDbTests)(
    'answers 409 insufficient_resources and leaves the station unchanged',
    async () => {
      const pilot = await startPilot()
      const storageId = await placeBuilding(pilot.app, pilot.cookie, 'storage', 2)

      // Storage level 2 costs 78 metals and 39 carbon materials; the starting kit has 50 and 15.
      const response = await upgrade(pilot, storageId)

      expect(response.statusCode).toBe(409)
      expect(response.json()).toEqual({ error: 'insufficient_resources' })
      const station = await snapshot(pilot)
      expect(station.buildings[0]).toMatchObject({ level: 1, status: 'idle' })
      expect(inventoryOf(station)).toEqual(STARTING_KIT)
      expect(await wakeDueAt(pilot.stationId)).toEqual([])
    },
  )

  it.runIf(runDbTests)(
    'asks for the station parts of an extra level cost, and takes them with the rest (P3-09)',
    async () => {
      const pilot = await startPilot()
      const storageId = await placeBuilding(pilot.app, pilot.cookie, 'storage', 2, 5)
      await setStationInventory(pilot.stationId, PLENTY)

      // The snapshot shows the parts in the cost of the next level, after the base resources.
      expect((await snapshot(pilot)).buildings[0]?.next_level?.cost).toEqual(
        Object.entries(STORAGE_LEVEL_6_COST).map(([resource_key, amount]) => ({
          resource_key,
          amount,
        })),
      )
      const refused = await upgrade(pilot, storageId)
      expect(refused.statusCode).toBe(409)
      expect(refused.json()).toEqual({ error: 'insufficient_resources' })

      await setStationInventory(pilot.stationId, { station_parts: 5 })
      const response = await upgrade(pilot, storageId)

      expect(response.statusCode).toBe(200)
      expect(inventoryOf(response.json<StationSnapshotResponse>())).toEqual({
        ...STARTING_KIT,
        ...minus({ ...PLENTY, station_parts: 5 }, STORAGE_LEVEL_6_COST),
      })
    },
  )

  it.runIf(runDbTests)('upgrades a building whose type the catalog no longer enables', async () => {
    const pilot = await startPilot(testCatalogWithBuilding('storage', { enabled: false }))
    const storageId = await placeBuilding(pilot.app, pilot.cookie, 'storage', 2)
    await setStationInventory(pilot.stationId, PLENTY)

    const response = await upgrade(pilot, storageId)

    expect(response.statusCode).toBe(200)
    expect(response.json<StationSnapshotResponse>().buildings[0]?.status).toBe('upgrading')
  })

  it.runIf(runDbTests)(
    'lets only one of two concurrent upgrades start and spend resources',
    async () => {
      const pilot = await startPilot()
      const storageId = await placeBuilding(pilot.app, pilot.cookie, 'storage', 2)
      const radiatorsId = await placeBuilding(pilot.app, pilot.cookie, 'radiators', 3)
      // Enough for storage (39 carbon materials) or the radiators (23), not both.
      const held = { carbon_materials: 39, conductors: 0, metals: 100, water: 60 }
      await setStationInventory(pilot.stationId, held)

      // Both upgrades wait for a transaction that holds the station lock, then run one after the
      // other: the second sees the running upgrade and the debit of the first.
      const holder = await holdStationLock(pilot.stationId)
      let requests: Array<Promise<LightMyRequestResponse>>
      try {
        requests = [upgrade(pilot, storageId), upgrade(pilot, radiatorsId)]
        await waitUntilBlockedBy(holder.pid, 2)
      } finally {
        await holder.commit()
      }
      const responses = await Promise.all(requests)

      const succeeded = responses.filter((response) => response.statusCode === 200)
      const refused = responses.filter((response) => response.statusCode === 409)
      expect(succeeded).toHaveLength(1)
      expect(refused).toHaveLength(1)
      expect(refused[0]?.json()).toEqual({ error: 'construction_queue_full' })

      const station = await snapshot(pilot)
      const upgrading = station.buildings.filter((building) => building.status === 'upgrading')
      expect(upgrading).toHaveLength(1)
      const cost =
        upgrading[0]?.building_type === 'storage' ? STORAGE_LEVEL_2.cost : RADIATORS_LEVEL_2_COST
      expect(inventoryOf(station)).toEqual(minus(held, cost))
    },
  )

  it.runIf(runDbTests)('answers 404 for an id that is not a UUID', async () => {
    const pilot = await startPilot()

    const response = await upgrade(pilot, 'not-a-uuid')

    expect(response.statusCode).toBe(404)
    expect(response.json()).toEqual({ error: 'building_not_found' })
  })

  it.runIf(runDbTests)('answers 404 for an unknown building', async () => {
    const pilot = await startPilot()

    const response = await upgrade(pilot, '00000000-0000-0000-0000-000000000001')

    expect(response.statusCode).toBe(404)
    expect(response.json()).toEqual({ error: 'building_not_found' })
  })

  it.runIf(runDbTests)('answers 404 for a building of another player', async () => {
    const pilot = await startPilot()
    const storageId = await placeBuilding(pilot.app, pilot.cookie, 'storage', 2)
    const otherStart = await pilot.app.inject({ method: 'POST', url: '/v1/session/start-now' })
    const otherCookie = getSessionCookiePair(otherStart.headers['set-cookie'])

    const response = await upgrade({ app: pilot.app, cookie: otherCookie }, storageId)

    expect(response.statusCode).toBe(404)
    expect(response.json()).toEqual({ error: 'building_not_found' })
  })

  it.runIf(runDbTests)('answers 400 for an action other than upgrade', async () => {
    const pilot = await startPilot()

    const response = await upgrade(pilot, '00000000-0000-0000-0000-000000000001', {
      action: 'not_upgrade',
    })

    expect(response.statusCode).toBe(400)
    expect(response.json<ApiErrorResponse>().error).toBe('invalid_payload')
  })
})
