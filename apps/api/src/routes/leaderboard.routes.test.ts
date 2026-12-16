import {
  netWorthLeaderboardResponseSchema,
  type NetWorthLeaderboardResponse,
} from '@beltwork/contracts'
import { constructionCost, type ResourceQuantities } from '@beltwork/domain'
import { and, eq } from 'drizzle-orm'
import type { FastifyInstance } from 'fastify'
import { describe, expect, it } from 'vitest'
import { env } from '../config.js'
import { db } from '../db/client.js'
import {
  accounts,
  players,
  stationBuildings,
  stations,
  tradeTripLines,
  tradeTrips,
} from '../db/schema.js'
import { getSessionCookiePair } from '../test/sessionCookie.js'
import { insertBuilding, readTestStationId, setStationInventory } from '../test/stationFixtures.js'
import { createTestClock, TEST_CLOCK_START, type TestClock } from '../test/testClock.js'
import { clearTestDatabase } from '../test/testDatabase.js'
import { testGameCatalog } from '../test/testGameConfig.js'
import { buildTestServer } from '../test/testServer.js'
import { insertTestHub } from '../test/tradeTripFixtures.js'

const runDbTests = process.env.RUN_DB_TESTS === '1'
const HOUR_MS = 3_600_000
const CACHE_MS = env.LEADERBOARD_CACHE_SECONDS * 1000

/** The `base_value_credits` of a resource of the test config. */
function baseValue(resourceId: string): number {
  const resource = testGameCatalog.resourcesById.get(resourceId)
  if (!resource) {
    throw new Error(`the test config has no resource ${resourceId}`)
  }
  return resource.base_value_credits
}

/** Units at the base values. */
function valueOf(quantities: ResourceQuantities): number {
  return Object.entries(quantities).reduce(
    (sum, [resourceId, units]) => sum + units * baseValue(resourceId),
    0,
  )
}

/** The construction costs of levels 1 to `level` of a building, at the base values. */
function buildingValue(buildingType: string, level: number): number {
  const building = testGameCatalog.buildingsById.get(buildingType)
  if (!building) {
    throw new Error(`the test config has no building ${buildingType}`)
  }
  let sum = 0
  for (let reached = 1; reached <= level; reached += 1) {
    sum += valueOf(constructionCost(building, reached))
  }
  return sum
}

/** What a player of the fixed data set holds. Every field but the name is optional. */
type Holdings = {
  readonly name: string
  readonly wallet?: number
  readonly transit?: number
  readonly inventory?: Readonly<Record<string, number>>
  /**
   * Buildings at their built level. With a `job`, the building is `constructing` (built level 0) or
   * `upgrading` to the next level, whose cost it has paid.
   */
  readonly buildings?: ReadonlyArray<{
    readonly type: string
    readonly level: number
    readonly job?: 'constructing' | 'upgrading'
  }>
  /**
   * Trip lines, per phase of the trip that carries them: units bought at a hub (`purchase`, the
   * default) or sold to it (`sale`, whose units left the inventory and whose proceeds are in
   * transit, so they must not count again).
   */
  readonly bought?: ReadonlyArray<{
    readonly phase: 'outbound' | 'returning' | 'completed'
    readonly resourceId: string
    readonly quantity: number
    readonly side?: 'purchase' | 'sale'
  }>
}

/**
 * Inserts a player of the fixed data set with their station, their accounts (only when a balance is
 * given), their inventory, their buildings and their trade trips. Nothing is settled and the ledger
 * is not used: the board reads the stored rows as they are.
 *
 * @returns The player id and the station id.
 */
async function insertHoldings(
  holdings: Holdings,
  hubId: string,
): Promise<{ playerId: string; stationId: string }> {
  const [player] = await db
    .insert(players)
    .values({ displayName: holdings.name, authType: 'guest' })
    .returning({ id: players.id })
  if (!player) {
    throw new Error('no player inserted')
  }
  const [station] = await db
    .insert(stations)
    .values({ playerId: player.id, x: 0, y: 0, lastSimulatedAt: TEST_CLOCK_START })
    .returning({ id: stations.id })
  if (!station) {
    throw new Error('no station inserted')
  }
  if (holdings.wallet !== undefined || holdings.transit !== undefined) {
    await db.insert(accounts).values([
      { kind: 'wallet', playerId: player.id, balance: holdings.wallet ?? 0 },
      { kind: 'transit', playerId: player.id, balance: holdings.transit ?? 0 },
    ])
  }
  await setStationInventory(station.id, holdings.inventory ?? {})
  for (const [index, building] of (holdings.buildings ?? []).entries()) {
    if (building.job === undefined) {
      await insertBuilding(station.id, building.type, index + 1, building.level)
      continue
    }
    await db.insert(stationBuildings).values({
      stationId: station.id,
      buildingType: building.type,
      slotIndex: index + 1,
      level: building.level,
      status: building.job,
      upgradeStartedAt: TEST_CLOCK_START,
      finishAt: new Date(TEST_CLOCK_START.getTime() + HOUR_MS),
    })
  }
  for (const line of holdings.bought ?? []) {
    const launchedAt = TEST_CLOCK_START.getTime() - HOUR_MS
    const [trip] = await db
      .insert(tradeTrips)
      .values({
        stationId: station.id,
        hubId,
        phase: line.phase,
        launchedAt: new Date(launchedAt),
        arriveAt: new Date(launchedAt + HOUR_MS),
        returnAt: new Date(launchedAt + 2 * HOUR_MS),
      })
      .returning({ id: tradeTrips.id })
    if (!trip) {
      throw new Error('no trade trip inserted')
    }
    await db.insert(tradeTripLines).values({
      tripId: trip.id,
      resourceId: line.resourceId,
      side: line.side ?? 'purchase',
      quantity: line.quantity,
      totalCredits: 1,
      commissionCredits: 0,
    })
  }
  return { playerId: player.id, stationId: station.id }
}

/** A server on a test clock, with one guest whose station exists, to read the board as. */
async function startReader(): Promise<{
  app: FastifyInstance
  clock: TestClock
  cookie: string
  stationId: string
  read: () => Promise<NetWorthLeaderboardResponse>
}> {
  const clock = createTestClock()
  const app = buildTestServer({ checkReadiness: async () => {}, clock })
  const started = await app.inject({ method: 'POST', url: '/v1/session/start-now' })
  const cookie = getSessionCookiePair(started.headers['set-cookie'])
  const stationId = await readTestStationId(app, cookie)

  async function read(): Promise<NetWorthLeaderboardResponse> {
    const response = await app.inject({
      method: 'GET',
      url: '/v1/leaderboard',
      headers: { cookie },
    })
    expect(response.statusCode).toBe(200)
    return netWorthLeaderboardResponseSchema.parse(response.json())
  }

  return { app, clock, cookie, stationId, read }
}

/** The fixed data set: four players besides the reader. */
const RICH: Holdings = {
  name: 'Rich',
  wallet: 10_000_000,
  transit: 25_000,
  inventory: { metals: 40, water: 7 },
  buildings: [
    { type: 'storage', level: 3 },
    { type: 'fusion_reactor', level: 1 },
    // An upgrade to level 3, which adds a rig slot and so costs rig kits, and a construction: both
    // have paid the level they are reaching.
    { type: 'mining_docks', level: 2, job: 'upgrading' },
    { type: 'assembler', level: 0, job: 'constructing' },
  ],
  bought: [
    { phase: 'outbound', resourceId: 'water', quantity: 5 },
    { phase: 'outbound', resourceId: 'metals', quantity: 9, side: 'sale' },
    { phase: 'returning', resourceId: 'metals', quantity: 3 },
    { phase: 'completed', resourceId: 'metals', quantity: 1_000 },
  ],
}
const TWIN_A: Holdings = { name: 'Twin A', wallet: 1_000, inventory: { metals: 1 } }
const TWIN_B: Holdings = { name: 'Twin B', wallet: 1_000, inventory: { metals: 1 } }
/** Created before the ledger: no accounts. */
const LEGACY: Holdings = { name: 'Legacy', inventory: { water: 1 } }

describe('leaderboard routes', () => {
  it('requires authentication', async () => {
    const app = buildTestServer({ checkReadiness: async () => {} })

    const response = await app.inject({ method: 'GET', url: '/v1/leaderboard' })

    expect(response.statusCode).toBe(401)
    expect(response.json()).toEqual({ error: 'unauthorized' })
  })

  it.runIf(runDbTests)(
    'ranks every player with a station by net worth, from a fixed data set',
    async () => {
      await clearTestDatabase()
      const hubId = await insertTestHub()
      for (const holdings of [RICH, TWIN_A, TWIN_B, LEGACY]) {
        await insertHoldings(holdings, hubId)
      }
      // A player without a station is not on the board.
      await db.insert(players).values({ displayName: 'Stationless', authType: 'guest' })
      const { read } = await startReader()

      const board = await read()

      const richWorth =
        10_025_000 +
        valueOf({ metals: 40, water: 7 }) +
        valueOf({ water: 5, metals: 3 }) +
        buildingValue('storage', 3) +
        buildingValue('fusion_reactor', 1) +
        buildingValue('mining_docks', 3) +
        buildingValue('assembler', 1)
      const twinWorth = 1_000 + baseValue('metals')
      expect(board.player_count).toBe(5)
      expect(board.computed_at).toBe(TEST_CLOCK_START.toISOString())
      expect(board.entries[0]).toEqual({
        rank: 1,
        display_name: 'Rich',
        net_worth_credits: richWorth,
        is_own: false,
      })
      const others = board.entries.filter((entry) => !entry.is_own)
      // The twins share a rank; within it the list is ordered by player id, which is random here.
      expect(others.map((entry) => entry.net_worth_credits)).toEqual([
        richWorth,
        twinWorth,
        twinWorth,
        baseValue('water'),
      ])
      expect([others[0]?.display_name, others[3]?.display_name]).toEqual(['Rich', 'Legacy'])
      expect([others[1]?.display_name, others[2]?.display_name].sort()).toEqual([
        'Twin A',
        'Twin B',
      ])
      expect(others[1]?.rank).toBe(others[2]?.rank)

      const own = board.own
      expect(own).not.toBeNull()
      expect(board.entries.find((entry) => entry.is_own)?.rank).toBe(own?.rank)
      expect(own?.net_worth_credits).toBe(
        (own?.credits ?? 0) +
          (own?.inventory_credits ?? 0) +
          (own?.freighter_cargo_credits ?? 0) +
          (own?.buildings_credits ?? 0),
      )
      // The reader's starting grant.
      expect(own?.credits).toBeGreaterThan(0)
    },
  )

  it.runIf(runDbTests)(
    'serves the same board for the cache time, then computes it again',
    async () => {
      await clearTestDatabase()
      const twin = await insertHoldings(TWIN_A, await insertTestHub())
      const { clock, read, app } = await startReader()

      const first = await read()
      await db
        .update(accounts)
        .set({ balance: 5_000 })
        .where(and(eq(accounts.playerId, twin.playerId), eq(accounts.kind, 'wallet')))
      const newcomer = await app.inject({ method: 'POST', url: '/v1/session/start-now' })
      const newcomerCookie = getSessionCookiePair(newcomer.headers['set-cookie'])
      await readTestStationId(app, newcomerCookie)
      clock.advance(CACHE_MS - 1)

      const cached = await read()
      const newcomerView = await app.inject({
        method: 'GET',
        url: '/v1/leaderboard',
        headers: { cookie: newcomerCookie },
      })

      expect(cached).toEqual(first)
      expect(newcomerView.json<NetWorthLeaderboardResponse>().own).toBeNull()

      clock.advance(1)
      const fresh = await read()

      expect(fresh.computed_at).toBe(new Date(TEST_CLOCK_START.getTime() + CACHE_MS).toISOString())
      expect(fresh.player_count).toBe(3)
      expect(
        fresh.entries.find((entry) => entry.display_name === 'Twin A')?.net_worth_credits,
      ).toBe(5_000 + baseValue('metals'))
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
