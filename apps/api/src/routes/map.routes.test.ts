import { and, eq } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { db } from '../db/client.js'
import { asteroid, players, scannedAsteroids, stations } from '../db/schema.js'
import { buildTestServer } from '../test/testServer.js'
import type {
  AuthenticatedSessionResponse,
  MapSnapshotResponse,
  StationSnapshotResponse,
} from '@beltwork/contracts'
import { clearTestDatabase } from '../test/testDatabase.js'
import { getSessionCookiePair } from '../test/sessionCookie.js'
import { placeBuilding } from '../test/stationFixtures.js'
import { testGameCatalog } from '../test/testGameConfig.js'

describe('map routes', () => {
  it('requires authentication for map snapshot', async () => {
    const app = buildTestServer({
      checkReadiness: async () => {},
    })

    const response = await app.inject({
      method: 'GET',
      url: '/v1/map',
    })

    expect(response.statusCode).toBe(401)
    expect(response.json()).toEqual({ error: 'unauthorized' })
  })

  it.runIf(process.env.RUN_DB_TESTS === '1')(
    'returns all stations and non-depleted asteroids with scan-safe visibility',
    async () => {
      await clearTestDatabase()

      const app = buildTestServer({
        checkReadiness: async () => {},
      })

      const startNowResponse = await app.inject({
        method: 'POST',
        url: '/v1/session/start-now',
      })
      const cookiePair = getSessionCookiePair(startNowResponse.headers['set-cookie'])

      const bootstrapResponse = await app.inject({
        method: 'GET',
        url: '/v1/session/bootstrap',
        headers: { cookie: cookiePair },
      })
      const currentPlayerId = bootstrapResponse.json<AuthenticatedSessionResponse>().profile.id

      const [otherPlayer] = await db
        .insert(players)
        .values({
          displayName: 'Other Player',
          authType: 'guest',
        })
        .returning({ id: players.id })

      await db.insert(stations).values({
        playerId: otherPlayer.id,
        x: 900,
        y: 901,
      })

      const [scannedAsteroid] = await db
        .insert(asteroid)
        .values({
          templateId: 'metal_rich',
          x: 100,
          y: 200,
          remainingUnits: 1234,
          seed: 'seed-a',
          isDepleted: false,
        })
        .returning({ id: asteroid.id })

      const [unscannedAsteroid] = await db
        .insert(asteroid)
        .values({
          templateId: 'common_chondrite',
          x: 300,
          y: 400,
          remainingUnits: 2222,
          seed: 'seed-b',
          isDepleted: false,
        })
        .returning({ id: asteroid.id })

      await db.insert(asteroid).values({
        templateId: 'icy_rare',
        x: 500,
        y: 600,
        remainingUnits: 0,
        seed: 'seed-c',
        isDepleted: true,
      })

      await db.insert(scannedAsteroids).values({
        playerId: currentPlayerId,
        asteroidId: scannedAsteroid.id,
        remainingUnits: 999,
      })

      const mapResponse = await app.inject({
        method: 'GET',
        url: '/v1/map',
        headers: { cookie: cookiePair },
      })

      expect(mapResponse.statusCode).toBe(200)
      const payload = mapResponse.json<MapSnapshotResponse>()
      expect(payload.world_bounds).toEqual({
        min_x: 0,
        max_x: 10000,
        min_y: 0,
        max_y: 10000,
      })

      expect(payload.stations.length).toBe(2)
      for (const station of payload.stations) {
        expect(typeof station.name).toBe('string')
        expect(station.name.length).toBeGreaterThan(0)
      }

      expect(payload.asteroids).toHaveLength(2)
      const findAsteroid = (id: string) => {
        const row = payload.asteroids.find((candidate) => candidate.id === id)
        if (!row) {
          throw new Error(`asteroid ${id} missing from map snapshot`)
        }
        return row
      }
      const scanned = findAsteroid(scannedAsteroid.id)
      const unscanned = findAsteroid(unscannedAsteroid.id)

      expect(scanned).toMatchObject({
        id: scannedAsteroid.id,
        is_scanned: true,
        in_scan_range: false,
        name: 'Metal-Rich Fragment',
        yield_multiplier: 1.15,
        composition: {
          metals: 0.7,
          conductors: 0.15,
          carbon_materials: 0.1,
          water: 0.05,
        },
        template_id: 'metal_rich',
        scanned_remaining_units: 999,
      })
      if (!scanned.is_scanned) {
        throw new Error('expected the scanned asteroid to be reported as scanned')
      }
      expect(typeof scanned.scanned_at).toBe('string')

      // The reader's station has no scanner, so it has no scan area and nothing is in range.
      expect(payload.scan_area).toBeNull()
      expect(unscanned).toEqual({
        id: unscannedAsteroid.id,
        x: 300,
        y: 400,
        is_scanned: false,
        in_scan_range: false,
      })
      expect(Object.hasOwn(unscanned, 'template_id')).toBe(false)
      expect(Object.hasOwn(unscanned, 'name')).toBe(false)
      expect(Object.hasOwn(unscanned, 'yield_multiplier')).toBe(false)
      expect(Object.hasOwn(unscanned, 'composition')).toBe(false)
      expect(Object.hasOwn(unscanned, 'scanned_remaining_units')).toBe(false)
      expect(Object.hasOwn(unscanned, 'scanned_at')).toBe(false)

      const [liveScannedAsteroid] = await db
        .select({
          remainingUnits: asteroid.remainingUnits,
        })
        .from(asteroid)
        .where(eq(asteroid.id, scannedAsteroid.id))
        .limit(1)
      expect(liveScannedAsteroid?.remainingUnits).toBe(1234)
      expect(scanned.scanned_remaining_units).toBe(999)
    },
  )

  it.runIf(process.env.RUN_DB_TESTS === '1')(
    'contains every configured hub with its name, operator and position',
    async () => {
      await clearTestDatabase()

      const app = buildTestServer({
        checkReadiness: async () => {},
      })

      const startNowResponse = await app.inject({
        method: 'POST',
        url: '/v1/session/start-now',
      })
      const cookiePair = getSessionCookiePair(startNowResponse.headers['set-cookie'])

      const response = await app.inject({
        method: 'GET',
        url: '/v1/map',
        headers: { cookie: cookiePair },
      })

      expect(response.statusCode).toBe(200)
      const configuredHubs = testGameCatalog.config.hubs.hubs
      expect(configuredHubs.length).toBeGreaterThan(0)
      expect(response.json<MapSnapshotResponse>().hubs).toEqual(
        configuredHubs.map(({ id, name, operator, x, y }) => ({ id, name, operator, x, y })),
      )
    },
  )

  it.runIf(process.env.RUN_DB_TESTS === '1')(
    'returns only the hubs inside the bounding box, bounds included',
    async () => {
      await clearTestDatabase()

      const app = buildTestServer({
        checkReadiness: async () => {},
      })

      const startNowResponse = await app.inject({
        method: 'POST',
        url: '/v1/session/start-now',
      })
      const cookiePair = getSessionCookiePair(startNowResponse.headers['set-cookie'])
      const [firstHub] = testGameCatalog.config.hubs.hubs

      // A box of one point, on the first hub.
      const response = await app.inject({
        method: 'GET',
        url: `/v1/map?bbox=${firstHub.x},${firstHub.y},${firstHub.x},${firstHub.y}`,
        headers: { cookie: cookiePair },
      })

      expect(response.statusCode).toBe(200)
      expect(response.json<MapSnapshotResponse>().hubs.map((hub) => hub.id)).toEqual([firstHub.id])
    },
  )

  it.runIf(process.env.RUN_DB_TESTS === '1')(
    'returns only the stations and asteroids inside the bounding box',
    async () => {
      await clearTestDatabase()

      const app = buildTestServer({
        checkReadiness: async () => {},
      })

      const startNowResponse = await app.inject({
        method: 'POST',
        url: '/v1/session/start-now',
      })
      const cookiePair = getSessionCookiePair(startNowResponse.headers['set-cookie'])

      const [otherPlayer] = await db
        .insert(players)
        .values({ displayName: 'Edge Pilot', authType: 'guest' })
        .returning({ id: players.id })
      // The box lies outside the world bounds, where no station spawns, so the reader's own
      // station is never in it.
      await db.insert(stations).values({ playerId: otherPlayer.id, x: -1050, y: 75 })

      const asteroidValues = [
        { x: -1050, y: 75, seed: 'corner' },
        { x: -1000, y: 0, seed: 'inside' },
        { x: -949, y: 0, seed: 'outside-x' },
        { x: -1000, y: -1, seed: 'outside-y' },
      ]
      await db.insert(asteroid).values(
        asteroidValues.map((value) => ({
          ...value,
          templateId: 'metal_rich',
          remainingUnits: 100,
          isDepleted: false,
        })),
      )

      const response = await app.inject({
        method: 'GET',
        url: '/v1/map?bbox=-1050,0,-950,75',
        headers: { cookie: cookiePair },
      })

      expect(response.statusCode).toBe(200)
      const body = response.json<MapSnapshotResponse>()
      expect(body.stations.map((station) => station.name)).toEqual(['Edge Pilot'])
      expect(body.asteroids.map(({ x, y }) => ({ x, y }))).toEqual(
        expect.arrayContaining([
          { x: -1050, y: 75 },
          { x: -1000, y: 0 },
        ]),
      )
      expect(body.asteroids).toHaveLength(2)
      // Every hub lies inside the world bounds (a config rule), so none is in this box.
      expect(body.hubs).toEqual([])
      expect(body.world_bounds).toEqual({ min_x: 0, max_x: 10000, min_y: 0, max_y: 10000 })
    },
  )

  it.runIf(process.env.RUN_DB_TESTS === '1')('rejects an invalid bounding box', async () => {
    await clearTestDatabase()

    const app = buildTestServer({
      checkReadiness: async () => {},
    })

    const startNowResponse = await app.inject({
      method: 'POST',
      url: '/v1/session/start-now',
    })
    const cookiePair = getSessionCookiePair(startNowResponse.headers['set-cookie'])

    for (const query of [
      'bbox=10,0,0,10',
      'bbox=0,0,10',
      'bbox=0,0,1,1&bbox=0,0,2,2',
      // Outside the range of the `integer` position columns.
      'bbox=0,0,3000000000,10',
    ]) {
      const response = await app.inject({
        method: 'GET',
        url: `/v1/map?${query}`,
        headers: { cookie: cookiePair },
      })

      expect(response.statusCode).toBe(400)
      expect(response.json()).toMatchObject({ error: 'invalid_payload' })
    }
  })

  it('requires authentication for asteroid scan', async () => {
    const app = buildTestServer({
      checkReadiness: async () => {},
    })

    const response = await app.inject({
      method: 'POST',
      url: '/v1/asteroids/00000000-0000-0000-0000-000000000000/scan',
    })

    expect(response.statusCode).toBe(401)
    expect(response.json()).toEqual({ error: 'unauthorized' })
  })

  it.runIf(process.env.RUN_DB_TESTS === '1')(
    'scans asteroid immediately and updates existing player scan snapshot',
    async () => {
      await clearTestDatabase()

      const app = buildTestServer({
        checkReadiness: async () => {},
      })

      const startNowResponse = await app.inject({
        method: 'POST',
        url: '/v1/session/start-now',
      })
      const cookiePair = getSessionCookiePair(startNowResponse.headers['set-cookie'])

      const bootstrapResponse = await app.inject({
        method: 'GET',
        url: '/v1/session/bootstrap',
        headers: { cookie: cookiePair },
      })
      const currentPlayerId = bootstrapResponse.json<AuthenticatedSessionResponse>().profile.id
      // A scan needs a built scanner and the asteroid within its range (decision D18).
      await placeBuilding(app, cookiePair, 'scanner_survey', 1)
      const station = await app.inject({
        method: 'GET',
        url: '/v1/station',
        headers: { cookie: cookiePair },
      })
      const { x, y } = station.json<StationSnapshotResponse>()

      const [targetAsteroid] = await db
        .insert(asteroid)
        .values({
          templateId: 'metal_rich',
          x: x + 12,
          y: y + 34,
          remainingUnits: 333,
          seed: 'scan-seed',
          isDepleted: false,
        })
        .returning({ id: asteroid.id })

      const firstScanResponse = await app.inject({
        method: 'POST',
        url: `/v1/asteroids/${targetAsteroid.id}/scan`,
        headers: { cookie: cookiePair },
      })

      expect(firstScanResponse.statusCode).toBe(200)
      expect(firstScanResponse.json()).toMatchObject({
        scanned: true,
        asteroid_id: targetAsteroid.id,
        remaining_units: 333,
      })

      const firstScanRows = await db
        .select({
          remainingUnits: scannedAsteroids.remainingUnits,
        })
        .from(scannedAsteroids)
        .where(
          and(
            eq(scannedAsteroids.playerId, currentPlayerId),
            eq(scannedAsteroids.asteroidId, targetAsteroid.id),
          ),
        )

      expect(firstScanRows).toHaveLength(1)
      expect(firstScanRows[0]?.remainingUnits).toBe(333)

      await db
        .update(asteroid)
        .set({ remainingUnits: 111 })
        .where(eq(asteroid.id, targetAsteroid.id))

      const secondScanResponse = await app.inject({
        method: 'POST',
        url: `/v1/asteroids/${targetAsteroid.id}/scan`,
        headers: { cookie: cookiePair },
      })

      expect(secondScanResponse.statusCode).toBe(200)
      expect(secondScanResponse.json()).toMatchObject({
        scanned: true,
        asteroid_id: targetAsteroid.id,
        remaining_units: 111,
      })

      const secondScanRows = await db
        .select({
          remainingUnits: scannedAsteroids.remainingUnits,
        })
        .from(scannedAsteroids)
        .where(
          and(
            eq(scannedAsteroids.playerId, currentPlayerId),
            eq(scannedAsteroids.asteroidId, targetAsteroid.id),
          ),
        )

      expect(secondScanRows).toHaveLength(1)
      expect(secondScanRows[0]?.remainingUnits).toBe(111)
    },
  )
})
