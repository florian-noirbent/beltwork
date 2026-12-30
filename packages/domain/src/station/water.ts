import {
  consumeContinuously,
  MILLIONTHS_PER_UNIT,
  ZERO_QUANTITY,
  type Quantity,
} from '../quantity.js'
import type { StationRules } from './rules.js'
import { driftConsumption } from './drift.js'
import type { ConsumptionRemainders, StationInventory, StationState } from './state.js'
import { storageCapacityCm3, unitVolumeCm3, type StorageRules } from './storage.js'

export interface ConsumptionRate {
  readonly resourceKey: string
  /** The config rate in thousandths of a unit per second. At least 1. */
  readonly millionthsPerMs: number
}

/** By building type. A type without an entry burns nothing. */
export type ConsumptionRules = ReadonlyMap<string, readonly ConsumptionRate[]>

export type FuelHolder = {
  readonly inventory: StationInventory
  readonly consumptionRemainders: ConsumptionRemainders
}

const MILLIONTHS = BigInt(MILLIONTHS_PER_UNIT)

/**
 * Config refuses a rate that is not a whole number of thousandths, so the rounding only removes the
 * binary error.
 */
export function consumptionRateMillionthsPerMs(unitsPerSecond: number): number {
  // 1 000 000 millionths per unit, 1000 ms per second.
  return Math.round(unitsPerSecond * 1000)
}

/**
 * A building under construction burns nothing. A rate does not depend on the level.
 *
 * A course burns too, also while the station waits for supplies: a resource that ran out then counts
 * as dry, and the first unit that comes in is burned by a station that moves again (`stationDriftTerm`).
 */
export function burnRates(
  station: Pick<StationState, 'buildings' | 'course'>,
  rules: Pick<StationRules, 'consumption' | 'thrusters'>,
): Map<string, number> {
  const rates = new Map<string, number>()
  const add = ({ resourceKey, millionthsPerMs }: ConsumptionRate) =>
    rates.set(resourceKey, (rates.get(resourceKey) ?? 0) + millionthsPerMs)
  for (const building of station.buildings) {
    if (building.level >= 1) {
      rules.consumption.get(building.buildingType)?.forEach(add)
    }
  }
  if (station.course !== null) {
    driftConsumption(station.course.speedUnitsPerHour, rules.thrusters).forEach(add)
  }
  return rates
}

/** The amount and the consumption remainder together, in millionths of a unit. */
export function fuelMillionths(station: FuelHolder, resourceKey: string): bigint {
  return (
    BigInt(station.inventory.get(resourceKey) ?? 0) * MILLIONTHS +
    BigInt(station.consumptionRemainders.get(resourceKey) ?? 0)
  )
}

export function isDry(amount: number, remainderMillionths: number): boolean {
  return amount === 0 && remainderMillionths === 0
}

/** None of the resources it consumes is dry (ADR-0007, section 6). */
export function isBuildingSupplied(
  station: FuelHolder,
  buildingType: string,
  consumption: ConsumptionRules,
): boolean {
  return areSupplied(station, consumption.get(buildingType) ?? [])
}

/** None of the resources is dry. */
export function areSupplied(
  station: FuelHolder,
  resources: readonly { readonly resourceKey: string }[],
): boolean {
  return resources.every(
    ({ resourceKey }) =>
      !isDry(
        station.inventory.get(resourceKey) ?? 0,
        station.consumptionRemainders.get(resourceKey) ?? 0,
      ),
  )
}

/**
 * Burns every resource of a station for a time in which its buildings do not change (ADR-0007,
 * section 6). Burning over `t1` and then `t2` equals burning over `t1 + t2`.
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
  for (const [resourceKey, rate] of burnRates(station, rules)) {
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

export interface BurningStock {
  /** In millionths of a unit. */
  readonly fuel: bigint
  /** In millionths of a unit per millisecond, at least 1. */
  readonly rate: number
  readonly volumeCm3: number
}

function ceilDivide(numerator: bigint, denominator: bigint): bigint {
  return (numerator + denominator - 1n) / denominator
}

/** `null` when the instant would leave the safe integer range. */
function instantAfter(from: number, offsetMs: bigint | null): number | null {
  if (offsetMs === null) {
    return null
  }
  const at = BigInt(from) + offsetMs
  return at <= BigInt(Number.MAX_SAFE_INTEGER) ? Number(at) : null
}

/** `min(ceil(F / B))` over the stocks that have fuel (ADR-0007, section 6). */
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

function unitsAfter(stock: BurningStock, elapsedMs: bigint): bigint {
  const left = stock.fuel - BigInt(stock.rate) * elapsedMs
  return left <= 0n ? 0n : left / MILLIONTHS
}

/** The use in cm3 at the instant of the stocks' fuel. */
function useOf(stocks: readonly BurningStock[], restCm3: bigint): bigint {
  return stocks.reduce(
    (use, stock) => use + unitsAfter(stock, 0n) * BigInt(stock.volumeCm3),
    restCm3,
  )
}

/**
 * The first millisecond at which burning brings an over-capacity station to capacity (ADR-0007,
 * section 8):
 *
 * ```text
 * restUse + sum(floor(max(0, F - B * t) / 1 000 000) * volume) <= capacity
 * ```
 *
 * The use only falls with `t`, so a binary search finds it for any number of burning resources.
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

interface StationBurningStock extends BurningStock {
  readonly resourceKey: string
}

function burningStocks(station: StationState, rules: StationRules): StationBurningStock[] {
  return [...burnRates(station, rules)].map(([resourceKey, rate]) => ({
    resourceKey,
    fuel: fuelMillionths(station, resourceKey),
    rate,
    volumeCm3: unitVolumeCm3(resourceKey, rules.storage),
  }))
}

/** A `bigint`, so that it is exact for any amounts. */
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
 * The earlier of the dry instant (`dryAfterMs`) and, while the station is over capacity, the fits
 * instant (`fitsAfterMs`).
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

/** `null` too when no settle can reach the instant. */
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

export interface BurnedResource {
  readonly resourceKey: string
  readonly millionthsPerMs: number
  readonly dry: boolean
  /** At the current burn, if nothing else takes or adds the resource. `null` while it is dry. */
  readonly dryAt: number | null
}

/** In resource key order. */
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
