import type { StationSnapshotResponse } from '@beltwork/contracts'
import type { GameCatalog } from '@beltwork/game-config'
import type { FastifyInstance, LightMyRequestResponse } from 'fastify'
import { describe, expect, it } from 'vitest'
import { pool } from '../db/client.js'
import { holdStationLock, waitUntilBlockedBy } from '../test/rowLocks.js'
import { getSessionCookiePair } from '../test/sessionCookie.js'
import { placeBuilding, setStationInventory } from '../test/stationFixtures.js'
import { createTestClock, TEST_CLOCK_START, type TestClock } from '../test/testClock.js'
import { clearTestDatabase } from '../test/testDatabase.js'
import { testCatalogWithBuilding, testGameCatalog, testGameConfig } from '../test/testGameConfig.js'
import { buildTestServer } from '../test/testServer.js'

const runDbTests = process.env.RUN_DB_TESTS === '1'
const T0 = TEST_CLOCK_START.getTime()

/**
 * Level 1 of life support in gameconfig/buildings.json: the one building the starting kit of
 * gameconfig/new-station.json (water 200, metals 50, conductors 25, carbon materials 15) pays for.
 * The test server's new station starts bare, without the startup buildings (test/testGameConfig.ts).
 */
const LIFE_SUPPORT_COST = { metals: 35, conductors: 20, water: 80 }
const LIFE_SUPPORT_DURATION_MS = 140_000
const STARTING_KIT = { carbon_materials: 15, conductors: 45, metals: 50, water: 200 }
/**
 * How long built life support takes to burn the 120 water the build leaves, at 0.001 units per
 * second (`operational_rules.consumes_per_sec`, ADR-0007, section 6): 120 000 seconds.
 */
const LIFE_SUPPORT_DRY_AFTER_MS = 120_000_000

type Pilot = {
  app: FastifyInstance
  clock: TestClock
  cookie: string
  stationId: string
}

async function startPilot(catalog: GameCatalog = testGameCatalog): Promise<Pilot> {
  await clearTestDatabase()
  const clock = createTestClock()
  const app = buildTestServer({ checkReadiness: async () => {}, clock, catalog })
  const started = await app.inject({ method: 'POST', url: '/v1/session/start-now' })
  const cookie = getSessionCookiePair(started.headers['set-cookie'])
  const station = await app.inject({ method: 'GET', url: '/v1/station', headers: { cookie } })
  return { app, clock, cookie, stationId: station.json<StationSnapshotResponse>().id }
}

function build(
  pilot: Pilot,
  buildingType: string,
  slotIndex: number,
): Promise<LightMyRequestResponse> {
  return pilot.app.inject({
    method: 'POST',
    url: '/v1/station/buildings',
    headers: { cookie: pilot.cookie },
    payload: { building_type: buildingType, slot_index: slotIndex },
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
    importance: string
    description: string
    occurred_at: Date
    metadata_json: unknown
  }>(
    `select event_type, importance, description, occurred_at, metadata_json
     from player_journal_entries
     where player_id = (select player_id from stations where id = $1)
       and event_type not like 'station.constraint.%'
     order by occurred_at, id`,
    [stationId],
  )
  return result.rows
}

describe('POST /v1/station/buildings', () => {
  it.runIf(runDbTests)(
    'takes the cost, starts the construction at level 0 and schedules the wake row at its finish',
    async () => {
      const pilot = await startPilot()
      pilot.clock.advance(60_000)
      const orderedAt = pilot.clock.now()

      const response = await build(pilot, 'life_support', 3)

      expect(response.statusCode).toBe(200)
      const station = response.json<StationSnapshotResponse>()
      const finishAt = new Date(orderedAt.getTime() + LIFE_SUPPORT_DURATION_MS)
      expect(station.buildings).toEqual([
        {
          id: expect.any(String) as unknown,
          building_type: 'life_support',
          level: 0,
          status: 'constructing',
          upgrade_started_at: orderedAt.toISOString(),
          upgrade_finish_at: finishAt.toISOString(),
          slot_index: 3,
          factory_job: null,
          // The level the construction reaches, whose cost the build took.
          next_level: {
            level: 1,
            cost: [
              { resource_key: 'metals', amount: 35 },
              { resource_key: 'conductors', amount: 20 },
              { resource_key: 'water', amount: 80 },
            ],
            duration_sec: 140,
            unmet_prerequisites: [],
            // Under construction it allows no factory level yet; level 1 allows level 1.
            effects: [{ kind: 'factory_level_gate', current: 0, next: 1 }],
            life_support_gate: null,
          },
        },
      ])
      expect(inventoryOf(station)).toEqual(minus(STARTING_KIT, LIFE_SUPPORT_COST))
      expect(station.buildable_buildings.map((building) => building.id)).not.toContain(
        'life_support',
      )
      expect(await wakeDueAt(pilot.stationId)).toEqual([finishAt])
      const rows = await pool.query<{
        status: string
        level: number
        upgrade_started_at: Date
        finish_at: Date
        created_at: Date
        updated_at: Date
      }>(
        `select status::text as status, level, upgrade_started_at, finish_at, created_at, updated_at
         from station_buildings`,
      )
      expect(rows.rows).toEqual([
        {
          status: 'constructing',
          level: 0,
          upgrade_started_at: orderedAt,
          finish_at: finishAt,
          created_at: orderedAt,
          updated_at: orderedAt,
        },
      ])
    },
  )

  it.runIf(runDbTests)(
    'completes the construction on the first read after its finish, with the worker stopped',
    async () => {
      const pilot = await startPilot()
      expect((await build(pilot, 'life_support', 1)).statusCode).toBe(200)
      const finishAt = new Date(T0 + LIFE_SUPPORT_DURATION_MS)

      pilot.clock.set(new Date(finishAt.getTime() - 1))
      expect((await snapshot(pilot)).buildings[0]).toMatchObject({
        level: 0,
        status: 'constructing',
      })
      expect(await journal(pilot.stationId)).toEqual([])

      // No event handler runs: the read settles the station past the finish.
      pilot.clock.set(new Date(finishAt.getTime() + 10 * 60_000))
      const station = await snapshot(pilot)

      expect(station.buildings[0]).toMatchObject({
        building_type: 'life_support',
        level: 1,
        status: 'idle',
        upgrade_finish_at: null,
      })
      expect(await journal(pilot.stationId)).toEqual([
        {
          event_type: 'station.building.construction.completed.v1',
          importance: 'important',
          description: 'Life Support construction completed!',
          occurred_at: finishAt,
          metadata_json: { building_type: 'life_support', level: 1 },
        },
      ])
      // The construction's wake is used. The next change is the instant life support runs dry,
      // which the snapshot names. That instant writes a supply warning to the journal (roadmap
      // item P4-07), so a wake waits for it.
      const dryAt = new Date(finishAt.getTime() + LIFE_SUPPORT_DRY_AFTER_MS)
      expect(station.next_change_at).toBe(dryAt.toISOString())
      expect(await wakeDueAt(pilot.stationId)).toEqual([dryAt])
      // The refinery requires life support at level 1, which the station now meets, and the
      // radiators (P7-12), which it still lacks.
      expect(
        station.buildable_buildings.find((building) => building.id === 'refinery')
          ?.unmet_prerequisites,
      ).toEqual([{ building_type: 'radiators', current_level: 0, level: 1 }])
    },
  )

  it.runIf(runDbTests)(
    'lists every enabled building with the cost, duration and unmet prerequisites of level 1',
    async () => {
      const pilot = await startPilot()
      await placeBuilding(pilot.app, pilot.cookie, 'refinery', 1)

      const station = await snapshot(pilot)

      // Hand-computed from gameconfig/buildings.json: level 1 costs `base_build_cost` and takes
      // `base_build_time_sec`.
      const byId = new Map(station.buildable_buildings.map((building) => [building.id, building]))
      expect(byId.get('mining_docks')).toEqual({
        id: 'mining_docks',
        name: 'Mining Docks',
        cost: [
          { resource_key: 'metals', amount: 85 },
          { resource_key: 'conductors', amount: 20 },
          { resource_key: 'carbon_materials', amount: 30 },
        ],
        duration_sec: 220,
        unmet_prerequisites: [{ building_type: 'scanner_survey', level: 1, current_level: 0 }],
      })
      expect(byId.get('assembler')?.unmet_prerequisites).toEqual([
        { building_type: 'refinery', level: 2, current_level: 1 },
        { building_type: 'life_support', level: 2, current_level: 0 },
      ])
      expect(byId.get('storage')).toMatchObject({ duration_sec: 120, unmet_prerequisites: [] })
      expect(byId.has('refinery')).toBe(false)
      // Every cost line names a resource: credits are never a building cost (D8).
      const resourceIds = new Set(testGameCatalog.config.resources.resources.map((r) => r.id))
      for (const building of station.buildable_buildings) {
        for (const line of building.cost) {
          expect(resourceIds.has(line.resource_key)).toBe(true)
        }
      }
    },
  )

  it.runIf(runDbTests)('answers 400 for a slot out of range', async () => {
    const pilot = await startPilot()

    const response = await build(pilot, 'life_support', 11)

    expect(response.statusCode).toBe(400)
    expect(response.json()).toMatchObject({ error: 'invalid_payload' })
  })

  it.runIf(runDbTests)('answers 400 for a type the catalog does not have', async () => {
    const pilot = await startPilot()

    const response = await build(pilot, 'unknown_building', 1)

    expect(response.statusCode).toBe(400)
    expect(response.json()).toEqual({ error: 'unsupported_building_type' })
  })

  it.runIf(runDbTests)(
    'answers 400 for a type the catalog does not enable, and does not list it',
    async () => {
      const pilot = await startPilot(testCatalogWithBuilding('life_support', { enabled: false }))

      const response = await build(pilot, 'life_support', 1)

      expect(response.statusCode).toBe(400)
      expect(response.json()).toEqual({ error: 'unsupported_building_type' })
      expect(
        (await snapshot(pilot)).buildable_buildings.map((building) => building.id),
      ).not.toContain('life_support')
    },
  )

  it.runIf(runDbTests)('answers 409 slot_occupied for a slot that holds a building', async () => {
    const pilot = await startPilot()
    await placeBuilding(pilot.app, pilot.cookie, 'storage', 1)

    const response = await build(pilot, 'life_support', 1)

    expect(response.statusCode).toBe(409)
    expect(response.json()).toEqual({ error: 'slot_occupied' })
  })

  it.runIf(runDbTests)(
    'answers 409 building_type_already_exists for a type under construction',
    async () => {
      const pilot = await startPilot()
      expect((await build(pilot, 'life_support', 1)).statusCode).toBe(200)

      const response = await build(pilot, 'life_support', 2)

      expect(response.statusCode).toBe(409)
      expect(response.json()).toEqual({ error: 'building_type_already_exists' })
    },
  )

  it.runIf(runDbTests)(
    'answers 409 prerequisite_not_met while the required building is missing or under construction',
    async () => {
      const pilot = await startPilot()
      await setStationInventory(pilot.stationId, {
        carbon_materials: 500,
        conductors: 500,
        metals: 500,
        water: 500,
      })

      const withoutLifeSupport = await build(pilot, 'refinery', 2)
      expect((await build(pilot, 'life_support', 1)).statusCode).toBe(200)
      const whileConstructing = await build(pilot, 'refinery', 2)

      for (const response of [withoutLifeSupport, whileConstructing]) {
        expect(response.statusCode).toBe(409)
        expect(response.json()).toEqual({ error: 'prerequisite_not_met' })
      }
    },
  )

  it.runIf(runDbTests)(
    'answers 409 construction_queue_full while a construction or an upgrade runs',
    async () => {
      const pilot = await startPilot()
      await setStationInventory(pilot.stationId, {
        carbon_materials: 500,
        metals: 500,
        conductors: 500,
        water: 500,
      })
      const storageId = await placeBuilding(pilot.app, pilot.cookie, 'storage', 5)

      expect((await build(pilot, 'life_support', 1)).statusCode).toBe(200)
      const duringConstruction = await build(pilot, 'radiators', 2)

      pilot.clock.advance(LIFE_SUPPORT_DURATION_MS)
      const upgrade = await pilot.app.inject({
        method: 'PATCH',
        url: `/v1/station/buildings/${storageId}`,
        headers: { cookie: pilot.cookie },
        payload: { action: 'upgrade' },
      })
      expect(upgrade.statusCode).toBe(200)
      const duringUpgrade = await build(pilot, 'radiators', 2)

      for (const response of [duringConstruction, duringUpgrade]) {
        expect(response.statusCode).toBe(409)
        expect(response.json()).toEqual({ error: 'construction_queue_full' })
      }
    },
  )

  it.runIf(runDbTests)(
    'answers 409 insufficient_resources and leaves the station unchanged',
    async () => {
      const pilot = await startPilot()

      // The fusion reactor costs 80 metals; the starting kit has 50.
      const response = await build(pilot, 'fusion_reactor', 1)

      expect(response.statusCode).toBe(409)
      expect(response.json()).toEqual({ error: 'insufficient_resources' })
      const station = await snapshot(pilot)
      expect(station.buildings).toEqual([])
      expect(inventoryOf(station)).toEqual(STARTING_KIT)
      expect(await wakeDueAt(pilot.stationId)).toEqual([])
    },
  )

  it.runIf(runDbTests)(
    'lets only one of two concurrent builds spend resources that pay for one',
    async () => {
      const pilot = await startPilot()
      // Enough for life support (35 metals, 20 conductors) or the scanner (30 metals, 35
      // conductors), not both.
      const held = { carbon_materials: 0, conductors: 35, metals: 55, water: 80 }
      await setStationInventory(pilot.stationId, held)

      // Both builds wait for a transaction that holds the station lock, then run one after the
      // other: the second sees the construction and the debit of the first.
      const holder = await holdStationLock(pilot.stationId)
      let requests: Array<Promise<LightMyRequestResponse>>
      try {
        requests = [build(pilot, 'life_support', 1), build(pilot, 'scanner_survey', 2)]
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
      expect(station.buildings).toHaveLength(1)
      const builtType = station.buildings[0]?.building_type
      const cost = testGameConfig.catalog.buildingsById.get(builtType ?? '')?.base_build_cost ?? {}
      expect(inventoryOf(station)).toEqual(minus(held, cost))
    },
  )
})
