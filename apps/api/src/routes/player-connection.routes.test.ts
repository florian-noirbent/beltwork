import { PLAYER_IDLE_HEADER, type AuthenticatedSessionResponse } from '@beltwork/contracts'
import { asc, eq } from 'drizzle-orm'
import { describe, expect, it, vi } from 'vitest'
import { db, pool } from '../db/client.js'
import { playerConnectionDays, players, stations } from '../db/schema.js'
import { resolveAuth } from '../services/auth.service.js'
import { processDueDomainEventsOnce } from '../services/domain-events.service.js'
import { getSessionCookiePair } from '../test/sessionCookie.js'
import { createTestClock } from '../test/testClock.js'
import { clearTestDatabase } from '../test/testDatabase.js'
import { buildTestServerWithServices } from '../test/testServer.js'

const runDbTests = process.env.RUN_DB_TESTS === '1'

/** A Wednesday; the clock moves a day and an hour from here to leave the throttle and the day. */
const START = new Date('2026-12-09T10:00:00.000Z')
const NEXT_DAY = new Date('2026-12-10T11:00:00.000Z')

async function startPlayer() {
  const clock = createTestClock(START)
  const { app, services } = buildTestServerWithServices({ clock })
  const startNow = await app.inject({ method: 'POST', url: '/v1/session/start-now' })
  const cookie = getSessionCookiePair(startNow.headers['set-cookie'])
  const playerId = startNow.json<AuthenticatedSessionResponse>().profile.id
  return { app, services, clock, cookie, playerId }
}

async function connectionState(playerId: string) {
  const [player] = await db
    .select({ lastSeenAt: players.lastSeenAt })
    .from(players)
    .where(eq(players.id, playerId))
  const days = await db
    .select({ day: playerConnectionDays.day })
    .from(playerConnectionDays)
    .where(eq(playerConnectionDays.playerId, playerId))
    .orderBy(asc(playerConnectionDays.day))
  return { lastSeenAt: player?.lastSeenAt ?? null, days: days.map((row) => row.day) }
}

describe.runIf(runDbTests)('the connection of an authenticated request (D32)', () => {
  it('is recorded by a read: last_seen_at and the row of the day', async () => {
    await clearTestDatabase()
    const { app, cookie, playerId } = await startPlayer()
    expect(await connectionState(playerId)).toEqual({ lastSeenAt: null, days: [] })

    const response = await app.inject({ method: 'GET', url: '/v1/station', headers: { cookie } })

    expect(response.statusCode).toBe(200)
    expect(await connectionState(playerId)).toEqual({ lastSeenAt: START, days: ['2026-12-09'] })
  })

  it('is not recorded by the poll of an open map, which would count a tab left open', async () => {
    await clearTestDatabase()
    const { app, clock, cookie, playerId } = await startPlayer()
    await app.inject({ method: 'GET', url: '/v1/station', headers: { cookie } })
    clock.set(NEXT_DAY)

    const response = await app.inject({ method: 'GET', url: '/v1/map/ships', headers: { cookie } })

    expect(response.statusCode).toBe(200)
    expect(await connectionState(playerId)).toEqual({ lastSeenAt: START, days: ['2026-12-09'] })
  })

  it('is not recorded by the requests of a page that nobody uses, so the return shows a summary', async () => {
    await clearTestDatabase()
    const { app, clock, cookie, playerId } = await startPlayer()
    await app.inject({ method: 'GET', url: '/v1/station', headers: { cookie } })

    // A tab left open loads the station whenever a rig or a factory has something new.
    for (let quarter = 1; quarter <= 20; quarter += 1) {
      clock.advance(15 * 60_000)
      const response = await app.inject({
        method: 'GET',
        url: '/v1/station',
        headers: { cookie, [PLAYER_IDLE_HEADER]: '1' },
      })
      expect(response.statusCode).toBe(200)
    }
    expect(await connectionState(playerId)).toEqual({ lastSeenAt: START, days: ['2026-12-09'] })

    const summary = await app.inject({
      method: 'GET',
      url: '/v1/journal/away-summary',
      headers: { cookie },
    })
    expect(summary.json()).toMatchObject({
      summary: { since: START.toISOString(), until: clock.now().toISOString() },
    })
  })

  it('is recorded by a command: last_seen_at and the row of the day', async () => {
    await clearTestDatabase()
    const { app, clock, cookie, playerId } = await startPlayer()
    await app.inject({ method: 'GET', url: '/v1/station', headers: { cookie } })
    clock.set(NEXT_DAY)

    const response = await app.inject({
      method: 'POST',
      url: '/v1/settings/account',
      headers: { cookie },
      payload: { display_name: 'Ore Hauler' },
    })

    expect(response.statusCode).toBe(200)
    expect(await connectionState(playerId)).toEqual({
      lastSeenAt: NEXT_DAY,
      days: ['2026-12-09', '2026-12-10'],
    })
  })

  it('is recorded by a command that carries the header of a page that nobody uses', async () => {
    await clearTestDatabase()
    const { app, clock, cookie, playerId } = await startPlayer()
    await app.inject({ method: 'GET', url: '/v1/station', headers: { cookie } })
    clock.set(NEXT_DAY)

    const response = await app.inject({
      method: 'POST',
      url: '/v1/settings/account',
      headers: { cookie, [PLAYER_IDLE_HEADER]: '1' },
      payload: { display_name: 'Ore Hauler' },
    })

    expect(response.statusCode).toBe(200)
    expect((await connectionState(playerId)).lastSeenAt).toEqual(NEXT_DAY)
  })

  it('is written once for two requests within the throttle', async () => {
    await clearTestDatabase()
    const { app, clock, cookie, playerId } = await startPlayer()

    await app.inject({ method: 'GET', url: '/v1/station', headers: { cookie } })
    clock.advance(60_000)
    await app.inject({ method: 'GET', url: '/v1/wallet', headers: { cookie } })

    expect(await connectionState(playerId)).toEqual({ lastSeenAt: START, days: ['2026-12-09'] })
  })

  it('costs one query to authenticate a request within the throttle', async () => {
    await clearTestDatabase()
    const { services, clock, cookie } = await startPlayer()
    const queries = vi.spyOn(pool, 'query')
    const queriesToAuthenticate = async () => {
      queries.mockClear()
      expect(await resolveAuth(services, { headers: { cookie } })).not.toBeNull()
      return queries.mock.calls.length
    }

    expect(await queriesToAuthenticate()).toBeGreaterThan(1)
    clock.advance(60_000)
    expect(await queriesToAuthenticate()).toBe(1)
    clock.advance(services.env.LAST_SEEN_THROTTLE_SECONDS * 1000)
    expect(await queriesToAuthenticate()).toBeGreaterThan(1)
    queries.mockRestore()
  })

  it('is recorded at the first request of a UTC day, even within the throttle', async () => {
    await clearTestDatabase()
    const { services, clock, cookie, playerId } = await startPlayer()
    clock.set(new Date('2026-12-09T23:59:00.000Z'))
    await resolveAuth(services, { headers: { cookie } })
    clock.advance(60_000)
    await resolveAuth(services, { headers: { cookie } })

    expect(await connectionState(playerId)).toEqual({
      lastSeenAt: new Date('2026-12-10T00:00:00.000Z'),
      days: ['2026-12-09', '2026-12-10'],
    })
  })

  it('is not recorded for a request without a valid session', async () => {
    await clearTestDatabase()
    const { app, cookie, playerId } = await startPlayer()
    const forged = `${cookie.split('=')[0] ?? ''}=not-a-signed-token`

    const unsigned = await app.inject({
      method: 'GET',
      url: '/v1/station',
      headers: { cookie: forged },
    })
    const anonymous = await app.inject({ method: 'GET', url: '/v1/station' })

    expect([unsigned.statusCode, anonymous.statusCode]).toEqual([401, 401])
    expect(await connectionState(playerId)).toEqual({ lastSeenAt: null, days: [] })
    expect(await db.select().from(playerConnectionDays)).toEqual([])
  })

  it('is not recorded when the worker settles the station of a player who is away', async () => {
    await clearTestDatabase()
    const { app, services, clock, cookie, playerId } = await startPlayer()
    await app.inject({ method: 'GET', url: '/v1/station', headers: { cookie } })
    const before = await connectionState(playerId)
    const [station] = await db
      .select({ id: stations.id })
      .from(stations)
      .where(eq(stations.playerId, playerId))
    if (!station) {
      throw new Error('the player has no station')
    }
    await db.transaction((tx) =>
      services.stationWakeSchedule.schedule(tx, station.id, NEXT_DAY.getTime()),
    )
    clock.set(NEXT_DAY)

    await processDueDomainEventsOnce(services)

    const [settled] = await db
      .select({ lastSimulatedAt: stations.lastSimulatedAt })
      .from(stations)
      .where(eq(stations.id, station.id))
    expect(settled?.lastSimulatedAt).toEqual(NEXT_DAY)
    expect(await connectionState(playerId)).toEqual(before)
  })
})
