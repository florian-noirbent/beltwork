import { constructionCost, type ResourceQuantities } from '@beltwork/domain'
import { db } from '../db/client.js'
import {
  accounts,
  players,
  stationBuildings,
  stationNetWorth,
  stations,
  tradeTripLines,
  tradeTrips,
} from '../db/schema.js'
import { insertBuilding, setStationInventory } from './stationFixtures.js'
import { TEST_CLOCK_START } from './testClock.js'
import { testGameCatalog } from './testGameConfig.js'

const HOUR_MS = 3_600_000

export function baseValue(resourceId: string): number {
  const resource = testGameCatalog.resourcesById.get(resourceId)
  if (!resource) {
    throw new Error(`the test config has no resource ${resourceId}`)
  }
  return resource.base_value_credits
}

/** At the base values of the test config, counted by hand. */
export function valueOf(quantities: ResourceQuantities): number {
  return Object.entries(quantities).reduce(
    (sum, [resourceId, units]) => sum + units * baseValue(resourceId),
    0,
  )
}

/** The construction costs of levels 1 to `level`, at the base values, counted by hand. */
export function buildingValue(buildingType: string, level: number): number {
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

export type TestHoldings = {
  readonly name: string
  readonly wallet?: number
  readonly transit?: number
  readonly inventory?: Readonly<Record<string, number>>
  /** At their built level. With a `job`, the building has paid the cost of the next level. */
  readonly buildings?: ReadonlyArray<{
    readonly type: string
    readonly level: number
    readonly job?: 'constructing' | 'upgrading'
  }>
  /**
   * Units bought at a hub (`purchase`, the default) or sold to it (`sale`, whose proceeds are in
   * transit, so they must not count again).
   */
  readonly bought?: ReadonlyArray<{
    readonly phase: 'outbound' | 'returning' | 'completed'
    readonly resourceId: string
    readonly quantity: number
    readonly side?: 'purchase' | 'sale'
  }>
}

/** As rows: nothing is settled, the ledger is not used and no net worth is stored. */
export async function insertHoldings(
  holdings: TestHoldings,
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

/**
 * With a given player id and a stored net worth in credits, so that a test of the board chooses the
 * order of the rows.
 */
export async function insertStoredStanding(standing: {
  readonly playerId: string
  readonly name: string
  readonly credits: number
  readonly inventoryCredits?: number
  readonly moonReputation?: number
}): Promise<string> {
  await db
    .insert(players)
    .values({ id: standing.playerId, displayName: standing.name, authType: 'guest' })
  const [station] = await db
    .insert(stations)
    .values({ playerId: standing.playerId, x: 0, y: 0, lastSimulatedAt: TEST_CLOCK_START })
    .returning({ id: stations.id })
  if (!station) {
    throw new Error('no station inserted')
  }
  const inventoryCredits = standing.inventoryCredits ?? 0
  await db.insert(stationNetWorth).values({
    stationId: station.id,
    playerId: standing.playerId,
    netWorth: standing.credits + inventoryCredits,
    credits: standing.credits,
    inventoryCredits,
    freighterCargoCredits: 0,
    buildingsCredits: 0,
    moonReputation: standing.moonReputation ?? 0,
    reputationScore:
      (standing.moonReputation ?? 0) * testGameCatalog.config.contracts.reputation.score_per_point,
    updatedAt: TEST_CLOCK_START,
  })
  return station.id
}
