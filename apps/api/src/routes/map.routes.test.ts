import { and, asc, eq } from 'drizzle-orm'
import type { FastifyInstance } from 'fastify'
import { describe, expect, it } from 'vitest'
import { db } from '../db/client.js'
import {
  asteroid,
  contracts,
  contractWeeks,
  miningOperations,
  players,
  scannedAsteroids,
  stations,
} from '../db/schema.js'
import { buildTestServer, buildTestServerWithServices } from '../test/testServer.js'
import type {
  AuthenticatedSessionResponse,
  HubsResponse,
  MapSnapshotResponse,
  StationSnapshotResponse,
} from '@beltwork/contracts'
import {
  clearTestDatabaseWithIssuingHubs,
  configPathOf,
  insertWeekRow,
  testContractRules,
  weekAfter,
} from '../test/contractFixtures.js'
import { DELIVERY_TEST_WEEK, EXAMPLE_CYCLER_PATH } from '../test/deliveryTripFixtures.js'
import { createTestClock, TEST_CLOCK_START, type TestClock } from '../test/testClock.js'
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
      await clearTestDatabaseWithIssuingHubs()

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

      const [otherStation] = await db
        .insert(stations)
        .values({
          playerId: otherPlayer.id,
          x: 900,
          y: 901,
        })
        .returning({ id: stations.id })

      const [scannedAsteroid] = await db
        .insert(asteroid)
        .values({
          templateId: 'metal_rich',
          x: 100,
          y: 200,
          remainingUnits: 1234,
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
          isDepleted: false,
        })
        .returning({ id: asteroid.id })

      await db.insert(asteroid).values({
        templateId: 'icy_rare',
        x: 500,
        y: 600,
        remainingUnits: 0,
        isDepleted: true,
      })

      await db.insert(scannedAsteroids).values({
        playerId: currentPlayerId,
        asteroidId: scannedAsteroid.id,
        remainingUnits: 999,
      })
      // A rig of the other player mines the scanned asteroid for an hour.
      const occupiedUntil = new Date(TEST_CLOCK_START.getTime() + 3_600_000)
      await db.insert(miningOperations).values({
        stationId: otherStation.id,
        asteroidId: scannedAsteroid.id,
        status: 'mining',
        phaseStartedAt: new Date(TEST_CLOCK_START.getTime() - 60_000),
        phaseFinishAt: occupiedUntil,
        miningRateUnitsPerMin: 60,
        quantityTarget: 100,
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
        occupied_until: occupiedUntil.toISOString(),
      })
      if (!scanned.is_scanned) {
        throw new Error('expected the scanned asteroid to be reported as scanned')
      }
      expect(typeof scanned.scanned_at).toBe('string')

      // The reader's station has no scanner, so it has no scan area.
      expect(payload.scan_area).toBeNull()
      expect(unscanned).toEqual({
        id: unscannedAsteroid.id,
        x: 300,
        y: 400,
        positioned_at: expect.any(String) as string,
        drift: { x: 0, y: 0 },
        occupied_until: null,
        is_scanned: false,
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
      await clearTestDatabaseWithIssuingHubs()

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
      await clearTestDatabaseWithIssuingHubs()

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
      await clearTestDatabaseWithIssuingHubs()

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
        { x: -1050, y: 75 },
        { x: -1000, y: 0 },
        { x: -949, y: 0 },
        { x: -1000, y: -1 },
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
      // The asteroids drift, so the box does not cut them.
      expect(body.asteroids).toHaveLength(asteroidValues.length)
      // Every hub lies inside the world bounds (a config rule), so none is in this box.
      expect(body.hubs).toEqual([])
      expect(body.world_bounds).toEqual({ min_x: 0, max_x: 10000, min_y: 0, max_y: 10000 })
    },
  )

  it.runIf(process.env.RUN_DB_TESTS === '1')(
    'gives the course of a drifting station and works from where it is now',
    async () => {
      await clearTestDatabaseWithIssuingHubs()
      const clock = createTestClock(TEST_CLOCK_START)
      const app = buildTestServer({ checkReadiness: async () => {}, clock })
      const cookie = getSessionCookiePair(
        (await app.inject({ method: 'POST', url: '/v1/session/start-now' })).headers['set-cookie'],
      )
      const get = async <Body>(url: string) =>
        (await app.inject({ method: 'GET', url, headers: { cookie } })).json<Body>()
      const station = await get<StationSnapshotResponse>('/v1/station')
      expect(station.course).toBeNull()
      await placeBuilding(app, cookie, 'scanner_survey', 9)
      await db.update(stations).set({
        x: 5_000,
        y: 5_000,
        courseToX: 5_400,
        courseToY: 5_000,
        courseSpeed: 4,
        courseStartedAt: clock.now(),
      })
      const course = {
        to_x: 5_400,
        to_y: 5_000,
        speed_units_per_hour: 4,
        started_at: clock.now().toISOString(),
      }
      clock.advance(50 * 3_600_000)

      const { hubs } = await get<HubsResponse>('/v1/hubs')
      for (const hub of hubs) {
        expect(hub.distance_units).toBeCloseTo(Math.hypot(hub.x - 5_200, hub.y - 5_000))
      }
      const map = await get<MapSnapshotResponse>('/v1/map?bbox=5190,4990,5210,5010')
      expect(map.stations).toMatchObject([{ id: station.id, x: 5_000, y: 5_000, course }])
      expect(map.scan_area).toMatchObject({ x: 5_200, y: 5_000 })
      expect((await get<MapSnapshotResponse>('/v1/map?bbox=4990,4990,5010,5010')).stations).toEqual(
        [],
      )
    },
  )

  it.runIf(process.env.RUN_DB_TESTS === '1')('rejects an invalid bounding box', async () => {
    await clearTestDatabaseWithIssuingHubs()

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
      await clearTestDatabaseWithIssuingHubs()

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
      // A scan needs a built scanner and the asteroid within its range.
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

  describe.runIf(process.env.RUN_DB_TESTS === '1')('the Aldrin Cycler', () => {
    const WEEK = DELIVERY_TEST_WEEK
    /** Wednesday of {@link WEEK} at noon UTC. */
    const WEDNESDAY_NOON = Date.parse('2027-01-06T12:00:00.000Z')

    type CyclerWorld = { app: FastifyInstance; clock: TestClock; cookie: string }

    /** The worker is stopped. */
    async function startCyclerWorld(at: number): Promise<CyclerWorld> {
      const clock = createTestClock(new Date(at))
      const { app } = buildTestServerWithServices({ checkReadiness: async () => {}, clock })
      const startNowResponse = await app.inject({ method: 'POST', url: '/v1/session/start-now' })
      return {
        app,
        clock,
        cookie: getSessionCookiePair(startNowResponse.headers['set-cookie']),
      }
    }

    async function readMap({ app, cookie }: CyclerWorld): Promise<MapSnapshotResponse> {
      const response = await app.inject({ method: 'GET', url: '/v1/map', headers: { cookie } })
      expect(response.statusCode).toBe(200)
      return response.json<MapSnapshotResponse>()
    }

    async function contractRows() {
      return {
        weeks: await db.select().from(contractWeeks).orderBy(asc(contractWeeks.opensAt)),
        contracts: await db.select().from(contracts).orderBy(asc(contracts.id)),
      }
    }

    it('contains the cycler of the current week with its stored path, for a guest whose station has no Trade Dock', async () => {
      await clearTestDatabaseWithIssuingHubs()
      const weekId = await insertWeekRow(WEEK, EXAMPLE_CYCLER_PATH)
      const world = await startCyclerWorld(WEDNESDAY_NOON)

      const body = await readMap(world)

      expect(body.cycler).toEqual({
        week_id: weekId,
        opens_at: new Date(WEEK.opensAt).toISOString(),
        closes_at: new Date(WEEK.closesAt).toISOString(),
        path: EXAMPLE_CYCLER_PATH,
      })
      // A bounding box does not cut the cycler: it crosses the whole map.
      const boxed = await world.app.inject({
        method: 'GET',
        url: '/v1/map?bbox=0,0,1,1',
        headers: { cookie: world.cookie },
      })
      expect(boxed.json<MapSnapshotResponse>().cycler).toEqual(body.cycler)
    })

    it('changes no row on a second read of a week that has its row', async () => {
      await clearTestDatabaseWithIssuingHubs()
      const world = await startCyclerWorld(WEDNESDAY_NOON)
      const first = await readMap(world)
      const before = await contractRows()
      expect(before.weeks).toHaveLength(1)

      world.clock.advance(3_600_000)
      const second = await readMap(world)

      expect(second.cycler).toEqual(first.cycler)
      expect(await contractRows()).toEqual(before)
    })

    it('creates the week of a new week on its first read, with the worker stopped, and returns its cycler', async () => {
      await clearTestDatabaseWithIssuingHubs()
      await insertWeekRow(WEEK, EXAMPLE_CYCLER_PATH)
      const next = weekAfter(WEEK, 1)
      const world = await startCyclerWorld(next.opensAt + 2 * 86_400_000)
      expect(
        await db
          .select()
          .from(contractWeeks)
          .where(eq(contractWeeks.opensAt, new Date(next.opensAt))),
      ).toEqual([])

      const body = await readMap(world)

      const [created] = await db
        .select({ id: contractWeeks.id })
        .from(contractWeeks)
        .where(eq(contractWeeks.opensAt, new Date(next.opensAt)))
      // The path the config draws for the week, whoever creates it and whenever.
      const drawn = configPathOf(next)
      expect(body.cycler).toEqual({
        week_id: created?.id,
        opens_at: new Date(next.opensAt).toISOString(),
        closes_at: new Date(next.closesAt).toISOString(),
        path: { entry: drawn.entry, exit: drawn.exit },
      })
      expect(
        await db
          .select()
          .from(contracts)
          .where(eq(contracts.contractWeekId, created?.id ?? '')),
      ).toHaveLength(testContractRules.templates.length)
    })

    it('no longer returns the cycler of a week from its closes_at on', async () => {
      await clearTestDatabaseWithIssuingHubs()
      const weekId = await insertWeekRow(WEEK, EXAMPLE_CYCLER_PATH)
      const world = await startCyclerWorld(WEEK.closesAt - 1)
      expect((await readMap(world)).cycler?.week_id).toBe(weekId)

      world.clock.set(new Date(WEEK.closesAt))
      const body = await readMap(world)

      expect(body.cycler?.week_id).not.toBe(weekId)
      expect(body.cycler?.opens_at).toBe(new Date(WEEK.closesAt).toISOString())
    })
  })
})
