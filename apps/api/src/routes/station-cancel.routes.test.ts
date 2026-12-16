import type { StationSnapshotResponse } from '@beltwork/contracts'
import type { FastifyInstance, LightMyRequestResponse } from 'fastify'
import { describe, expect, it } from 'vitest'
import { pool } from '../db/client.js'
import { holdStationLock, waitUntilBlockedBy } from '../test/rowLocks.js'
import { getSessionCookiePair } from '../test/sessionCookie.js'
import { buildReactor, placeBuilding, setStationInventory } from '../test/stationFixtures.js'
import { createTestClock, TEST_CLOCK_START, type TestClock } from '../test/testClock.js'
import { clearTestDatabase } from '../test/testDatabase.js'
import { testCatalogWithBuilding } from '../test/testGameConfig.js'
import { buildTestServer } from '../test/testServer.js'

const runDbTests = process.env.RUN_DB_TESTS === '1'
const T0 = TEST_CLOCK_START.getTime()

/**
 * Level 1 of life support in gameconfig/buildings.json: 35 metals, 20 conductors and 80 water, and
 * 140 seconds.
 */
const LIFE_SUPPORT_LEVEL_1 = {
  cost: { metals: 35, conductors: 20, water: 80 },
  durationMs: 140_000,
}
/**
 * Level 2 of storage: 50 * 1.55 = 77.5 metals and 25 * 1.55 = 38.75 carbon materials, rounded up,
 * and 120 * 1.4 = 168 seconds.
 */
const STORAGE_LEVEL_2 = { cost: { metals: 78, carbon_materials: 39 }, durationMs: 168_000 }
/** What every test station holds: enough for any job of these tests, and no more. */
const HELD = { carbon_materials: 100, conductors: 100, metals: 200, water: 200 }

type Pilot = {
  app: FastifyInstance
  clock: TestClock
  cookie: string
  stationId: string
}

async function startPilot(app?: FastifyInstance, clock?: TestClock): Promise<Pilot> {
  const pilotClock = clock ?? createTestClock()
  const pilotApp = app ?? buildTestServer({ checkReadiness: async () => {}, clock: pilotClock })
  const started = await pilotApp.inject({ method: 'POST', url: '/v1/session/start-now' })
  const cookie = getSessionCookiePair(started.headers['set-cookie'])
  const station = await pilotApp.inject({ method: 'GET', url: '/v1/station', headers: { cookie } })
  const stationId = station.json<StationSnapshotResponse>().id
  await setStationInventory(stationId, HELD)
  return { app: pilotApp, clock: pilotClock, cookie, stationId }
}

function patchBuilding(
  pilot: Pick<Pilot, 'app' | 'cookie'>,
  buildingId: string,
  action: 'upgrade' | 'cancel',
  idempotencyKey?: string,
): Promise<LightMyRequestResponse> {
  return pilot.app.inject({
    method: 'PATCH',
    url: `/v1/station/buildings/${buildingId}`,
    headers: {
      cookie: pilot.cookie,
      ...(idempotencyKey === undefined ? {} : { 'idempotency-key': idempotencyKey }),
    },
    payload: { action },
  })
}

async function build(pilot: Pilot, buildingType: string, slotIndex: number): Promise<string> {
  const response = await pilot.app.inject({
    method: 'POST',
    url: '/v1/station/buildings',
    headers: { cookie: pilot.cookie },
    payload: { building_type: buildingType, slot_index: slotIndex },
  })
  expect(response.statusCode).toBe(200)
  const building = response
    .json<StationSnapshotResponse>()
    .buildings.find((existing) => existing.building_type === buildingType)
  if (!building) {
    throw new Error(`the build of ${buildingType} gave no building`)
  }
  return building.id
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

async function buildingRows(stationId: string) {
  const result = await pool.query<{
    building_type: string
    status: string
    level: number
    upgrade_started_at: Date | null
    finish_at: Date | null
  }>(
    `select building_type, status::text as status, level, upgrade_started_at, finish_at
     from station_buildings where station_id = $1 order by slot_index`,
    [stationId],
  )
  return result.rows
}

describe('PATCH /v1/station/buildings/:buildingId with { "action": "cancel" }', () => {
  it.runIf(runDbTests)(
    'removes a building under construction, refunds its cost, frees its slot and deletes the wake row',
    async () => {
      await clearTestDatabase()
      const pilot = await startPilot()
      pilot.clock.advance(60_000)
      const lifeSupportId = await build(pilot, 'life_support', 4)
      expect(inventoryOf(await snapshot(pilot))).toEqual(minus(HELD, LIFE_SUPPORT_LEVEL_1.cost))
      expect(await wakeDueAt(pilot.stationId)).toEqual([
        new Date(T0 + 60_000 + LIFE_SUPPORT_LEVEL_1.durationMs),
      ])
      pilot.clock.advance(LIFE_SUPPORT_LEVEL_1.durationMs - 1)

      const response = await patchBuilding(pilot, lifeSupportId, 'cancel')

      expect(response.statusCode).toBe(200)
      const station = response.json<StationSnapshotResponse>()
      expect(station.buildings).toEqual([])
      expect(inventoryOf(station)).toEqual(HELD)
      expect(await buildingRows(pilot.stationId)).toEqual([])
      expect(await wakeDueAt(pilot.stationId)).toEqual([])

      // The slot and the type are free again, and so is the construction queue.
      await build(pilot, 'life_support', 4)
    },
  )

  it.runIf(runDbTests)(
    'ends a running upgrade at its level, refunds its cost and moves its wake row back to the dry instant',
    async () => {
      await clearTestDatabase()
      const pilot = await startPilot()
      await buildReactor(pilot.app, pilot.cookie)
      const storageId = await placeBuilding(pilot.app, pilot.cookie, 'storage', 2)
      const idle = await snapshot(pilot)
      const before = inventoryOf(idle)
      // The reactor burns water, so the station changes next when it runs dry. The burn is quiet
      // (roadmap item P3-08), but running dry writes the warning of the dry water (P4-07), so the
      // wake row waits for it.
      const dryAt = idle.next_change_at
      if (dryAt === null) {
        throw new Error('expected the dry instant of the reactor as the next change')
      }
      expect(await wakeDueAt(pilot.stationId)).toEqual([new Date(dryAt)])
      const finishAt = new Date(T0 + STORAGE_LEVEL_2.durationMs)
      expect(Date.parse(dryAt)).toBeGreaterThan(finishAt.getTime())

      const upgrading = await patchBuilding(pilot, storageId, 'upgrade')
      expect(upgrading.statusCode).toBe(200)
      expect(upgrading.json<StationSnapshotResponse>().next_change_at).toBe(finishAt.toISOString())
      expect(await wakeDueAt(pilot.stationId)).toEqual([finishAt])

      const response = await patchBuilding(pilot, storageId, 'cancel')

      expect(response.statusCode).toBe(200)
      const station = response.json<StationSnapshotResponse>()
      expect(station.buildings.find((building) => building.id === storageId)).toMatchObject({
        level: 1,
        status: 'idle',
        upgrade_started_at: null,
        upgrade_finish_at: null,
        next_level: { level: 2 },
      })
      expect(inventoryOf(station)).toEqual(before)
      expect((await buildingRows(pilot.stationId))[0]).toEqual({
        building_type: 'storage',
        status: 'idle',
        level: 1,
        upgrade_started_at: null,
        finish_at: null,
      })
      expect(station.next_change_at).toBe(dryAt)
      expect(await wakeDueAt(pilot.stationId)).toEqual([new Date(dryAt)])
    },
  )

  it.runIf(runDbTests)(
    'answers 409 construction_not_running after the job completed, and refunds nothing',
    async () => {
      await clearTestDatabase()
      const pilot = await startPilot()
      const storageId = await placeBuilding(pilot.app, pilot.cookie, 'storage', 2)
      expect((await patchBuilding(pilot, storageId, 'upgrade')).statusCode).toBe(200)
      const afterDebit = inventoryOf(await snapshot(pilot))
      // No event handler runs: the cancel's own settle completes the upgrade at its finish.
      pilot.clock.advance(STORAGE_LEVEL_2.durationMs)

      const response = await patchBuilding(pilot, storageId, 'cancel')

      expect(response.statusCode).toBe(409)
      expect(response.json()).toEqual({ error: 'construction_not_running' })
      const station = await snapshot(pilot)
      expect(station.buildings[0]).toMatchObject({ level: 2, status: 'idle' })
      expect(inventoryOf(station)).toEqual(afterDebit)
    },
  )

  it.runIf(runDbTests)('answers 409 construction_not_running for an idle building', async () => {
    await clearTestDatabase()
    const pilot = await startPilot()
    const storageId = await placeBuilding(pilot.app, pilot.cookie, 'storage', 2)

    const response = await patchBuilding(pilot, storageId, 'cancel')

    expect(response.statusCode).toBe(409)
    expect(response.json()).toEqual({ error: 'construction_not_running' })
  })

  it.runIf(runDbTests)(
    'cancels the construction of a type the catalog no longer enables',
    async () => {
      await clearTestDatabase()
      const clock = createTestClock()
      const enabled = await startPilot(undefined, clock)
      const lifeSupportId = await build(enabled, 'life_support', 4)
      const disabled = buildTestServer({
        checkReadiness: async () => {},
        clock,
        catalog: testCatalogWithBuilding('life_support', { enabled: false }),
      })

      const response = await patchBuilding(
        { app: disabled, cookie: enabled.cookie },
        lifeSupportId,
        'cancel',
      )

      expect(response.statusCode).toBe(200)
      expect(inventoryOf(response.json<StationSnapshotResponse>())).toEqual(HELD)
    },
  )

  it.runIf(runDbTests)(
    'refunds once when a cancel is replayed with its idempotency key',
    async () => {
      await clearTestDatabase()
      const pilot = await startPilot()
      const lifeSupportId = await build(pilot, 'life_support', 4)

      const first = await patchBuilding(pilot, lifeSupportId, 'cancel', 'cancel-key')
      const replay = await patchBuilding(pilot, lifeSupportId, 'cancel', 'cancel-key')
      const reused = await patchBuilding(pilot, lifeSupportId, 'upgrade', 'cancel-key')

      expect(first.statusCode).toBe(200)
      expect(replay.statusCode).toBe(200)
      expect(replay.json()).toEqual(first.json())
      expect(reused.statusCode).toBe(422)
      expect(reused.json()).toEqual({ error: 'idempotency_key_reused' })
      expect(inventoryOf(await snapshot(pilot))).toEqual(HELD)
    },
  )

  it.runIf(runDbTests)('lets only one of two concurrent cancels refund the cost', async () => {
    await clearTestDatabase()
    const pilot = await startPilot()
    const lifeSupportId = await build(pilot, 'life_support', 4)

    // Both cancels wait for a transaction that holds the station lock, then run one after the
    // other: the second finds no building left.
    const holder = await holdStationLock(pilot.stationId)
    let requests: Array<Promise<LightMyRequestResponse>>
    try {
      requests = [
        patchBuilding(pilot, lifeSupportId, 'cancel'),
        patchBuilding(pilot, lifeSupportId, 'cancel'),
      ]
      await waitUntilBlockedBy(holder.pid, 2)
    } finally {
      await holder.commit()
    }
    const responses = await Promise.all(requests)

    expect(responses.map((response) => response.statusCode).sort()).toEqual([200, 404])
    expect(responses.find((response) => response.statusCode === 404)?.json()).toEqual({
      error: 'building_not_found',
    })
    expect(inventoryOf(await snapshot(pilot))).toEqual(HELD)
  })

  it.runIf(runDbTests)('answers 404 for an id that is not a UUID', async () => {
    await clearTestDatabase()
    const pilot = await startPilot()

    const response = await patchBuilding(pilot, 'not-a-uuid', 'cancel')

    expect(response.statusCode).toBe(404)
    expect(response.json()).toEqual({ error: 'building_not_found' })
  })

  it.runIf(runDbTests)('answers 404 for a building of another player', async () => {
    await clearTestDatabase()
    const pilot = await startPilot()
    const lifeSupportId = await build(pilot, 'life_support', 4)
    const other = await startPilot(pilot.app, pilot.clock)

    const response = await patchBuilding(other, lifeSupportId, 'cancel')

    expect(response.statusCode).toBe(404)
    expect(response.json()).toEqual({ error: 'building_not_found' })
    expect((await snapshot(pilot)).buildings).toHaveLength(1)
  })
})
