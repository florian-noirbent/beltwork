import type { BuildingStatus } from '../construction/queue.js'
import {
  constructionCost,
  type ConstructionCurve,
  type ResourceQuantities,
} from '../construction/level-cost.js'
import { isDeliveryTrip } from '../hub/trip.js'
import { stationBuildingStatus, type StationState } from '../station/state.js'

/**
 * The values a net worth is counted at (ADR-0012, section 2): config values only, never a hub
 * price, so that no trade can move a rank by moving a price.
 */
export interface NetWorthValuation {
  /**
   * The `base_value_credits` of each resource of `resources.json`, whole credits. A resource that is
   * not in it, such as one removed from the config, is worth nothing.
   */
  readonly resourceValues: ReadonlyMap<string, number>
  /** The cost curve of each building of `buildings.json`. A building not in it is worth nothing. */
  readonly buildingCurves: ReadonlyMap<string, ConstructionCurve>
}

/** One building of a station, as stored. */
export interface NetWorthBuilding {
  /** Building id in `buildings.json`. */
  readonly buildingType: string
  /** Built level: 0 while the building is under construction. */
  readonly level: number
  readonly status: BuildingStatus
}

/** What one player holds, as stored at the last settlement of their station. */
export interface NetWorthHoldings {
  /** Balance of the wallet account, whole credits. */
  readonly walletCredits: number
  /** Balance of the transit account: what a commit credited and an arrival has not released yet. */
  readonly transitCredits: number
  /** Units by resource id in the station inventory. */
  readonly inventory: ResourceQuantities
  /** Units by resource id bought at a hub and on a freighter that is not home yet. */
  readonly freighterCargo: ResourceQuantities
  readonly buildings: readonly NetWorthBuilding[]
}

/**
 * What a station holds, in the form `netWorthCalculator` counts (ADR-0012, section 2): the
 * balances, the inventory, the goods bought at a hub on every freighter that is not home yet, and
 * the buildings with their status. A trip the state still carries in phase `completed` (one that a
 * settle completed and has not saved yet) has put its goods in the inventory, so its lines are not
 * counted on a freighter. Sale and delivery lines are not goods on a freighter: they left the
 * inventory for credits, which the balances hold.
 *
 * It reads only the aggregate, so the settle counts a station's net worth from the state it saves,
 * and gives what a read of the same rows as stored gives.
 *
 * @param state A station.
 * @returns Its holdings.
 */
export function stationNetWorthHoldings(state: StationState): NetWorthHoldings {
  const freighterCargo: Record<string, number> = {}
  for (const trip of state.tradeTrips) {
    if (trip.phase === 'completed' || isDeliveryTrip(trip)) {
      continue
    }
    for (const line of trip.lines) {
      if (line.side === 'purchase') {
        freighterCargo[line.resourceId] = (freighterCargo[line.resourceId] ?? 0) + line.quantity
      }
    }
  }
  return {
    walletCredits: state.walletCredits,
    transitCredits: state.transitCredits,
    inventory: Object.fromEntries(state.inventory),
    freighterCargo,
    buildings: state.buildings.map((building) => ({
      buildingType: building.buildingType,
      level: building.level,
      status: stationBuildingStatus(building),
    })),
  }
}

/** A net worth and its parts, in whole credits. `totalCredits` is the sum of the four parts. */
export interface NetWorth {
  /** The wallet and the transit account. */
  readonly credits: number
  /** The inventory at the base values. */
  readonly inventoryCredits: number
  /** The goods on freighters at the base values. */
  readonly freighterCargoCredits: number
  /** Every level of every building, at the base values of its construction cost. */
  readonly buildingsCredits: number
  readonly totalCredits: number
}

/** Adds whole credits, saturating at `Number.MAX_SAFE_INTEGER` so that a sum stays exact. */
function addCredits(one: number, other: number): number {
  return Math.min(one + other, Number.MAX_SAFE_INTEGER)
}

/**
 * Values whole units at the base values: the sum of units times value, saturating like
 * {@link addCredits}. A product below `2^53` of two whole numbers is exact in floating point, and a
 * larger one is replaced by the bound.
 */
function valueOfQuantities(
  quantities: ResourceQuantities,
  values: ReadonlyMap<string, number>,
): number {
  let total = 0
  for (const [resourceId, units] of Object.entries(quantities)) {
    const product = units * (values.get(resourceId) ?? 0)
    total = addCredits(total, Math.min(product, Number.MAX_SAFE_INTEGER))
  }
  return total
}

/**
 * The level whose cost a building has paid: its built level when idle, and the level it is
 * constructing or upgrading to otherwise, since the cost of a construction or an upgrade leaves the
 * inventory when it starts (ADR-0005) and a cancel gives all of it back.
 *
 * @param building The building.
 * @returns A whole number of at least 0.
 */
export function paidBuildingLevel(building: NetWorthBuilding): number {
  return building.status === 'idle' ? building.level : building.level + 1
}

/**
 * Builds the function that counts the net worth of a player (ADR-0012, section 2):
 *
 * - the credits of the wallet and of the transit account, so a sale or a delivery whose freighter
 *   has not arrived counts at what the commit fixed;
 * - every unit of the inventory and every unit bought at a hub that is still on its freighter, at
 *   the `base_value_credits` of its resource;
 * - for every building, the construction costs of all levels from 1 up to the level it has paid
 *   ({@link paidBuildingLevel}), each resource at its `base_value_credits`.
 *
 * Hub prices are not used. Every part is a whole number of credits, and every sum saturates at
 * `Number.MAX_SAFE_INTEGER`, a value no player reaches in play. The value of each building level is
 * computed once per calculator and kept, since every station has the same few buildings.
 *
 * @example
 * // Storage level 2 at 100 credits a metal and 120 a carbon material: level 1 costs 50 metals and
 * // 25 carbon, level 2 costs 78 and 39, so it counts 128 * 100 + 64 * 120 = 20 480 credits.
 *
 * @param valuation The base values and the building cost curves.
 * @returns A pure function of the holdings.
 */
export function netWorthCalculator(
  valuation: NetWorthValuation,
): (holdings: NetWorthHoldings) => NetWorth {
  const levelValues = new Map<string, number[]>()

  /** The value of the costs of levels 1 to `level`; `values[n]` holds that of levels 1 to n. */
  function buildingValue(buildingType: string, level: number): number {
    const curve = valuation.buildingCurves.get(buildingType)
    if (curve === undefined || level < 1) {
      return 0
    }
    let values = levelValues.get(buildingType)
    if (values === undefined) {
      values = [0]
      levelValues.set(buildingType, values)
    }
    for (let next = values.length; next <= level; next += 1) {
      const levelCost = valueOfQuantities(constructionCost(curve, next), valuation.resourceValues)
      values.push(addCredits(values[next - 1] ?? 0, levelCost))
    }
    return values[level] ?? 0
  }

  return (holdings) => {
    const credits = addCredits(holdings.walletCredits, holdings.transitCredits)
    const inventoryCredits = valueOfQuantities(holdings.inventory, valuation.resourceValues)
    const freighterCargoCredits = valueOfQuantities(
      holdings.freighterCargo,
      valuation.resourceValues,
    )
    const buildingsCredits = holdings.buildings.reduce(
      (sum, building) =>
        addCredits(sum, buildingValue(building.buildingType, paidBuildingLevel(building))),
      0,
    )
    return {
      credits,
      inventoryCredits,
      freighterCargoCredits,
      buildingsCredits,
      totalCredits: [inventoryCredits, freighterCargoCredits, buildingsCredits].reduce(
        addCredits,
        credits,
      ),
    }
  }
}

/** One player on the net worth leaderboard, before ranking. */
export interface NetWorthStanding {
  readonly playerId: string
  /** Whole credits, at least 0. */
  readonly totalCredits: number
}

/** A standing with its rank, from 1. */
export type RankedNetWorth<T extends NetWorthStanding> = T & { readonly rank: number }

/**
 * Ranks players by net worth (ADR-0012, section 3): a larger net worth ranks higher, and players
 * with the same net worth share a rank, the next rank skipping as many places ("1, 2, 2, 4"). New
 * players who have done nothing yet hold the same net worth, and no order among them would mean
 * anything. Within a shared rank the list is ordered by player id, in code unit order, so the
 * order of the result does not depend on the input order.
 *
 * @param standings One standing per player.
 * @returns A new array, in rank order.
 */
export function rankNetWorths<T extends NetWorthStanding>(
  standings: readonly T[],
): RankedNetWorth<T>[] {
  const sorted = [...standings].sort(
    (one, other) =>
      other.totalCredits - one.totalCredits || compareCodeUnits(one.playerId, other.playerId),
  )
  let rank = 0
  return sorted.map((standing, index) => {
    if (index === 0 || standing.totalCredits !== sorted[index - 1]?.totalCredits) {
      rank = index + 1
    }
    return { ...standing, rank }
  })
}

function compareCodeUnits(one: string, other: string): number {
  if (one === other) {
    return 0
  }
  return one < other ? -1 : 1
}
