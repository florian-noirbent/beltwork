import {
  consumeContinuously,
  MILLIONTHS_PER_UNIT,
  ZERO_QUANTITY,
  type Quantity,
} from '../quantity.js'
import type { StationRules } from './rules.js'
import type {
  ConsumptionRemainders,
  StationBuildingState,
  StationInventory,
  StationState,
} from './state.js'
import { storageCapacityCm3, unitVolumeCm3, type StorageRules } from './storage.js'

/**
 * Continuous consumption (ADR-0007, section 6). Every built building with
 * `operational_rules.consumes_per_sec` burns those resources at a constant rate, whatever its
 * load. Today that is water, in the reactor and in life support. For each burned resource the
 * station holds whole units in its inventory and a remainder in millionths of a unit, which make
 * its fuel `amount * 1 000 000 + remainder`. Everything here is integer arithmetic on that pair, on
 * `bigint` where a product can leave the safe integer range, so a burn is exact and the same
 * however an interval is split.
 */

/** One resource that a building burns, at a whole number of millionths of a unit per millisecond. */
export interface ConsumptionRate {
  /** Resource id in `resources.json`. */
  readonly resourceKey: string
  /**
   * Millionths of a unit per millisecond, a whole number of at least 1: the config rate in
   * thousandths of a unit per second (`MILLIONTHS_PER_UNIT`).
   */
  readonly millionthsPerMs: number
}

/**
 * What each building type burns, by building type: its `operational_rules.consumes_per_sec`. A
 * building type without an entry burns nothing.
 */
export type ConsumptionRules = ReadonlyMap<string, readonly ConsumptionRate[]>

/** The part of a station that consumption reads and changes. */
export type FuelHolder = {
  readonly inventory: StationInventory
  readonly consumptionRemainders: ConsumptionRemainders
}

const MILLIONTHS = BigInt(MILLIONTHS_PER_UNIT)

/**
 * The rate of a config value of units per second, in millionths of a unit per millisecond. Config
 * refuses a rate that is not a whole number of thousandths, so the rounding only removes the binary
 * error of the decimal value.
 *
 * @example
 * consumptionRateMillionthsPerMs(0.05) // 50
 *
 * @param unitsPerSecond A rate of `operational_rules.consumes_per_sec`.
 * @returns Whole millionths of a unit per millisecond.
 */
export function consumptionRateMillionthsPerMs(unitsPerSecond: number): number {
  // Units per second times 1 000 000 millionths per unit, divided by 1 000 ms per second.
  return Math.round(unitsPerSecond * 1000)
}

/**
 * The total burn rate of each resource on a station: the sum of the rates of every building that
 * burns it. A building under construction (level 0) burns nothing (ADR-0007, section 2), and a
 * building whose upgrade is running burns as before, since a rate does not depend on the level.
 *
 * @example
 * // A reactor (water 0.05 per second) and life support (water 0.03 per second).
 * burnRates(station.buildings, rules.consumption) // Map { 'water' => 80 }
 *
 * @param buildings The station's buildings.
 * @param consumption The consumption rules.
 * @returns Millionths of a unit per millisecond, by resource key. Only resources that something
 *   burns have an entry.
 */
export function burnRates(
  buildings: readonly StationBuildingState[],
  consumption: ConsumptionRules,
): Map<string, number> {
  const rates = new Map<string, number>()
  for (const building of buildings) {
    if (building.level < 1) {
      continue
    }
    for (const rate of consumption.get(building.buildingType) ?? []) {
      rates.set(rate.resourceKey, (rates.get(rate.resourceKey) ?? 0) + rate.millionthsPerMs)
    }
  }
  return rates
}

/**
 * The fuel of a resource: what the station holds of it in millionths of a unit, its amount and its
 * consumption remainder together.
 *
 * @example
 * // 66 water and a remainder of 390 160 millionths.
 * fuelMillionths(station, 'water') // 66_390_160n
 *
 * @param station The station, or any value with its inventory and remainders.
 * @param resourceKey Resource id.
 * @returns Millionths of a unit.
 */
export function fuelMillionths(station: FuelHolder, resourceKey: string): bigint {
  return (
    BigInt(station.inventory.get(resourceKey) ?? 0) * MILLIONTHS +
    BigInt(station.consumptionRemainders.get(resourceKey) ?? 0)
  )
}

/**
 * Whether a resource is dry (ADR-0007, section 6): its fuel is zero, so the station holds no whole
 * unit and no consumption remainder of it.
 *
 * @param amount Whole units held.
 * @param remainderMillionths Consumption remainder, in millionths of a unit.
 * @returns `true` while there is nothing to burn.
 */
export function isDry(amount: number, remainderMillionths: number): boolean {
  return amount === 0 && remainderMillionths === 0
}

/**
 * Whether a building is supplied (ADR-0007, section 6): none of the resources it consumes is dry,
 * that is, has a fuel of zero. A building that consumes nothing is always supplied.
 *
 * @param station The station, or any value with its inventory and remainders.
 * @param buildingType The building's type.
 * @param consumption The consumption rules.
 * @returns `true` while the building has every resource it burns.
 */
export function isBuildingSupplied(
  station: FuelHolder,
  buildingType: string,
  consumption: ConsumptionRules,
): boolean {
  return (consumption.get(buildingType) ?? []).every(
    ({ resourceKey }) =>
      !isDry(
        station.inventory.get(resourceKey) ?? 0,
        station.consumptionRemainders.get(resourceKey) ?? 0,
      ),
  )
}

/**
 * Burns every resource of a station for a time in which its buildings do not change, at the rates
 * of `burnRates` (ADR-0007, section 6), with `consumeContinuously`: a resource loses
 * `min(fuel, rate * elapsedMs)` millionths, and a unit leaves the inventory at the first millisecond
 * in which it starts to burn. A dry resource burns nothing. Burning over `t1` and then over `t2`
 * gives the state that burning over `t1 + t2` gives.
 *
 * @example
 * // 100 water, no remainder, a reactor and life support, 420 123 ms.
 * burnFor(station, 420_123, rules) // 66 water and a remainder of 390 160 millionths
 *
 * @param station The station.
 * @param elapsedMs Whole milliseconds of at least 0.
 * @param rules The station rules.
 * @returns The station after the burn, `station` itself when nothing burned. `lastSimulatedAt` is
 *   left as it is.
 */
export function burnFor(
  station: StationState,
  elapsedMs: number,
  rules: StationRules,
): StationState {
  if (elapsedMs <= 0) {
    return station
  }
  let inventory: Map<string, Quantity> | null = null
  let remainders: Map<string, number> | null = null
  for (const [resourceKey, rate] of burnRates(station.buildings, rules.consumption)) {
    const amount = station.inventory.get(resourceKey) ?? ZERO_QUANTITY
    const remainderMillionths = station.consumptionRemainders.get(resourceKey) ?? 0
    if (isDry(amount, remainderMillionths)) {
      continue
    }
    const after = consumeContinuously({ amount, remainderMillionths }, rate, elapsedMs)
    inventory ??= new Map(station.inventory)
    remainders ??= new Map(station.consumptionRemainders)
    inventory.set(resourceKey, after.amount)
    if (after.remainderMillionths === 0) {
      remainders.delete(resourceKey)
    } else {
      remainders.set(resourceKey, after.remainderMillionths)
    }
  }
  return inventory === null || remainders === null
    ? station
    : { ...station, inventory, consumptionRemainders: remainders }
}

/** A resource that burns, as the instants of consumption read it. */
export interface BurningStock {
  /** Its fuel, in millionths of a unit (`fuelMillionths`). */
  readonly fuel: bigint
  /** Its total burn rate, in millionths of a unit per millisecond, at least 1. */
  readonly rate: number
  /** The volume of one unit in whole cm3 (`unitVolumeCm3`). */
  readonly volumeCm3: number
}

/** `ceil(numerator / denominator)` for a numerator of at least 0 and a positive denominator. */
function ceilDivide(numerator: bigint, denominator: bigint): bigint {
  return (numerator + denominator - 1n) / denominator
}

/** An offset from an instant, or `null` when the instant would leave the safe integer range. */
function instantAfter(from: number, offsetMs: bigint | null): number | null {
  if (offsetMs === null) {
    return null
  }
  const at = BigInt(from) + offsetMs
  return at <= BigInt(Number.MAX_SAFE_INTEGER) ? Number(at) : null
}

/**
 * The time after which the first of some burning resources runs dry: `min(ceil(F / B))` over the
 * stocks that have fuel (ADR-0007, section 6). A stock without fuel is dry already and does not
 * count.
 *
 * @param stocks Resources that burn.
 * @returns Whole milliseconds of at least 1, or `null` when no stock has fuel.
 */
export function dryAfterMs(stocks: readonly BurningStock[]): bigint | null {
  let earliest: bigint | null = null
  for (const stock of stocks) {
    if (stock.fuel <= 0n) {
      continue
    }
    const after = ceilDivide(stock.fuel, BigInt(stock.rate))
    if (earliest === null || after < earliest) {
      earliest = after
    }
  }
  return earliest
}

/** The whole units a stock holds after burning for `elapsedMs`. */
function unitsAfter(stock: BurningStock, elapsedMs: bigint): bigint {
  const left = stock.fuel - BigInt(stock.rate) * elapsedMs
  return left <= 0n ? 0n : left / MILLIONTHS
}

/**
 * The use in cm3 of burning stocks and of everything else, at the instant of their fuel: each stock
 * counts its whole units, `floor(F / 1 000 000)`.
 *
 * @param stocks Resources that burn.
 * @param restCm3 The use of everything else, in cm3.
 * @returns Cubic centimetres.
 */
export function useOf(stocks: readonly BurningStock[], restCm3: bigint): bigint {
  return stocks.reduce(
    (use, stock) => use + unitsAfter(stock, 0n) * BigInt(stock.volumeCm3),
    restCm3,
  )
}

/**
 * The time after which burning brings an over-capacity station to capacity or below (ADR-0007,
 * section 8): the first millisecond at which
 *
 * ```text
 * restUse + sum(floor(max(0, F - B * t) / 1 000 000) * volume) <= capacity
 * ```
 *
 * over the burning stocks. The use only falls with `t`, so the instant is found by a binary search
 * over the time until every stock is dry. With one burning resource it is the closed formula of
 * ADR-0007, section 8, `floor((F - (W_max + 1) * 1 000 000) / B) + 1` with
 * `W_max = floor((capacity - restUse) / volume)`; with several it is the search that the record
 * asks for, since they bring the use down together.
 *
 * @param stocks Resources that burn, with a rate of at least 1 each.
 * @param restCm3 The use of everything else the inventory holds, in cm3.
 * @param capacityCm3 The capacity in whole cm3.
 * @returns Whole milliseconds of at least 1, or `null` when burning alone never brings the station
 *   to capacity. The caller asks only for a station that is over capacity now.
 */
export function fitsAfterMs(
  stocks: readonly BurningStock[],
  restCm3: bigint,
  capacityCm3: number,
): bigint | null {
  const capacity = BigInt(capacityCm3)
  const useAfter = (elapsedMs: bigint): bigint =>
    stocks.reduce(
      (use, stock) => use + unitsAfter(stock, elapsedMs) * BigInt(stock.volumeCm3),
      restCm3,
    )
  const allDry = stocks.reduce((latest, stock) => {
    const after = stock.fuel <= 0n ? 0n : ceilDivide(stock.fuel, BigInt(stock.rate))
    return after > latest ? after : latest
  }, 0n)
  if (useAfter(allDry) > capacity) {
    return null
  }
  // useAfter(low - 1) is over capacity and useAfter(high) is not, until they meet.
  let low = 1n
  let high = allDry
  while (low < high) {
    const middle = (low + high) / 2n
    if (useAfter(middle) <= capacity) {
      high = middle
    } else {
      low = middle + 1n
    }
  }
  return low
}

/** A resource of a station that burns now, with its key. */
interface StationBurningStock extends BurningStock {
  readonly resourceKey: string
}

/**
 * The stocks of a station that burn now: every resource with a burn rate.
 *
 * @param station The station.
 * @param rules The station rules.
 * @returns The stocks, dry ones included.
 */
function burningStocks(station: StationState, rules: StationRules): StationBurningStock[] {
  return [...burnRates(station.buildings, rules.consumption)].map(([resourceKey, rate]) => ({
    resourceKey,
    fuel: fuelMillionths(station, resourceKey),
    rate,
    volumeCm3: unitVolumeCm3(resourceKey, rules.storage),
  }))
}

/**
 * The use in cm3 of every resource of an inventory but the ones that burn, as a `bigint`, so that
 * it is exact for any amounts.
 */
function restUseCm3(
  inventory: StationInventory,
  burning: ReadonlySet<string>,
  storage: StorageRules,
): bigint {
  let use = 0n
  for (const [resourceKey, amount] of inventory) {
    if (!burning.has(resourceKey)) {
      use += BigInt(amount) * BigInt(unitVolumeCm3(resourceKey, storage))
    }
  }
  return use
}

/**
 * The time after which consumption next changes a station by itself (ADR-0007, section 9): the
 * first **dry instant** (`dryAfterMs`), at which a burned resource runs out and every building that
 * consumes it is no longer supplied, or, while the station is over capacity, the **fits instant**
 * (`fitsAfterMs`), at which burning brings it to capacity, so that a job blocked by `storage_full`
 * can start. The earlier of the two.
 *
 * @param stocks Resources that burn, with a rate of at least 1 each.
 * @param restCm3 The use of everything else the inventory holds, in cm3.
 * @param capacityCm3 The capacity in whole cm3.
 * @returns Whole milliseconds of at least 1, or `null` when no burning resource has fuel and the
 *   station is within capacity or cannot come back to it by burning.
 */
export function consumptionChangeAfterMs(
  stocks: readonly BurningStock[],
  restCm3: bigint,
  capacityCm3: number,
): bigint | null {
  const dry = dryAfterMs(stocks)
  const fits =
    useOf(stocks, restCm3) > BigInt(capacityCm3) ? fitsAfterMs(stocks, restCm3, capacityCm3) : null
  if (dry === null || fits === null) {
    return dry ?? fits
  }
  return dry < fits ? dry : fits
}

/**
 * The next instant at which consumption changes a station by itself: `consumptionChangeAfterMs`
 * from the station's `lastSimulatedAt`. Both instants depend only on the state, so they do not
 * depend on when the station is settled. An instant beyond `Number.MAX_SAFE_INTEGER`, which no
 * settle can reach, counts as none.
 *
 * @example
 * // 100 water, no remainder, a reactor and life support (80 millionths per ms), at 10:00:00.000.
 * nextConsumptionChangeAt(station, rules) // 10:20:50.000, 1 250 000 ms later
 *
 * @param station The station.
 * @param rules The station rules.
 * @returns An instant in whole milliseconds since the epoch, later than `lastSimulatedAt`, or
 *   `null` when consumption will not change the station.
 */
export function nextConsumptionChangeAt(station: StationState, rules: StationRules): number | null {
  const stocks = burningStocks(station, rules)
  if (stocks.length === 0) {
    return null
  }
  const rest = restUseCm3(
    station.inventory,
    new Set(stocks.map((stock) => stock.resourceKey)),
    rules.storage,
  )
  return instantAfter(
    station.lastSimulatedAt,
    consumptionChangeAfterMs(stocks, rest, storageCapacityCm3(station.buildings, rules.storage)),
  )
}

/** A resource that a station burns, as the station status shows it. */
export interface BurnedResource {
  /** Resource id in `resources.json`. */
  readonly resourceKey: string
  /** The total burn rate of the station's buildings, in millionths of a unit per millisecond. */
  readonly millionthsPerMs: number
  /** Whether its fuel is zero, so that its consumers are dry (ADR-0007, section 6). */
  readonly dry: boolean
  /**
   * The dry instant at the current burn, `lastSimulatedAt + ceil(F / B)`, in whole milliseconds
   * since the epoch, or `null` while it is dry or when the instant would leave the safe integer
   * range. It holds while nothing else takes or adds the resource: a factory input, a rig's cargo
   * or a purchase moves it.
   */
  readonly dryAt: number | null
}

/**
 * Every resource that a station burns, with its total rate, whether it is dry and its dry instant
 * (ADR-0007, section 6), in resource key order.
 *
 * @example
 * // 100 water, no remainder, a reactor and life support, at 10:00:00.000 (example 2 of ADR-0007).
 * burnedResources(station, rules)
 * // [{ resourceKey: 'water', millionthsPerMs: 80, dry: false, dryAt: 10:20:50.000 }]
 *
 * @param station The station.
 * @param rules The station rules.
 * @returns One entry per resource that a built building burns; none when nothing burns.
 */
export function burnedResources(station: StationState, rules: StationRules): BurnedResource[] {
  return burningStocks(station, rules)
    .sort((a, b) => (a.resourceKey < b.resourceKey ? -1 : a.resourceKey > b.resourceKey ? 1 : 0))
    .map((stock) => ({
      resourceKey: stock.resourceKey,
      millionthsPerMs: stock.rate,
      dry: stock.fuel <= 0n,
      dryAt: instantAfter(station.lastSimulatedAt, dryAfterMs([stock])),
    }))
}
