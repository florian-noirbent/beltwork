import { consumeCheckedStock, MILLIONTHS_PER_UNIT, type Quantity } from '../quantity.js'
import type { FloorInventory } from './floor-inventory.js'
import type { StationRules } from './rules.js'
import type { StationState } from './state.js'
import { burnRates, isDry, nextConsumptionChangeAt } from './water.js'

/** A resource that the station burns. */
interface BurnedResource {
  readonly resourceKey: string
  readonly resource: number
  /** Millionths of a unit per millisecond, at least 1. */
  readonly rate: number
}

/**
 * The continuous consumption of a `FactoryFloor` (ADR-0007, section 6): the counterpart of
 * `burnFor` and `nextConsumptionChangeAt` (`water.ts`) on a `FloorInventory`. The rates depend only
 * on the buildings, which no factory step changes.
 */
export class FloorBurn {
  readonly burned: readonly BurnedResource[]
  private readonly state: StationState
  private readonly rules: StationRules
  private readonly inventory: FloorInventory
  /** Whether each resource is burned, by resource index. */
  private readonly isBurned: boolean[] = []
  /** Consumption remainder in millionths of a unit, by resource index. */
  private readonly remainders: number[] = []
  private changed = false
  private at: number
  /**
   * The cached answer of `nextChangeAt`, or `undefined` once an amount changed in a way that can
   * move it. Burning does not: the dry and fits instants stay where they are while the fuel burns
   * down towards them.
   */
  private nextChange: number | null | undefined = undefined

  constructor(state: StationState, rules: StationRules, inventory: FloorInventory) {
    this.state = state
    this.rules = rules
    this.inventory = inventory
    this.at = state.lastSimulatedAt
    this.burned = [...burnRates(state.buildings, rules.consumption)].map(([resourceKey, rate]) => {
      const resource = inventory.indexOf(resourceKey)
      this.isBurned[resource] = true
      this.remainders[resource] = state.consumptionRemainders.get(resourceKey) ?? 0
      return { resourceKey, resource, rate }
    })
  }

  /** The instant the station has burned to. */
  instant(): number {
    return this.at
  }

  isDry(resource: number): boolean {
    return isDry(this.inventory.amountOf(resource), this.remainders[resource] ?? 0)
  }

  /** Whether none of some resources is dry (ADR-0007, section 6). */
  areSupplied(resources: readonly number[]): boolean {
    for (const resource of resources) {
      if (this.isDry(resource)) {
        return false
      }
    }
    return true
  }

  /**
   * Adds units to the inventory, or takes them when `amount` is negative, outside the burn.
   *
   * @returns Whether a burned resource ran out or came back.
   */
  add(resource: number, amount: number): boolean {
    const { inventory } = this
    const burned = this.isBurned[resource] === true
    const wasDry = burned && this.isDry(resource)
    const wasOverCapacity = inventory.isOverCapacity()
    inventory.add(resource, amount)
    if (burned || wasOverCapacity || inventory.isOverCapacity()) {
      this.nextChange = undefined
    }
    return burned && this.isDry(resource) !== wasDry
  }

  /**
   * Burns from the floor's instant to `at`.
   *
   * @returns Whether a resource ran out.
   */
  burnTo(at: number): boolean {
    const elapsed = at - this.at
    if (elapsed <= 0) {
      return false
    }
    this.at = at
    let ranOut = false
    for (const { resource, rate } of this.burned) {
      if (this.isDry(resource)) {
        continue
      }
      const amount = this.inventory.amountOf(resource)
      const remainderMillionths = this.remainders[resource] ?? 0
      // The floor holds only valid amounts and remainders, so the burn needs no checks.
      const after = consumeCheckedStock(
        { amount: amount as Quantity, remainderMillionths },
        rate,
        elapsed,
      )
      this.inventory.add(resource, after.amount - amount)
      if (after.remainderMillionths !== remainderMillionths) {
        this.remainders[resource] = after.remainderMillionths
        this.changed = true
      }
      ranOut ||= this.isDry(resource)
    }
    return ranOut
  }

  /** `nextConsumptionChangeAt` of the floor's amounts. */
  nextChangeAt(): number | null {
    if (this.nextChange === undefined) {
      this.nextChange = this.computeNextChangeAt()
    }
    return this.nextChange
  }

  /**
   * The dry instant in plain numbers, since the fast path asks for it after nearly every cycle end
   * and the `bigint` of `nextConsumptionChangeAt` would dominate its cost. That function answers
   * the rare rest: a station over capacity, where no cycle starts, and values beyond the safe
   * integer range.
   */
  private computeNextChangeAt(): number | null {
    if (this.inventory.isOverCapacity()) {
      return this.exactNextChangeAt()
    }
    let earliest: number | null = null
    for (const { resource, rate } of this.burned) {
      const fuel =
        this.inventory.amountOf(resource) * MILLIONTHS_PER_UNIT + (this.remainders[resource] ?? 0)
      if (fuel <= 0) {
        continue
      }
      // `ceil(fuel / rate)` through the exact remainder: the plain division can round.
      const rest = fuel % rate
      const at = this.at + (fuel - rest) / rate + (rest === 0 ? 0 : 1)
      if (!Number.isSafeInteger(fuel) || !Number.isSafeInteger(at)) {
        return this.exactNextChangeAt()
      }
      if (earliest === null || at < earliest) {
        earliest = at
      }
    }
    return earliest
  }

  private exactNextChangeAt(): number | null {
    return nextConsumptionChangeAt(
      {
        ...this.state,
        lastSimulatedAt: this.at,
        inventory: this.inventory.uncheckedInventory(),
        consumptionRemainders: this.toRemainders(),
      },
      this.rules,
    )
  }

  hasChanged(): boolean {
    return this.changed
  }

  /**
   * The consumption remainders without zero entries. The remainder of a resource that nothing burns
   * now stays as the state holds it, as `burnFor` leaves it.
   */
  toRemainders(): Map<string, number> {
    const remainders = new Map(this.state.consumptionRemainders)
    for (const { resourceKey, resource } of this.burned) {
      const remainder = this.remainders[resource] ?? 0
      if (remainder === 0) {
        remainders.delete(resourceKey)
      } else {
        remainders.set(resourceKey, remainder)
      }
    }
    return remainders
  }
}
