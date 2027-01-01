import { mapShipsResponseSchema, type MapShipsResponse } from '@beltwork/contracts'
import { eq, ne } from 'drizzle-orm'
import { describe, expect, it, vi } from 'vitest'
import { db, pool } from '../db/client.js'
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
): Promise<string> {
  const [row] = await db
    .insert(miningOperations)
    .values({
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
    .returning({ id: miningOperations.id })
  if (row === undefined) {
    throw new Error('no rig inserted')
  }
  return row.id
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
  const read = async (since?: string): Promise<MapShipsResponse> => {
    const url = since === undefined ? '/v1/map/ships' : `/v1/map/ships?since=${since}`
    const response = await app.inject({ method: 'GET', url, headers: { cookie } })
    expect(response.statusCode).toBe(200)
    return mapShipsResponseSchema.parse(response.json())
  }
  /**
   * Reads on from a cursor until a response is empty. A transaction open anywhere on the server, such
   * as in the database of another test worker, makes a response repeat what was written since.
   */
  const readUntilQuiet = (since: string): Promise<string> =>
    vi.waitFor(
      async () => {
        const next = await read(since)
        since = next.cursor
        expect(next).toMatchObject({ is_full: false, ships: [], stations: [] })
        return next.cursor
      },
      { timeout: 4_000, interval: 20 },
    )
  const readShips = async () => (await read()).ships
  return { app, cookie, read, readUntilQuiet, clock, ownStationId: own.id, other, readShips }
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
    const id = await insertRig(other.stationId, asteroidId)
    await insertRig(ownStationId, asteroidId)

    // The exact body: nothing about the cargo, and nothing that tells a bot from a player.
    expect(await readShips()).toEqual([
      {
        id,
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
      id: expect.any(String) as string,
      station_id: other.stationId,
      destination: { kind: 'hub', hub_id: hubId },
      launched_at: iso(START),
      home_at: iso(START + 60_000),
      outbound_ms: 30_000,
      return_ms: 30_000,
    })
    expect(ships).toContainEqual({
      id: expect.any(String) as string,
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

/** Writes to a rig as the settle of its station would. */
async function changeRig(id: string, values: Partial<typeof miningOperations.$inferInsert>) {
  await db.update(miningOperations).set(values).where(eq(miningOperations.id, id))
}

describe.runIf(process.env.RUN_DB_TESTS === '1')('GET /v1/map/ships since a cursor', () => {
  it('sends nothing while nothing changes, then a launch and a trip', async () => {
    const { other, read, readUntilQuiet } = await startReader()
    const asteroidId = await insertMiningAsteroid(1_300, 1_000)
    await insertRig(other.stationId, asteroidId)
    const first = await read()
    expect(first).toMatchObject({ is_full: true, ships: [{ station_id: other.stationId }] })
    const quiet = await readUntilQuiet(first.cursor)

    const rig = await insertRig(other.stationId, asteroidId)
    await db.insert(tradeTrips).values({
      stationId: other.stationId,
      hubId: await insertTestHub(),
      phase: 'outbound',
      launchedAt: TEST_CLOCK_START,
      arriveAt: new Date(START + 30_000),
      returnAt: new Date(START + 60_000),
    })
    const second = await read(quiet)
    expect(second.is_full).toBe(false)
    expect(second.ships.map((ship) => ship.destination.kind)).toEqual(['asteroid', 'hub'])
    expect(second.ships[0]?.id).toBe(rig)
    await readUntilQuiet(second.cursor)
  })

  it('sends where every other station is, then the courses that changed', async () => {
    const { ownStationId, other, read, readUntilQuiet } = await startReader()
    const still = await seedMiningStation(3_000, 3_000)
    const first = await read()
    expect(first.stations).toHaveLength(2)
    expect(first.stations).toContainEqual({
      id: other.stationId,
      x: 1_000,
      y: 1_000,
      course: null,
      help_request: null,
    })
    const quiet = await readUntilQuiet(first.cursor)

    const course = {
      courseToX: 1_400,
      courseToY: 1_000,
      courseSpeed: 4,
      courseStartedAt: TEST_CLOCK_START,
    }
    await db.update(stations).set(course).where(ne(stations.id, still.stationId))
    const { stations: changed } = await read(quiet)
    expect(changed.map(({ id }) => id)).not.toContain(ownStationId)
    expect(changed).toEqual([
      {
        id: other.stationId,
        x: 1_000,
        y: 1_000,
        course: { to_x: 1_400, to_y: 1_000, speed_units_per_hour: 4, started_at: iso(START) },
        help_request: null,
      },
    ])
  })

  it('sends the new home time of a recalled rig, also when it is home already', async () => {
    const { clock, other, read } = await startReader()
    const asteroidId = await insertMiningAsteroid(1_300, 1_000)
    const recalled = await insertRig(other.stationId, asteroidId)
    const recalledAtOnce = await insertRig(other.stationId, asteroidId)
    const { cursor } = await read()

    clock.advance(20_000)
    const at = new Date(START + 20_000)
    await changeRig(recalled, { status: 'returning', phaseFinishAt: new Date(START + 40_000) })
    await changeRig(recalledAtOnce, { status: 'returning', phaseFinishAt: at, completedAt: at })

    const homeById = new Map((await read(cursor)).ships.map((ship) => [ship.id, ship.home_at]))
    expect(homeById).toEqual(
      new Map([
        [recalled, iso(START + 40_000)],
        [recalledAtOnce, iso(START + 20_000)],
      ]),
    )
  })

  it('sends a rig that turned back and is home, also when the worker is hours behind', async () => {
    const { clock, other, read } = await startReader()
    const asteroidId = await insertMiningAsteroid(1_300, 1_000)
    const occupied = await insertRig(other.stationId, asteroidId)
    const depleted = await insertRig(other.stationId, asteroidId)
    const homeAt = new Date(START + 2 * TRAVEL_MS)
    clock.advance(5 * 3_600_000)
    const { cursor } = await read()
    for (const [id, returnReason] of [
      [occupied, 'destination_occupied'],
      [depleted, 'destination_depleted'],
    ] as const) {
      await changeRig(id, {
        status: 'returning',
        returnReason,
        phaseFinishAt: homeAt,
        completedAt: homeAt,
      })
    }

    const { is_full, ships } = await read(cursor)
    expect(is_full).toBe(false)
    expect(ships.map((ship) => ship.id).sort()).toEqual([occupied, depleted].sort())
    expect(ships.map((ship) => ship.home_at)).toEqual([homeAt.toISOString(), homeAt.toISOString()])
  })

  it('leaves out a rig that came home as planned, which the client drops by its time', async () => {
    const { other, read } = await startReader()
    const rig = await insertRig(other.stationId, await insertMiningAsteroid(1_300, 1_000))
    const { cursor } = await read()
    await changeRig(rig, {
      status: 'returning',
      returnReason: 'cargo_full',
      completedAt: TEST_CLOCK_START,
    })
    expect((await read(cursor)).ships).toEqual([])
  })

  it('misses no launch whose transaction was open during a read, or that holds an old time', async () => {
    const { clock, other, read } = await startReader()
    const asteroidId = await insertMiningAsteroid(1_300, 1_000)
    const client = await pool.connect()
    try {
      await client.query('begin')
      await client.query(
        `insert into mining_operations
           (station_id, asteroid_id, started_at, phase_started_at, phase_finish_at, travel_ms,
            mining_rate_units_per_min, updated_at)
         values ($1, $2, $3, $3, $4, $5, 10, $3)`,
        [
          other.stationId,
          asteroidId,
          new Date(START - 60_000),
          new Date(START + 60_000),
          TRAVEL_MS,
        ],
      )
      const during = await read()
      expect(during.ships).toEqual([])
      clock.advance(20_000)
      const still = await read(during.cursor)
      expect(still.ships).toEqual([])

      await client.query('commit')
      expect((await read(still.cursor)).ships).toHaveLength(1)
    } finally {
      client.release(true)
    }
  })

  it('sends every ship again for a cursor that is too old or of another database', async () => {
    const { clock, other, read } = await startReader()
    await insertRig(other.stationId, await insertMiningAsteroid(1_300, 1_000), {
      phaseFinishAt: new Date(START + 3_600_000),
    })
    const { cursor } = await read()
    const [transaction] = cursor.split('-')

    const ahead = `${BigInt(transaction ?? 0) + 1_000_000n}-${START}`
    expect(await read(ahead)).toMatchObject({ is_full: true, ships: [{}] })
    clock.advance(5 * 60_000)
    expect((await read(cursor)).is_full).toBe(false)
    clock.advance(1)
    expect(await read(cursor)).toMatchObject({ is_full: true, ships: [{}] })
  })

  it('refuses a cursor that it did not write', async () => {
    const { app, cookie } = await startReader()
    const response = await app.inject({
      method: 'GET',
      url: '/v1/map/ships?since=yesterday',
      headers: { cookie },
    })
    expect(response.statusCode).toBe(400)
  })
})
