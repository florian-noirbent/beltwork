import type {
  HubsResponse,
  JournalEventsResponse,
  StationSnapshotResponse,
} from '@beltwork/contracts'
import { eq } from 'drizzle-orm'
import type { FastifyInstance } from 'fastify'
import { describe, expect, it } from 'vitest'
import { db } from '../db/client.js'
import { players, stations } from '../db/schema.js'
import { clearTestDatabaseWithIssuingHubs } from '../test/contractFixtures.js'
import { getSessionCookiePair } from '../test/sessionCookie.js'
import { insertMiningAsteroid, recordScan } from '../test/miningFixtures.js'
import {
  buildLaunchSupport,
  placeBuilding,
  readTestStationId,
  setStationInventory,
} from '../test/stationFixtures.js'
import { createTestClock, TEST_CLOCK_START } from '../test/testClock.js'
import { buildTestServer } from '../test/testServer.js'

const runDbTests = process.env.RUN_DB_TESTS === '1'
const HOUR_MS = 3_600_000
const HOME = { x: 2_000, y: 8_000 }

async function startServer(thrusterLevel: number | null = 1) {
  await clearTestDatabaseWithIssuingHubs()
  const clock = createTestClock(TEST_CLOCK_START)
  const app = buildTestServer({ checkReadiness: async () => {}, clock })
  const cookie = await join(app)
  await db.update(stations).set(HOME)
  if (thrusterLevel !== null) {
    await placeBuilding(app, cookie, 'station_thrusters', 10, thrusterLevel)
  }
  return { app, clock, cookie }
}

async function join(app: FastifyInstance): Promise<string> {
  const response = await app.inject({ method: 'POST', url: '/v1/session/start-now' })
  return getSessionCookiePair(response.headers['set-cookie'])
}

function setCourse(app: FastifyInstance, cookie: string, payload: unknown, key?: string) {
  return app.inject({
    method: 'PUT',
    url: '/v1/station/course',
    headers: { cookie, ...(key === undefined ? {} : { 'idempotency-key': key }) },
    payload: payload as object,
  })
}

async function readStation(app: FastifyInstance, cookie: string): Promise<StationSnapshotResponse> {
  const response = await app.inject({ method: 'GET', url: '/v1/station', headers: { cookie } })
  return response.json<StationSnapshotResponse>()
}

const waterOf = (station: StationSnapshotResponse) =>
  station.inventory.find(({ resource_key }) => resource_key === 'water')?.amount

describe.runIf(runDbTests)('PUT /v1/station/course', () => {
  it('drifts the station to its parking spot and writes the arrival', async () => {
    const { app, clock, cookie } = await startServer()
    await setStationInventory(await readTestStationId(app, cookie), { water: 500 })

    const response = await setCourse(app, cookie, { x: 2_080, y: 8_000 })
    expect(response.statusCode).toBe(200)
    const set = response.json<StationSnapshotResponse>()
    expect(set).toMatchObject({
      ...HOME,
      course: {
        to_x: 2_080,
        to_y: 8_000,
        speed_units_per_hour: 4,
        started_at: TEST_CLOCK_START.toISOString(),
      },
      drift: {
        speed_units_per_hour: 4,
        reach_units: 672,
        consumes: [{ resource_key: 'water', rate_millionths_per_ms: 1 }],
        min_border_distance: 1_000,
        min_hub_distance: 500,
        min_station_distance: 120,
      },
    })

    clock.advance(20 * HOUR_MS)
    const arrived = await readStation(app, cookie)
    expect(arrived).toMatchObject({ x: 2_080, y: 8_000, course: null })
    // 1 millionth per millisecond is 3.6 an hour. The reactor of a new station burns 7.2 more.
    expect(waterOf(set)).toBe(500)
    const burned = 500 - (waterOf(arrived) ?? 0)
    clock.advance(20 * HOUR_MS)
    const parked = await readStation(app, cookie)
    expect(burned - ((waterOf(arrived) ?? 0) - (waterOf(parked) ?? 0))).toBe(72)

    const journal = await app.inject({
      method: 'GET',
      url: '/v1/journal/events?event_type=station.drift.arrived.v1',
      headers: { cookie },
    })
    expect(journal.json<JournalEventsResponse>().events).toHaveLength(1)
  })

  it('waits where the water runs out and goes on when water comes in', async () => {
    const { app, clock, cookie } = await startServer()
    await setStationInventory(await readTestStationId(app, cookie), { water: 0 })
    const set = (
      await setCourse(app, cookie, { x: 2_080, y: 8_000 })
    ).json<StationSnapshotResponse>()
    expect(set).toMatchObject({ ...HOME, course: { to_x: 2_080, started_at: null } })

    clock.advance(10 * HOUR_MS)
    expect(await readStation(app, cookie)).toMatchObject({ ...HOME, course: { started_at: null } })

    await setStationInventory(set.id, { water: 500 })
    clock.advance(1)
    expect((await setCourse(app, cookie, { x: 2_080, y: 8_000 })).json()).toMatchObject({
      course: { started_at: clock.now().toISOString() },
    })
  })

  it('starts a rig and measures a trip from where the station has drifted to', async () => {
    const { app, clock, cookie } = await startServer()
    await buildLaunchSupport(app, cookie)
    await placeBuilding(app, cookie, 'mining_docks', 4, 1)
    const stationId = await readTestStationId(app, cookie)
    await setStationInventory(stationId, { water: 800 })
    await setCourse(app, cookie, { x: 2_200, y: 8_000 })
    clock.advance(25 * HOUR_MS)
    expect(await readStation(app, cookie)).toMatchObject({ course: { to_x: 2_200 } })

    const asteroidId = await insertMiningAsteroid(2_400, 8_000)
    await recordScan(stationId, asteroidId)
    const launch = await app.inject({
      method: 'POST',
      url: '/v1/mining/operations',
      headers: { cookie },
      payload: { asteroid_id: asteroidId },
    })
    expect(launch.statusCode).toBe(200)
    // 100 units of the way are done, and 300 are left at 300 units a minute.
    expect(launch.json<StationSnapshotResponse>().active_mining_operations[0]?.travel_ms).toBe(
      60_000,
    )

    const response = await app.inject({ method: 'GET', url: '/v1/hubs', headers: { cookie } })
    const [hub] = response.json<HubsResponse>().hubs
    expect(hub?.distance_units).toBeCloseTo(
      Math.hypot((hub?.x ?? 0) - 2_100, (hub?.y ?? 0) - 8_000),
      6,
    )
  })

  it('keeps the parking spots of two stations apart, also for two courses at once', async () => {
    const { app, cookie } = await startServer()
    const other = await join(app)
    const otherStation = await readStation(app, other)
    await db.update(stations).set({ x: 2_400, y: 8_000 }).where(eq(stations.id, otherStation.id))
    await placeBuilding(app, other, 'station_thrusters', 10, 1)

    const target = { x: 2_200, y: 8_000 }
    await Promise.all([setCourse(app, cookie, target), setCourse(app, other, target)])
    const ends = await Promise.all([readStation(app, cookie), readStation(app, other)])
    const [a, b] = ends.map(({ course }) => course?.to_x ?? 0)
    expect(Math.abs((a ?? 0) - (b ?? 0))).toBe(120)
    expect([a, b]).toContain(2_200)
  })

  it('ignores the place of a hidden station', async () => {
    const { app, cookie } = await startServer()
    const other = await readStation(app, await join(app))
    await db.update(stations).set({ x: 2_200, y: 8_000 }).where(eq(stations.id, other.id))
    const [row] = await db.select().from(stations).where(eq(stations.id, other.id))
    await db
      .update(players)
      .set({ lastSeenAt: new Date(TEST_CLOCK_START.getTime() - 31 * 24 * HOUR_MS) })
      .where(eq(players.id, row?.playerId ?? ''))

    const set = await setCourse(app, cookie, { x: 2_200, y: 8_000 })
    expect(set.json<StationSnapshotResponse>().course).toMatchObject({ to_x: 2_200, to_y: 8_000 })
  })

  it('sets a course once for one idempotency key', async () => {
    const { app, clock, cookie } = await startServer()
    await setStationInventory(await readTestStationId(app, cookie), { water: 500 })
    const key = '0b2f4c9e-6f0e-4a35-9c43-0a8f1d1f2b11'
    const first = await setCourse(app, cookie, { x: 2_080, y: 8_000 }, key)
    clock.advance(HOUR_MS)
    const again = await setCourse(app, cookie, { x: 2_080, y: 8_000 }, key)
    expect(again.json()).toEqual(first.json())
    expect(await readStation(app, cookie)).toMatchObject(HOME)
  })

  it('needs built thrusters', async () => {
    const { app, cookie } = await startServer(null)
    const response = await setCourse(app, cookie, { x: 2_080, y: 8_000 })
    expect(response.statusCode).toBe(409)
    expect(response.json()).toEqual({ error: 'thrusters_required' })
    expect((await readStation(app, cookie)).drift).toBeNull()
  })

  it('refuses a place that is no whole map position', async () => {
    const { app, cookie } = await startServer()
    for (const payload of [{}, { x: 1 }, { x: 1.5, y: 2 }, { x: 2 ** 40, y: 2 }]) {
      expect((await setCourse(app, cookie, payload)).statusCode).toBe(400)
    }
  })
})
