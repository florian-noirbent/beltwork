import type { BuildingStatus } from '../construction/queue.js'
import {
  constructionCost,
  type ConstructionCurve,
  type ResourceQuantities,
} from '../construction/level-cost.js'
import { isDeliveryTrip } from '../hub/trip.js'
import { stationBuildingStatus, type StationState } from '../station/state.js'

export interface NetWorthValuation {
  /** A resource that is not in it is worth nothing. */
  readonly resourceValues: ReadonlyMap<string, number>
  /** A building that is not in it is worth nothing. */
  readonly buildingCurves: ReadonlyMap<string, ConstructionCurve>
}

interface NetWorthBuilding {
  readonly buildingType: string
  /** 0 while under construction. */
  readonly level: number
  readonly status: BuildingStatus
}

export interface NetWorthHoldings {
  readonly walletCredits: number
  readonly transitCredits: number
  readonly inventory: ResourceQuantities
  readonly freighterCargo: ResourceQuantities
  readonly buildings: readonly NetWorthBuilding[]
  /** The levels that wait in the construction queue, already paid for. */
  readonly waitingBuilds: readonly { readonly buildingType: string; readonly level: number }[]
}

/**
 * A trip that the settle completed and has not saved yet already has its goods in the inventory.
 * Sale and delivery lines are held as credits, not as goods.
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
    waitingBuilds: state.waitingBuilds.map(({ buildingType, level }) => ({ buildingType, level })),
  }
}

export interface NetWorth {
  readonly credits: number
  readonly inventoryCredits: number
  readonly freighterCargoCredits: number
  readonly buildingsCredits: number
  readonly totalCredits: number
}

/** Saturates at `Number.MAX_SAFE_INTEGER`, so that a sum stays exact. */
function addCredits(one: number, other: number): number {
  return Math.min(one + other, Number.MAX_SAFE_INTEGER)
}

/**
 * A product below `2^53` of two whole numbers is exact, and a larger one is replaced by the bound.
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
 * The level it is being built or upgraded to counts, since its cost left the inventory at the
 * start.
 */
export function paidBuildingLevel(building: NetWorthBuilding): number {
  return building.status === 'idle' ? building.level : building.level + 1
}

/**
 * Counts net worth at the base values of the config (ADR-0012, section 2): the credits, the
 * inventory, the goods on freighters and the construction cost of every building level paid. Hub
 * prices are not used, so no trade can move a rank by moving a price.
 */
export function netWorthCalculator(
  valuation: NetWorthValuation,
): (holdings: NetWorthHoldings) => NetWorth {
  const levelValues = new Map<string, number[]>()

  function levelValue(curve: ConstructionCurve, level: number): number {
    return valueOfQuantities(constructionCost(curve, level), valuation.resourceValues)
  }

  function waitingBuildValue({
    buildingType,
    level,
  }: NetWorthHoldings['waitingBuilds'][number]): number {
    const curve = valuation.buildingCurves.get(buildingType)
    return curve === undefined ? 0 : levelValue(curve, level)
  }

  /** `values[n]` holds the value of levels 1 to n. */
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
      values.push(addCredits(values[next - 1] ?? 0, levelValue(curve, next)))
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
    const buildingsCredits = [
      ...holdings.buildings.map((building) =>
        buildingValue(building.buildingType, paidBuildingLevel(building)),
      ),
      ...holdings.waitingBuilds.map(waitingBuildValue),
    ].reduce(addCredits, 0)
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

interface NetWorthStanding {
  readonly playerId: string
  readonly totalCredits: number
}

/** From 1. */
type RankedNetWorth<T extends NetWorthStanding> = T & { readonly rank: number }

/**
 * Equal net worths share a rank ("1, 2, 2, 4"). Within a rank the order is by player id (ADR-0012,
 * section 3).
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
