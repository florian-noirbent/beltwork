import type {
  AsteroidScanResponse,
  MapSnapshotResponse,
  StationSnapshotResponse,
} from '@beltwork/contracts'
import { scanRangeUnits } from '@beltwork/domain'
import { and, eq, ne } from 'drizzle-orm'
import type { FastifyInstance } from 'fastify'
import { describe, expect, it } from 'vitest'
import { db, pool } from '../db/client.js'
import { asteroid, players, scannedAsteroids } from '../db/schema.js'
import { getSessionCookiePair } from '../test/sessionCookie.js'
import {
  buildLaunchSupport,
  placeBuilding,
  setStationInventory,
  testConstruction,
  TEST_UPGRADE_FUNDS,
} from '../test/stationFixtures.js'
import { createTestClock, type TestClock } from '../test/testClock.js'
import { clearTestDatabaseWithIssuingHubs } from '../test/contractFixtures.js'
import { testGameConfig, testRigCargoUnits } from '../test/testGameConfig.js'
import { buildTestServerWithServices } from '../test/testServer.js'

const runDbTests = process.env.RUN_DB_TESTS === '1'

function scannerRange(level: number): number {
  const range = scanRangeUnits(
    [{ buildingType: 'scanner_survey', level }],
    testGameConfig.scannerRules,
  )
  if (range === null) {
    throw new Error('the test config has no scanner range')
  }
  return range
}

type Pilot = {
  app: FastifyInstance
  clock: TestClock
  cookie: string
  station: StationSnapshotResponse
}

async function startPilot(): Promise<Pilot> {
  await clearTestDatabaseWithIssuingHubs()
  const clock = createTestClock()
  const { app } = buildTestServerWithServices({ checkReadiness: async () => {}, clock })
  const started = await app.inject({ method: 'POST', url: '/v1/session/start-now' })
  const cookie = getSessionCookiePair(started.headers['set-cookie'])
  const station = await app.inject({ method: 'GET', url: '/v1/station', headers: { cookie } })
  return { app, clock, cookie, station: station.json<StationSnapshotResponse>() }
}

async function insertAsteroidEast(pilot: Pilot, distance: number): Promise<string> {
  const [row] = await db
    .insert(asteroid)
    .values({
      templateId: 'common_chondrite',
      x: pilot.station.x + distance,
      y: pilot.station.y,
      remainingUnits: 900,
      isDepleted: false,
    })
    .returning({ id: asteroid.id })
  if (!row) {
    throw new Error('no asteroid inserted')
  }
  return row.id
}

function scan(pilot: Pilot, asteroidId: string) {
  return pilot.app.inject({
    method: 'POST',
    url: `/v1/asteroids/${asteroidId}/scan`,
    headers: { cookie: pilot.cookie },
  })
}

async function readMap(pilot: Pilot): Promise<MapSnapshotResponse> {
  const response = await pilot.app.inject({
    method: 'GET',
    url: '/v1/map',
    headers: { cookie: pilot.cookie },
  })
  expect(response.statusCode).toBe(200)
  return response.json<MapSnapshotResponse>()
}

async function countScans(): Promise<number> {
  return (await db.select({ id: scannedAsteroids.id }).from(scannedAsteroids)).length
}

describe.runIf(runDbTests)('scanner rules (decision D18)', () => {
  it('refuses a scan with 409 scanner_required while the station has no built scanner', async () => {
    const pilot = await startPilot()
    const asteroidId = await insertAsteroidEast(pilot, 10)

    const response = await scan(pilot, asteroidId)

    expect(response.statusCode).toBe(409)
    expect(response.json()).toEqual({ error: 'scanner_required' })
    expect(await countScans()).toBe(0)
    const map = await readMap(pilot)
    expect(map.scan_area).toBeNull()
  })

  it('refuses a scan while the scanner is still under construction', async () => {
    const pilot = await startPilot()
    await placeBuilding(pilot.app, pilot.cookie, 'scanner_survey', 1)
    await pool.query(
      `update station_buildings
       set level = 0, status = 'constructing', upgrade_started_at = $2, finish_at = $3
       where station_id = $1`,
      [pilot.station.id, pilot.clock.now(), new Date(pilot.clock.now().getTime() + 86_400_000)],
    )
    const asteroidId = await insertAsteroidEast(pilot, 10)

    expect((await scan(pilot, asteroidId)).json()).toEqual({ error: 'scanner_required' })
  })

  it('scans up to the range of the scanner, edge included, and refuses beyond it with 409 out_of_range', async () => {
    const pilot = await startPilot()
    await placeBuilding(pilot.app, pilot.cookie, 'scanner_survey', 1)
    const range = scannerRange(1)
    const edgeId = await insertAsteroidEast(pilot, range)
    const beyondId = await insertAsteroidEast(pilot, range + 1)

    const edge = await scan(pilot, edgeId)
    expect(edge.statusCode, edge.body).toBe(200)
    expect(edge.json<AsteroidScanResponse>()).toMatchObject({
      asteroid_id: edgeId,
      remaining_units: 900,
    })

    const beyond = await scan(pilot, beyondId)
    expect(beyond.statusCode).toBe(409)
    expect(beyond.json()).toEqual({ error: 'out_of_range' })
    expect(await countScans()).toBe(1)

    // The map states the scan area, from which a client tells which asteroids are in range.
    const map = await readMap(pilot)
    expect(map.scan_area).toEqual({ x: pilot.station.x, y: pilot.station.y, range_units: range })
  })

  it('checks the range where the asteroid has drifted to, not where it appeared', async () => {
    const pilot = await startPilot()
    await placeBuilding(pilot.app, pilot.cookie, 'scanner_survey', 1)
    const range = scannerRange(1)
    // Towards the middle of the map, so that neither asteroid crosses its edge.
    const inwards = pilot.station.x < 5_000 ? 1 : -1
    const course = async (distance: number, speed: number) => {
      const id = await insertAsteroidEast(pilot, inwards * distance)
      await db
        .update(asteroid)
        .set({ driftX: inwards * speed, createdAt: pilot.clock.now() })
        .where(eq(asteroid.id, id))
      return id
    }
    const leavingId = await course(range - 50, 60)
    const comingId = await course(range + 50, -60)

    expect((await scan(pilot, comingId)).json()).toEqual({ error: 'out_of_range' })
    expect((await scan(pilot, leavingId)).statusCode).toBe(200)

    pilot.clock.advance(3_600_000)
    expect((await scan(pilot, comingId)).statusCode).toBe(200)
    expect((await scan(pilot, leavingId)).json()).toEqual({ error: 'out_of_range' })
    // Nothing writes the new positions.
    const [stored] = await db
      .select({ x: asteroid.x })
      .from(asteroid)
      .where(eq(asteroid.id, leavingId))
    expect(stored?.x).toBe(pilot.station.x + inwards * (range - 50))
  })

  it('refuses an unknown asteroid with 404 asteroid_not_found, before the scanner check', async () => {
    const pilot = await startPilot()

    const response = await scan(pilot, '7b0f1f8e-3c55-4a8e-9a43-1f1f1f1f1f1f')

    expect(response.statusCode).toBe(404)
    expect(response.json()).toEqual({ error: 'asteroid_not_found' })
  })

  it('scans at the new range once an upgrade has finished, settling the station first', async () => {
    const pilot = await startPilot()
    const scannerId = await placeBuilding(pilot.app, pilot.cookie, 'scanner_survey', 1)
    await setStationInventory(pilot.station.id, TEST_UPGRADE_FUNDS)
    const farId = await insertAsteroidEast(pilot, scannerRange(2))
    expect(scannerRange(2)).toBeGreaterThan(scannerRange(1))

    const upgrade = await pilot.app.inject({
      method: 'PATCH',
      url: `/v1/station/buildings/${scannerId}`,
      headers: { cookie: pilot.cookie },
      payload: { action: 'upgrade' },
    })
    expect(upgrade.statusCode, upgrade.body).toBe(200)
    // A scanner being upgraded scans at the level it has.
    expect((await scan(pilot, farId)).json()).toEqual({ error: 'out_of_range' })

    pilot.clock.advance(testConstruction('scanner_survey', 2).durationMs)
    // The map reads the levels of the last settle, so it lags until the station is settled.
    expect((await readMap(pilot)).scan_area?.range_units).toBe(scannerRange(1))
    // The scan settles the station first, so it sees the finished upgrade.
    const response = await scan(pilot, farId)
    expect(response.statusCode, response.body).toBe(200)
    expect((await readMap(pilot)).scan_area?.range_units).toBe(scannerRange(2))
  })

  it('refuses a launch with 409 scan_required until the player has scanned the asteroid', async () => {
    const pilot = await startPilot()
    await placeBuilding(pilot.app, pilot.cookie, 'scanner_survey', 4)
    await placeBuilding(pilot.app, pilot.cookie, 'mining_docks', 1)
    await buildLaunchSupport(pilot.app, pilot.cookie)
    const asteroidId = await insertAsteroidEast(pilot, 60)
    const launch = () =>
      pilot.app.inject({
        method: 'POST',
        url: '/v1/mining/operations',
        headers: { cookie: pilot.cookie },
        payload: { asteroid_id: asteroidId },
      })

    const [other] = await db
      .insert(players)
      .values({ displayName: 'Other Scout', authType: 'guest' })
      .returning({ id: players.id })
    await db
      .insert(scannedAsteroids)
      .values({ playerId: other.id, asteroidId, remainingUnits: 900 })

    const refused = await launch()
    expect(refused.statusCode).toBe(409)
    expect(refused.json()).toEqual({ error: 'scan_required' })

    expect((await scan(pilot, asteroidId)).statusCode).toBe(200)
    const launched = await launch()
    expect(launched.statusCode, launched.body).toBe(200)
    expect(launched.json<StationSnapshotResponse>().active_mining_operations).toEqual([
      expect.objectContaining({ asteroid_id: asteroidId }),
    ])
    const [stored] = await db
      .select({ remainingUnits: scannedAsteroids.remainingUnits })
      .from(scannedAsteroids)
      .where(
        and(eq(scannedAsteroids.asteroidId, asteroidId), ne(scannedAsteroids.playerId, other.id)),
      )
    // The launch refreshed the scan with the units it left on the asteroid (ADR-0010).
    expect(stored?.remainingUnits).toBe(900 - testRigCargoUnits())
  })
})
