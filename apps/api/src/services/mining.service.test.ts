import type { AuthenticatedSessionResponse, StationSnapshotResponse } from '@beltwork/contracts'
import { and, eq } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { db } from '../db/client.js'
import { asteroid, miningOperations, scannedAsteroids } from '../db/schema.js'
import { createTestClock } from '../test/testClock.js'
import { clearTestDatabase } from '../test/testDatabase.js'
import { testGameConfig } from '../test/testGameConfig.js'
import { getSessionCookiePair } from '../test/sessionCookie.js'
import { buildTestServerWithServices } from '../test/testServer.js'
import { processDueDomainEventsOnce } from './domain-events.service.js'
import { buildLaunchSupport } from '../test/stationFixtures.js'

/**
 * The times the mining commands write (roadmap items `P5-01` and `P5-08`): a launch dates its
 * operation and its reservation on the asteroid at the launch instant, and a recall never moves
 * the times of the shared asteroid row or of the player's scan back. `routes/mining.routes.test.ts`
 * covers the outcomes of the commands.
 */
describe('mining command times', () => {
  it.runIf(process.env.RUN_DB_TESTS === '1')(
    'dates a launch at the launch instant and keeps later asteroid and scan times on a recall',
    async () => {
      await clearTestDatabase()

      const clock = createTestClock()
      const { app, services } = buildTestServerWithServices({
        checkReadiness: async () => {},
        clock,
      })
      const startNowResponse = await app.inject({ method: 'POST', url: '/v1/session/start-now' })
      const cookiePair = getSessionCookiePair(startNowResponse.headers['set-cookie'])
      const headers = { cookie: cookiePair }
      const playerId = (
        await app.inject({ method: 'GET', url: '/v1/session/bootstrap', headers })
      ).json<AuthenticatedSessionResponse>().profile.id
      const station = (
        await app.inject({ method: 'GET', url: '/v1/station', headers })
      ).json<StationSnapshotResponse>()
      const buildResponse = await app.inject({
        method: 'POST',
        url: '/v1/station/buildings',
        headers,
        payload: { building_type: 'mining_docks', slot_index: 1 },
      })
      await buildLaunchSupport(app, cookiePair)
      expect(buildResponse.statusCode).toBe(200)

      const [targetAsteroid] = await db
        .insert(asteroid)
        .values({
          templateId: 'common_chondrite',
          x: station.x,
          y: station.y,
          remainingUnits: 700,
          seed: 'mining-times-seed',
          isDepleted: false,
        })
        .returning({ id: asteroid.id })

      clock.advance(1_000)
      const launchedAt = clock.now()
      const launchResponse = await app.inject({
        method: 'POST',
        url: '/v1/mining/operations',
        headers,
        payload: { asteroid_id: targetAsteroid.id },
      })
      expect(launchResponse.statusCode).toBe(200)
      const operationId =
        launchResponse.json<StationSnapshotResponse>().active_mining_operations[0].id

      const [launched] = await db
        .select({
          startedAt: miningOperations.startedAt,
          createdAt: miningOperations.createdAt,
          updatedAt: miningOperations.updatedAt,
        })
        .from(miningOperations)
        .where(eq(miningOperations.id, operationId))
      expect(launched).toEqual({
        startedAt: launchedAt,
        createdAt: launchedAt,
        updatedAt: launchedAt,
      })
      // The launch reserved the rig's haul on the asteroid (ADR-0010).
      const [asteroidAtLaunch] = await db
        .select({ remainingUnits: asteroid.remainingUnits })
        .from(asteroid)
        .where(eq(asteroid.id, targetAsteroid.id))
      expect(asteroidAtLaunch?.remainingUnits).toBe(700 - testGameConfig.miningDockRig.cargoUnits)

      // The asteroid lies on the station: the rig arrives at once and mines for a minute.
      clock.advance(60_000)
      await processDueDomainEventsOnce(services)

      // Another transaction saw the asteroid and the player's scan at a later instant than the
      // recall's: the recall must not move these times back.
      const laterAt = new Date(clock.now().getTime() + 3_600_000)
      await db
        .update(asteroid)
        .set({ updatedAt: laterAt })
        .where(eq(asteroid.id, targetAsteroid.id))
      await db
        .update(scannedAsteroids)
        .set({ scannedAt: laterAt, updatedAt: laterAt })
        .where(
          and(
            eq(scannedAsteroids.playerId, playerId),
            eq(scannedAsteroids.asteroidId, targetAsteroid.id),
          ),
        )

      // Long enough for the rig to have mined one whole unit.
      clock.advance(Math.ceil(60_000 / testGameConfig.miningDockRig.miningSpeedUnitsPerMin) + 5)
      const recallResponse = await app.inject({
        method: 'PATCH',
        url: `/v1/mining/operations/${operationId}`,
        headers,
        payload: { action: 'recall' },
      })
      expect(recallResponse.statusCode).toBe(200)

      const [operationAfter] = await db
        .select({ quantity: miningOperations.quantity, updatedAt: miningOperations.updatedAt })
        .from(miningOperations)
        .where(eq(miningOperations.id, operationId))
      expect(operationAfter?.quantity).toBeGreaterThan(0)
      expect(operationAfter?.updatedAt).toEqual(clock.now())

      const [asteroidAfter] = await db
        .select({ remainingUnits: asteroid.remainingUnits, updatedAt: asteroid.updatedAt })
        .from(asteroid)
        .where(eq(asteroid.id, targetAsteroid.id))
      // The recall gave the units the rig had not mined back to the asteroid.
      expect(asteroidAfter).toEqual({
        remainingUnits: 700 - (operationAfter?.quantity ?? 0),
        updatedAt: laterAt,
      })

      const [scanAfter] = await db
        .select({
          remainingUnits: scannedAsteroids.remainingUnits,
          scannedAt: scannedAsteroids.scannedAt,
          updatedAt: scannedAsteroids.updatedAt,
        })
        .from(scannedAsteroids)
        .where(
          and(
            eq(scannedAsteroids.playerId, playerId),
            eq(scannedAsteroids.asteroidId, targetAsteroid.id),
          ),
        )
      expect(scanAfter).toEqual({
        remainingUnits: asteroidAfter?.remainingUnits,
        scannedAt: laterAt,
        updatedAt: laterAt,
      })

      await app.close()
    },
  )
})
