import { mapShipsResponseSchema, type MapShipsResponse } from '@beltwork/contracts'
import { eq } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { db } from '../db/client.js'
import { miningOperations, players, stations, tradeTrips } from '../db/schema.js'
import { insertDeliveryContracts } from '../test/deliveryTripFixtures.js'
import { insertMiningAsteroid, seedMiningStation } from '../test/miningFixtures.js'
import { getSessionCookiePair } from '../test/sessionCookie.js'
import { createTestClock, TEST_CLOCK_START } from '../test/testClock.js'
import { clearTestDatabase } from '../test/testDatabase.js'
import { buildTestServerWithServices } from '../test/testServer.js'
import { insertTestHub } from '../test/tradeTripFixtures.js'

const START = TEST_CLOCK_START.getTime()
const TRAVEL_MS = 60_000
/** 10 units at 10 units a minute. */
const MINING_MS = 60_000

function iso(ms: number): string {
  return new Date(ms).toISOString()
}

/** A rig launched at the start of the clock, in its first phase as stored. */
async function insertRig(
  stationId: string,
  asteroidId: string,
  overrides: Partial<typeof miningOperations.$inferInsert> = {},
): Promise<void> {
  await db.insert(miningOperations).values({
    stationId,
    asteroidId,
    startedAt: TEST_CLOCK_START,
    phaseStartedAt: TEST_CLOCK_START,
    phaseFinishAt: new Date(START + TRAVEL_MS),
    travelMs: TRAVEL_MS,
    miningRateUnitsPerMin: 10,
    quantityTarget: 10,
    ...overrides,
  })
}

async function startReader() {
  await clearTestDatabase()
  const clock = createTestClock()
  const { app } = buildTestServerWithServices({ clock })
  const started = await app.inject({ method: 'POST', url: '/v1/session/start-now' })
  const cookie = getSessionCookiePair(started.headers['set-cookie'])
  const [own] = await db.select({ id: stations.id }).from(stations)
  if (own === undefined) {
    throw new Error('the reader has no station')
  }
  const other = await seedMiningStation(1_000, 1_000)
  const readShips = async (): Promise<MapShipsResponse['ships']> => {
    const response = await app.inject({ method: 'GET', url: '/v1/map/ships', headers: { cookie } })
    expect(response.statusCode).toBe(200)
    return mapShipsResponseSchema.parse(response.json()).ships
  }
  return { app, clock, ownStationId: own.id, other, readShips }
}

describe('GET /v1/map/ships', () => {
  it('requires a session', async () => {
    const { app } = buildTestServerWithServices()
    expect((await app.inject({ method: 'GET', url: '/v1/map/ships' })).statusCode).toBe(401)
  })
})

describe.runIf(process.env.RUN_DB_TESTS === '1')('GET /v1/map/ships with stations', () => {
  it("lists the others' rigs with their route and times only, and not the reader's own", async () => {
    const { ownStationId, other, readShips } = await startReader()
    const asteroidId = await insertMiningAsteroid(1_300, 1_000)
    await insertRig(other.stationId, asteroidId)
    await insertRig(ownStationId, asteroidId)

    // The exact body: nothing about the cargo, and nothing that tells a bot from a player.
    expect(await readShips()).toEqual([
      {
        station_id: other.stationId,
        destination: { kind: 'asteroid', asteroid_id: asteroidId },
        launched_at: iso(START),
        home_at: iso(START + 2 * TRAVEL_MS + MINING_MS),
        outbound_ms: TRAVEL_MS,
        return_ms: TRAVEL_MS,
      },
    ])
  })

  it('leaves out a rig that is home, also before its station is settled', async () => {
    const { clock, other, readShips } = await startReader()
    const asteroidId = await insertMiningAsteroid(1_300, 1_000)
    await insertRig(other.stationId, asteroidId)
    await insertRig(other.stationId, asteroidId, {
      status: 'returning',
      completedAt: TEST_CLOCK_START,
    })
    expect(await readShips()).toHaveLength(1)

    clock.advance(2 * TRAVEL_MS + MINING_MS)
    expect(await readShips()).toEqual([])
  })

  it('flies a rig home from the end of its mining, also before its station is settled', async () => {
    const { other, readShips } = await startReader()
    const asteroidId = await insertMiningAsteroid(1_300, 1_000)
    await insertRig(other.stationId, asteroidId, {
      status: 'mining',
      startedAt: new Date(START - 2 * TRAVEL_MS),
      phaseFinishAt: new Date(START - 10_000),
    })
    expect(await readShips()).toMatchObject([{ home_at: iso(START - 10_000 + TRAVEL_MS) }])
  })

  it('leaves out a rig of an unknown stored status, and lists the others', async () => {
    const { other, readShips } = await startReader()
    const asteroidId = await insertMiningAsteroid(1_300, 1_000)
    await insertRig(other.stationId, asteroidId)
    await insertRig(other.stationId, asteroidId, { status: 'drifting' })
    expect(await readShips()).toHaveLength(1)
  })

  it('gives the home time of a rig that was recalled on its way out', async () => {
    const { other, readShips } = await startReader()
    const asteroidId = await insertMiningAsteroid(1_300, 1_000)
    await insertRig(other.stationId, asteroidId, {
      status: 'returning',
      startedAt: new Date(START - 20_000),
      phaseFinishAt: new Date(START + 20_000),
      quantityTarget: 0,
    })
    expect(await readShips()).toMatchObject([
      { launched_at: iso(START - 20_000), home_at: iso(START + 20_000), outbound_ms: TRAVEL_MS },
    ])
  })

  it('lists freighters to a hub and to the cycler until they are home', async () => {
    const { clock, other, readShips } = await startReader()
    const hubId = await insertTestHub()
    const { contractWeekId } = await insertDeliveryContracts()
    const legs = {
      stationId: other.stationId,
      phase: 'outbound' as const,
      launchedAt: TEST_CLOCK_START,
      arriveAt: new Date(START + 30_000),
    }
    await db.insert(tradeTrips).values([
      { ...legs, hubId, returnAt: new Date(START + 60_000) },
      { ...legs, contractWeekId, meetX: 10.5, meetY: 20.25, returnAt: new Date(START + 80_000) },
    ])

    const ships = await readShips()
    expect(ships).toHaveLength(2)
    expect(ships).toContainEqual({
      station_id: other.stationId,
      destination: { kind: 'hub', hub_id: hubId },
      launched_at: iso(START),
      home_at: iso(START + 60_000),
      outbound_ms: 30_000,
      return_ms: 30_000,
    })
    expect(ships).toContainEqual({
      station_id: other.stationId,
      destination: { kind: 'meeting_point', x: 10.5, y: 20.25 },
      launched_at: iso(START),
      home_at: iso(START + 80_000),
      outbound_ms: 30_000,
      return_ms: 50_000,
    })
    clock.advance(60_000)
    expect(await readShips()).toHaveLength(1)
  })

  it('leaves out the ships of a station that the map hides', async () => {
    const { other, readShips } = await startReader()
    await insertRig(other.stationId, await insertMiningAsteroid(1_300, 1_000))
    await db
      .update(players)
      .set({ lastSeenAt: new Date(START - 60 * 24 * 3_600_000) })
      .where(eq(players.id, other.playerId))
    expect(await readShips()).toEqual([])
  })
})
