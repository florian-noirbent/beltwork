import {
  NET_WORTH_LEADERBOARD_TOP_SIZE,
  netWorthLeaderboardResponseSchema,
  type NetWorthLeaderboardResponse,
} from '@beltwork/contracts'
import { eq } from 'drizzle-orm'
import type { FastifyInstance } from 'fastify'
import { describe, expect, it } from 'vitest'
import { db } from '../db/client.js'
import { stationNetWorth, stations } from '../db/schema.js'
import { insertStoredStanding } from '../test/netWorthFixtures.js'
import { getSessionCookiePair } from '../test/sessionCookie.js'
import { readTestStationId, setStationInventory } from '../test/stationFixtures.js'
import { createTestClock, TEST_CLOCK_START, type TestClock } from '../test/testClock.js'
import { clearTestDatabase } from '../test/testDatabase.js'
import { buildTestServer } from '../test/testServer.js'

const runDbTests = process.env.RUN_DB_TESTS === '1'
const HOUR_MS = 3_600_000

/** A player id whose order among the others the test chooses: `uuid(1)` sorts before `uuid(2)`. */
function uuid(index: number): string {
  return `00000000-0000-4000-8000-${String(index).padStart(12, '0')}`
}

/** A server on a test clock, with one guest whose station exists, to read the board as. */
async function startReader(): Promise<{
  app: FastifyInstance
  clock: TestClock
  stationId: string
  /** The reader's session cookie pair. */
  cookie: string
  read: (cookie?: string) => Promise<NetWorthLeaderboardResponse>
  join: () => Promise<string>
}> {
  const clock = createTestClock()
  const app = buildTestServer({ checkReadiness: async () => {}, clock })

  async function join(): Promise<string> {
    const started = await app.inject({ method: 'POST', url: '/v1/session/start-now' })
    const cookie = getSessionCookiePair(started.headers['set-cookie'])
    await readTestStationId(app, cookie)
    return cookie
  }
  const readerCookie = await join()
  const stationId = await readTestStationId(app, readerCookie)

  async function read(cookie = readerCookie): Promise<NetWorthLeaderboardResponse> {
    const response = await app.inject({
      method: 'GET',
      url: '/v1/leaderboard',
      headers: { cookie },
    })
    expect(response.statusCode).toBe(200)
    return netWorthLeaderboardResponseSchema.parse(response.json())
  }

  return { app, clock, stationId, cookie: readerCookie, read, join }
}

describe('leaderboard routes', () => {
  it('requires authentication', async () => {
    const app = buildTestServer({ checkReadiness: async () => {} })

    const response = await app.inject({ method: 'GET', url: '/v1/leaderboard' })

    expect(response.statusCode).toBe(401)
    expect(response.json()).toEqual({ error: 'unauthorized' })
  })

  it.runIf(runDbTests)(
    'ranks the stored net worths: shared ranks, ties by player id, and the caller wherever they stand',
    async () => {
      await clearTestDatabase()
      // Inserted out of order: the board orders them, not the insertion.
      await insertStoredStanding({ playerId: uuid(3), name: 'Twin C', credits: 1_000 })
      await insertStoredStanding({ playerId: uuid(1), name: 'Rich', credits: 9_000_000 })
      await insertStoredStanding({ playerId: uuid(2), name: 'Twin B', credits: 1_000 })
      await insertStoredStanding({ playerId: uuid(4), name: 'Poor', credits: 1 })
      const { read, stationId } = await startReader()
      const [reader] = await db
        .select()
        .from(stationNetWorth)
        .where(eq(stationNetWorth.stationId, stationId))
      if (!reader) {
        throw new Error('the reader has no stored net worth')
      }

      const board = await read()

      expect(board.computed_at).toBe(TEST_CLOCK_START.toISOString())
      expect(board.player_count).toBe(5)
      // The reader holds the starting kit: less than Rich, more than the twins.
      expect(reader.netWorth).toBeLessThan(9_000_000)
      expect(reader.netWorth).toBeGreaterThan(1_000)
      // The twins share a rank and the next one skips a place; within the tie the list is ordered
      // by player id, not by insertion.
      expect(board.entries.filter((entry) => !entry.is_own)).toEqual([
        { rank: 1, display_name: 'Rich', net_worth_credits: 9_000_000, is_own: false },
        { rank: 3, display_name: 'Twin B', net_worth_credits: 1_000, is_own: false },
        { rank: 3, display_name: 'Twin C', net_worth_credits: 1_000, is_own: false },
        { rank: 5, display_name: 'Poor', net_worth_credits: 1, is_own: false },
      ])
      expect(board.entries.map((entry) => entry.is_own)).toEqual([false, true, false, false, false])
      expect(board.entries.find((entry) => entry.is_own)?.rank).toBe(2)
      expect(board.own).toEqual({
        rank: 2,
        display_name: board.entries.find((entry) => entry.is_own)?.display_name,
        net_worth_credits: reader.netWorth,
        credits: reader.credits,
        inventory_credits: reader.inventoryCredits,
        freighter_cargo_credits: reader.freighterCargoCredits,
        buildings_credits: reader.buildingsCredits,
      })
    },
  )

  it.runIf(runDbTests)(
    "shows only the top, and the caller's row and rank below it, counted over the whole board",
    async () => {
      await clearTestDatabase()
      // The top holds more than any reader; three players tie with the reader's stored value.
      for (let index = 0; index < NET_WORTH_LEADERBOARD_TOP_SIZE + 5; index += 1) {
        await insertStoredStanding({
          playerId: uuid(100 + index),
          name: `Top ${String(index)}`,
          credits: 1_000_000_000 - index,
        })
      }
      const { read, stationId } = await startReader()
      const [reader] = await db
        .select({ netWorth: stationNetWorth.netWorth })
        .from(stationNetWorth)
        .where(eq(stationNetWorth.stationId, stationId))
      for (let index = 0; index < 3; index += 1) {
        await insertStoredStanding({
          playerId: uuid(900 + index),
          name: `Tie ${String(index)}`,
          credits: reader?.netWorth ?? 0,
        })
      }
      await insertStoredStanding({ playerId: uuid(999), name: 'Last', credits: 0 })

      const board = await read()

      expect(board.player_count).toBe(NET_WORTH_LEADERBOARD_TOP_SIZE + 5 + 1 + 3 + 1)
      expect(board.entries).toHaveLength(NET_WORTH_LEADERBOARD_TOP_SIZE)
      expect(board.entries.map((entry) => entry.rank)).toEqual(
        Array.from({ length: NET_WORTH_LEADERBOARD_TOP_SIZE }, (_, index) => index + 1),
      )
      expect(board.entries.some((entry) => entry.is_own)).toBe(false)
      // Everyone of the top, then the reader and the three who tie with them share a rank.
      expect(board.own?.rank).toBe(NET_WORTH_LEADERBOARD_TOP_SIZE + 5 + 1)
    },
  )

  it.runIf(runDbTests)(
    'shows a change at once: every request reads the rows that the last settles stored',
    async () => {
      await clearTestDatabase()
      const { app, read, join, clock, stationId, cookie } = await startReader()
      const first = await read()
      const worth = first.own?.net_worth_credits ?? 0

      await join()
      await setStationInventory(stationId, { metals: 1_000 })
      clock.advance(1_000)
      const station = await app.inject({ method: 'GET', url: '/v1/station', headers: { cookie } })
      expect(station.statusCode).toBe(200)
      const next = await read()

      expect(next.player_count).toBe(first.player_count + 1)
      expect(next.computed_at).toBe(new Date(TEST_CLOCK_START.getTime() + 1_000).toISOString())
      expect(next.own?.net_worth_credits).toBeGreaterThan(worth)
    },
  )

  it.runIf(runDbTests)(
    'settles no station: the reader is counted as its last settlement stored it',
    async () => {
      await clearTestDatabase()
      const { clock, read, stationId } = await startReader()
      const [before] = await db
        .select({ lastSimulatedAt: stations.lastSimulatedAt })
        .from(stations)
        .where(eq(stations.id, stationId))
      clock.advance(12 * HOUR_MS)

      await read()

      const [after] = await db
        .select({ lastSimulatedAt: stations.lastSimulatedAt })
        .from(stations)
        .where(eq(stations.id, stationId))
      expect(after?.lastSimulatedAt).toEqual(before?.lastSimulatedAt)
    },
  )
})
