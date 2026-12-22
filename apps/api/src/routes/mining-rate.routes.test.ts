import type { MapSnapshotResponse, StationSnapshotResponse } from '@beltwork/contracts'
import { miningRateAtAsteroid } from '@beltwork/domain'
import { eq } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { db, pool } from '../db/client.js'
import { asteroid, scannedAsteroids, stations } from '../db/schema.js'
import { getSessionCookiePair } from '../test/sessionCookie.js'
import { testRigCargoUnits } from '../test/testGameConfig.js'
import { buildLaunchSupport, placeBuilding, readTestStationId } from '../test/stationFixtures.js'
import { createTestClock } from '../test/testClock.js'
import { clearTestDatabaseWithIssuingHubs } from '../test/contractFixtures.js'
import { buildTestServerWithServices } from '../test/testServer.js'

const runDbTests = process.env.RUN_DB_TESTS === '1'

/**
 * The mining rate of roadmap item `P5-02` through the routes: the station snapshot shows the
 * docks' rate, the map shows the asteroid's yield multiplier, and a launch stores their product on
 * the operation, which then times the mining phase whatever happens to the docks.
 */
describe.runIf(runDbTests)('mining rate', () => {
  it('stores the docks rate times the yield multiplier shown on the map, and keeps it through an upgrade', async () => {
    await clearTestDatabaseWithIssuingHubs()
    const clock = createTestClock()
    const { app } = buildTestServerWithServices({ checkReadiness: async () => {}, clock })
    const startNowResponse = await app.inject({ method: 'POST', url: '/v1/session/start-now' })
    const cookie = getSessionCookiePair(startNowResponse.headers['set-cookie'])
    const stationId = await readTestStationId(app, cookie)
    const docksId = await placeBuilding(app, cookie, 'mining_docks', 1, 2)
    await buildLaunchSupport(app, cookie)

    // A metal-rich fragment (yield multiplier 1.15) 50 map units away: 10 seconds of flight.
    const [station] = await db
      .select({ x: stations.x, y: stations.y, playerId: stations.playerId })
      .from(stations)
      .where(eq(stations.id, stationId))
    const [target] = await db
      .insert(asteroid)
      .values({
        templateId: 'metal_rich',
        x: station.x + 30,
        y: station.y + 40,
        remainingUnits: 5_000,
        seed: 'mining-rate-1',
        isDepleted: false,
      })
      .returning({ id: asteroid.id })
    await db
      .insert(scannedAsteroids)
      .values({ playerId: station.playerId, asteroidId: target.id, remainingUnits: 5_000 })

    const stationResponse = await app.inject({
      method: 'GET',
      url: '/v1/station',
      headers: { cookie },
    })
    // 60 units per minute times 1.09 at docks level 2.
    const docksRate =
      stationResponse.json<StationSnapshotResponse>().docks_mining_rate_units_per_min
    expect(docksRate).toBe(65.4)
    const mapResponse = await app.inject({ method: 'GET', url: '/v1/map', headers: { cookie } })
    const mapEntry = mapResponse
      .json<MapSnapshotResponse>()
      .asteroids.find((entry) => entry.id === target.id)
    const yieldMultiplier = mapEntry?.is_scanned ? mapEntry.yield_multiplier : undefined
    expect(yieldMultiplier).toBe(1.15)

    const launchResponse = await app.inject({
      method: 'POST',
      url: '/v1/mining/operations',
      headers: { cookie },
      payload: { asteroid_id: target.id },
    })
    expect(launchResponse.statusCode).toBe(200)
    const [launched] = launchResponse.json<StationSnapshotResponse>().active_mining_operations
    // What the asteroid panel shows (docks rate times yield, to the millionth) is what is stored.
    expect(launched?.mining_rate_units_per_min).toBe(
      miningRateAtAsteroid(docksRate!, yieldMultiplier!),
    )
    expect(launched?.mining_rate_units_per_min).toBe(75.21)
    expect(launched?.quantity_target).toBe(testRigCargoUnits(2))

    // An upgrade of the docks while the rig flies out changes the docks' rate and
    // cargo, not the trip's.
    await pool.query('update station_buildings set level = 5 where id = $1', [docksId])
    clock.advance(10_000)
    const arrivedResponse = await app.inject({
      method: 'GET',
      url: '/v1/station',
      headers: { cookie },
    })
    const arrived = arrivedResponse.json<StationSnapshotResponse>()
    expect(arrived.docks_mining_rate_units_per_min).toBe(84.694897)
    expect(arrived.mining_rig?.cargo_units).toBe(testRigCargoUnits(5))
    const [mining] = arrived.active_mining_operations
    expect(mining?.status).toBe('mining')
    expect(mining?.mining_rate_units_per_min).toBe(75.21)
    expect(mining?.cargo_capacity).toBe(testRigCargoUnits(2))
    expect(mining?.quantity_target).toBe(testRigCargoUnits(2))
    // 250 units at 75.21 units per minute: ceil(250 / 75.21 * 60 000) = 199 442 ms.
    expect(Date.parse(mining.phase_finish_at!) - Date.parse(mining.phase_started_at)).toBe(199_442)
  })
})
