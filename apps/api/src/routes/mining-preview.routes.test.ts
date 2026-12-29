import type { MapSnapshotResponse, StationSnapshotResponse } from '@beltwork/contracts'
import {
  driftAt,
  miningOperationHomeAt,
  miningRateAtAsteroid,
  previewMiningTrip,
} from '@beltwork/domain'
import { eq } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { db } from '../db/client.js'
import { asteroid, scannedAsteroids, stations } from '../db/schema.js'
import { getSessionCookiePair } from '../test/sessionCookie.js'
import { buildLaunchSupport, placeBuilding, readTestStationId } from '../test/stationFixtures.js'
import { createTestClock } from '../test/testClock.js'
import { mapRules } from '../map/config.js'
import { testGameCatalog } from '../test/testGameConfig.js'
import { clearTestDatabaseWithIssuingHubs } from '../test/contractFixtures.js'
import { buildTestServerWithServices } from '../test/testServer.js'

const runDbTests = process.env.RUN_DB_TESTS === '1'

/**
 * The web client previews a launch with `previewMiningTrip` from what the station and map routes
 * show. The launch must reserve the previewed haul and bring the rig home at the previewed instant.
 */
describe.runIf(runDbTests)('mining trip preview', () => {
  it('equals the launch the server makes from the same inputs', async () => {
    await clearTestDatabaseWithIssuingHubs()
    const clock = createTestClock()
    const { app } = buildTestServerWithServices({ checkReadiness: async () => {}, clock })
    const startNowResponse = await app.inject({ method: 'POST', url: '/v1/session/start-now' })
    const cookie = getSessionCookiePair(startNowResponse.headers['set-cookie'])
    const stationId = await readTestStationId(app, cookie)
    // At docks level 5 the shown rate is a rounded figure, so the client's product differs from the
    // exact one unless both go through `miningRateAtAsteroid`.
    await placeBuilding(app, cookie, 'mining_docks', 1, 5)
    await buildLaunchSupport(app, cookie)

    // A metal-rich fragment with fewer units than the rig carries, 1 300 map units away.
    // The station is far from the edge of the map, across which the asteroid would come back.
    const [station] = await db
      .update(stations)
      .set({ x: 2_000, y: 2_000 })
      .where(eq(stations.id, stationId))
      .returning({ x: stations.x, y: stations.y, playerId: stations.playerId })
    const [target] = await db
      .insert(asteroid)
      .values({
        templateId: 'metal_rich',
        x: station.x + 500 - 60,
        y: station.y + 1_200,
        // It was 60 units west of there two hours ago.
        driftX: 30,
        createdAt: new Date(clock.now().getTime() - 2 * 3_600_000),
        remainingUnits: 250,
        isDepleted: false,
      })
      .returning({ id: asteroid.id })
    await db
      .insert(scannedAsteroids)
      .values({ playerId: station.playerId, asteroidId: target.id, remainingUnits: 250 })

    const stationResponse = await app.inject({
      method: 'GET',
      url: '/v1/station',
      headers: { cookie },
    })
    const snapshot = stationResponse.json<StationSnapshotResponse>()
    const mapResponse = await app.inject({ method: 'GET', url: '/v1/map', headers: { cookie } })
    const mapEntry = mapResponse
      .json<MapSnapshotResponse>()
      .asteroids.find((entry) => entry.id === target.id)
    if (!mapEntry?.is_scanned || !snapshot.mining_rig) {
      throw new Error('the asteroid is scanned and the station has docks')
    }

    // The inputs as the asteroid panel reads them (`launchMiningRateUnitsPerMin` of the web).
    const previewedRate = miningRateAtAsteroid(
      snapshot.docks_mining_rate_units_per_min!,
      mapEntry.yield_multiplier!,
    )
    expect(previewedRate).toBe(97.399132)
    const preview = previewMiningTrip({
      rig: {
        cargoUnits: snapshot.mining_rig.cargo_units,
        moveSpeedUnitsPerMin: snapshot.mining_rig.move_speed_units_per_min,
      },
      miningRateUnitsPerMin: previewedRate,
      stationPosition: { x: snapshot.x, y: snapshot.y },
      asteroidPosition: driftAt(
        mapEntry,
        mapEntry.drift,
        clock.now().getTime() - Date.parse(mapEntry.positioned_at),
        mapRules(testGameCatalog).worldBounds,
      ),
      asteroidRemainingUnits: mapEntry.scanned_remaining_units,
      composition: mapEntry.composition!,
    })
    expect(preview).toMatchObject({ haulUnits: 250, travelMs: 260_000 })

    const launchedAt = clock.now().getTime()
    const launchResponse = await app.inject({
      method: 'POST',
      url: '/v1/mining/operations',
      headers: { cookie },
      payload: { asteroid_id: target.id },
    })
    expect(launchResponse.statusCode).toBe(200)
    const [launched] = launchResponse.json<StationSnapshotResponse>().active_mining_operations
    expect(launched.quantity_target).toBe(preview!.haulUnits)
    expect(launched.travel_ms).toBe(preview!.travelMs)
    expect(launched.mining_rate_units_per_min).toBe(previewedRate)
    const homeAt = (operation: typeof launched) =>
      miningOperationHomeAt({
        phase: operation.status,
        phaseFinishAt: operation.phase_finish_at ? Date.parse(operation.phase_finish_at) : null,
        quantityTarget: operation.quantity_target,
        miningRateUnitsPerMin: operation.mining_rate_units_per_min,
        travelMs: operation.travel_ms,
      })
    expect(homeAt(launched)).toBe(launchedAt + preview!.roundTripMs)

    // In each later phase the snapshot still dates the return at the same instant.
    clock.advance(preview!.travelMs)
    const mining = (
      await app.inject({ method: 'GET', url: '/v1/station', headers: { cookie } })
    ).json<StationSnapshotResponse>().active_mining_operations[0]
    expect(mining.status).toBe('mining')
    expect(homeAt(mining)).toBe(launchedAt + preview!.roundTripMs)

    clock.advance(preview!.miningMs)
    const returning = (
      await app.inject({ method: 'GET', url: '/v1/station', headers: { cookie } })
    ).json<StationSnapshotResponse>().active_mining_operations[0]
    expect(returning.status).toBe('returning')
    expect(returning.quantity).toBe(preview!.haulUnits)
    expect(homeAt(returning)).toBe(launchedAt + preview!.roundTripMs)

    clock.advance(preview!.travelMs)
    const home = (
      await app.inject({ method: 'GET', url: '/v1/station', headers: { cookie } })
    ).json<StationSnapshotResponse>()
    expect(home.active_mining_operations).toEqual([])
  })
})
