import { apiRoutes } from '@beltwork/contracts'
import { eq, sql } from 'drizzle-orm'
import type { FastifyInstance } from 'fastify'
import type { AddressInfo } from 'node:net'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createLiveUpdateStreams } from '../app-services.js'
import { env } from '../config.js'
import { db } from '../db/client.js'
import { playerConnectionDays, players } from '../db/schema.js'
import { securityHeaders } from '../http/security.js'
import { STREAM_RETRY_MS } from '../http/live-update-streams.js'
import { LIVE_UPDATE_CHANNEL } from '../infra/live-update-channel.js'
import { openTestEventStream, type TestEventStream } from '../test/eventStream.js'
import { bootstrapTestHubs, testHubsConfig } from '../test/hubFixtures.js'
import { getSessionCookiePair } from '../test/sessionCookie.js'
import { createTestClock, type TestClock } from '../test/testClock.js'
import { clearTestDatabase } from '../test/testDatabase.js'
import { createTestLogger } from '../test/testLogger.js'
import { buildTestServerWithServices } from '../test/testServer.js'
import { committed, commitTrade, sale } from '../test/tradeRequests.js'
import { joinTrader, type TestTrader } from '../test/tradeTripFixtures.js'
import type { AppServices } from '../types/api.js'

/**
 * `GET /v1/stream` against real Postgres, over a listening server, since the stream stays open:
 * the session cookie, the events a commit sends, the limits, and what ends a stream (the browser
 * leaving, the session ending, the lost `LISTEN` connection, the server closing). The origin check
 * and the rate limit are covered by `http/security.test.ts` and `contracts.test.ts`.
 */

const runDbTests = process.env.RUN_DB_TESTS === '1'
const HUB_ID = 'ares_depot'

type World = {
  readonly app: FastifyInstance
  readonly services: AppServices
  readonly baseUrl: string
}

let world: World | null = null
const openStreams: TestEventStream[] = []

/**
 * A listening server with the hubs bootstrapped, whose streams beat every 50 milliseconds, merge
 * hub price changes over 20 milliseconds and allow two streams per player.
 *
 * @param clock The clock of the server, for a test that moves time.
 */
async function startWorld(clock: TestClock = createTestClock()): Promise<World> {
  await clearTestDatabase()
  await bootstrapTestHubs(testHubsConfig)
  const { app, services } = buildTestServerWithServices({
    checkReadiness: () => Promise.resolve(),
    clock,
    liveUpdateStreams: createLiveUpdateStreams(
      {
        ...env,
        STREAM_HEARTBEAT_MS: 50,
        STREAM_HUB_PRICES_INTERVAL_MS: 20,
        STREAM_MAX_PER_PLAYER: 2,
      },
      createTestLogger(),
    ),
  })
  await app.listen({ port: 0, host: '127.0.0.1' })
  const { port } = app.server.address() as AddressInfo
  world = { app, services, baseUrl: `http://127.0.0.1:${port}` }
  return world
}

/** Opens a stream with a session cookie, and closes it after the test. */
async function open(cookie: string, headers: Record<string, string> = {}) {
  if (world === null) {
    throw new Error('no world')
  }
  const stream = await openTestEventStream(world.baseUrl, { cookie, ...headers })
  openStreams.push(stream)
  return stream
}

/** Sells metals at the hub: one journal row for the trader, one new stock for the hub. */
async function sellMetals(trader: TestTrader): Promise<void> {
  if (world === null) {
    throw new Error('no world')
  }
  await committed(commitTrade(world, trader, HUB_ID, [sale('metals', 100)]))
}

afterEach(async () => {
  for (const stream of openStreams.splice(0)) {
    stream.close()
  }
  await world?.app.close()
  world = null
})

describe.runIf(runDbTests)('stream routes', () => {
  it('answers 401 without a session, and opens nothing', async () => {
    const { app, services } = await startWorld()

    const response = await app.inject({ method: 'GET', url: apiRoutes.stream.open.path })

    expect(response.statusCode).toBe(401)
    expect(response.json()).toEqual({ error: 'unauthorized' })
    expect(services.liveUpdateStreams.size).toBe(0)
  })

  it('serves no HEAD, which would open a stream outside the origin check and the rate limit', async () => {
    const { app, services } = await startWorld()
    const trader = await joinTrader(app)

    const response = await app.inject({
      method: 'HEAD',
      url: apiRoutes.stream.open.path,
      headers: { cookie: trader.cookie },
    })

    expect(response.statusCode).toBe(404)
    expect(services.liveUpdateStreams.size).toBe(0)
  })

  it('opens an event stream with the security and CORS headers, starting with the retry delay', async () => {
    await startWorld()
    const trader = await joinTrader(world!.app)
    const origin = 'http://localhost:5173'

    const stream = await open(trader.cookie, { origin })

    expect(stream.response.status).toBe(200)
    expect(stream.response.headers.get('content-type')).toBe('text/event-stream; charset=utf-8')
    expect(stream.response.headers.get('cache-control')).toBe('no-cache, no-transform')
    expect(stream.response.headers.get('access-control-allow-origin')).toBe(origin)
    expect(stream.response.headers.get('access-control-allow-credentials')).toBe('true')
    for (const [name, value] of Object.entries(securityHeaders('test'))) {
      expect(stream.response.headers.get(name), name).toBe(value)
    }
    await vi.waitFor(() => expect(stream.messages[0]).toBe(`retry: ${STREAM_RETRY_MS}`))
    // The heartbeat follows.
    await vi.waitFor(() => expect(stream.messages).toContain(': heartbeat'))
  })

  it("pushes a trade's journal row to its player only, and the hub's new prices to everyone", async () => {
    await startWorld()
    const trader = await joinTrader(world!.app, { inventory: { metals: 100 } })
    const other = await joinTrader(world!.app, { inventory: { metals: 100 } })
    const traderStream = await open(trader.cookie)
    const otherStream = await open(other.cookie)

    await sellMetals(trader)

    await vi.waitFor(() =>
      expect(traderStream.events).toEqual(
        expect.arrayContaining([
          { event: 'journal', data: {} },
          { event: 'hub_prices', data: { hub_ids: [HUB_ID] } },
        ]),
      ),
    )
    await vi.waitFor(() =>
      expect(otherStream.events).toEqual([{ event: 'hub_prices', data: { hub_ids: [HUB_ID] } }]),
    )

    // The other player's own trade comes after the first on the same connection, so its journal
    // event is the only one that stream gets.
    await sellMetals(other)
    await vi.waitFor(() =>
      expect(otherStream.events.filter(({ event }) => event === 'journal')).toHaveLength(1),
    )
    expect(traderStream.events.filter(({ event }) => event === 'journal')).toHaveLength(1)
  })

  it('refuses a stream over the limit of the player with 429 stream_limit_reached', async () => {
    const { services } = await startWorld()
    const trader = await joinTrader(world!.app)
    const other = await joinTrader(world!.app)

    await open(trader.cookie)
    const second = await open(trader.cookie)
    const refused = await open(trader.cookie)

    expect(refused.response.status).toBe(429)
    expect(await refused.response.json()).toEqual({ error: 'stream_limit_reached' })
    expect((await open(other.cookie)).response.status).toBe(200)

    // A browser that leaves frees its place.
    second.close()
    await vi.waitFor(() => expect(services.liveUpdateStreams.size).toBe(2))
    expect((await open(trader.cookie)).response.status).toBe(200)
  })

  it('ends the stream at the next heartbeat once its session ended', async () => {
    await startWorld()
    const trader = await joinTrader(world!.app)
    const stream = await open(trader.cookie)
    await vi.waitFor(() => expect(stream.messages).toContain(': heartbeat'))

    const logout = await world!.app.inject({
      method: 'POST',
      url: apiRoutes.auth.logout.path,
      headers: { cookie: trader.cookie },
    })
    expect(logout.statusCode).toBe(200)

    await vi.waitFor(() => expect(stream.ended()).toBe(true))
    expect(world!.services.liveUpdateStreams.size).toBe(0)
    expect((await open(trader.cookie)).response.status).toBe(401)
  })

  it('records no connection of the player at a heartbeat: an open stream alone is an absence', async () => {
    // Ten minutes before the end of a UTC day.
    const openedAt = new Date('2026-03-11T23:50:00.000Z')
    const clock = createTestClock(openedAt)
    await startWorld(clock)
    const trader = await joinTrader(world!.app)
    const stream = await open(trader.cookie)
    const readPlayer = async () => {
      const [row] = await db
        .select({ lastSeenAt: players.lastSeenAt, awaySince: players.awaySince })
        .from(players)
        .where(eq(players.id, trader.playerId))
      return row
    }
    const readSessionLastSeen = async () => {
      const result = await db.execute<{ last_seen_at: string }>(
        sql`select last_seen_at from sessions where player_id = ${trader.playerId}`,
      )
      return result.rows.map((row) => new Date(row.last_seen_at))
    }
    const readDays = async () => {
      const rows = await db
        .select({ day: playerConnectionDays.day })
        .from(playerConnectionDays)
        .where(eq(playerConnectionDays.playerId, trader.playerId))
      return rows.map(({ day }) => day)
    }
    const heartbeats = () => stream.messages.filter((message) => message === ': heartbeat').length

    // The browser sends nothing for an hour, past midnight: only the heartbeats check the session.
    clock.advance(60 * 60_000)
    const before = heartbeats()
    await vi.waitFor(() => expect(heartbeats()).toBeGreaterThanOrEqual(before + 3))

    expect(stream.ended()).toBe(false)
    expect(await readPlayer()).toEqual({ lastSeenAt: openedAt, awaySince: null })
    expect(await readSessionLastSeen()).toEqual([openedAt])
    expect(await readDays()).toEqual(['2026-03-11'])

    // The next request of the browser is the connection: a new day (D32), after an absence (P8-02).
    expect(env.AWAY_SUMMARY_MIN_ABSENCE_SECONDS).toBeLessThan(60 * 60)
    const station = await world!.app.inject({
      method: 'GET',
      url: apiRoutes.station.getStation.path,
      headers: { cookie: trader.cookie },
    })
    expect(station.statusCode).toBe(200)
    expect(await readPlayer()).toEqual({ lastSeenAt: clock.now(), awaySince: openedAt })
    expect((await readDays()).sort()).toEqual(['2026-03-11', '2026-03-12'])
  })

  it('ends every stream when the LISTEN connection is lost, and a stream opened again gets the events', async () => {
    await startWorld()
    const trader = await joinTrader(world!.app, { inventory: { metals: 100 } })
    const stream = await open(trader.cookie)

    await db.execute(sql`
      select pg_terminate_backend(pid) from pg_stat_activity
      where datname = current_database() and query = ${`LISTEN ${LIVE_UPDATE_CHANNEL}`}
    `)
    await vi.waitFor(() => expect(stream.ended()).toBe(true))

    // What the browser's EventSource does after `retry`: open the stream again.
    const reopened = await open(trader.cookie)
    expect(reopened.response.status).toBe(200)
    await sellMetals(trader)
    await vi.waitFor(() => expect(reopened.events).toContainEqual({ event: 'journal', data: {} }))
  })

  it('ends the open streams when the server closes, without waiting for the browsers', async () => {
    await startWorld()
    const trader = await joinTrader(world!.app)
    const stream = await open(trader.cookie)
    expect(stream.response.status).toBe(200)

    await world!.app.close()

    await vi.waitFor(() => expect(stream.ended()).toBe(true))
    world = null
  })

  it('takes a new session cookie of the same browser as another session', async () => {
    await startWorld()
    const trader = await joinTrader(world!.app)
    const stream = await open(trader.cookie)

    // Signing in again from the same browser replaces the session the stream authenticated.
    const startNow = await world!.app.inject({
      method: 'POST',
      url: apiRoutes.auth.startNow.path,
      headers: { cookie: trader.cookie },
    })
    expect(getSessionCookiePair(startNow.headers['set-cookie'])).not.toBe(trader.cookie)

    await vi.waitFor(() => expect(stream.ended()).toBe(true))
  })
})
