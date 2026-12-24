import { toQuantity, type Quantity } from '../quantity.js'
import type { StationState } from './state.js'
import { exceedsCapacity, storageCapacityCm3, unitVolumeCm3, type StorageRules } from './storage.js'

/**
 * The inventory of a `FactoryFloor`: amounts in an array indexed by resource, so that a run of
 * thousands of cycles does no map lookup, with the storage use of those amounts.
 */
export class FloorInventory {
  /** Storage capacity of the station. No factory step changes the levels it depends on. */
  private readonly capacityCm3: number
  private readonly storage: StorageRules
  private readonly resourceKeys: string[] = []
  private readonly indexByKey = new Map<string, number>()
  private readonly amounts: number[] = []
  private readonly volumesCm3: number[] = []
  /** The resources the station has a row for, in row order; `hasRow` answers the same by index. */
  private readonly rows: number[] = []
  private readonly hasRow: boolean[] = []
  /**
   * The storage use, kept at every change so that a check costs one comparison instead of the sum
   * of `exceedsCapacity`. `NaN` once it leaves the safe integer range, where it would be inexact;
   * `NaN` rather than `null` keeps the field a plain number.
   */
  private useCm3 = 0
  private changed = false

  constructor(state: StationState, storage: StorageRules) {
    this.storage = storage
    this.capacityCm3 = storageCapacityCm3(state.buildings, storage)
    for (const [resourceKey, amount] of state.inventory) {
      const resource = this.indexOf(resourceKey)
      this.addRow(resource)
      this.amounts[resource] = amount
      this.trackUse(resource, amount)
    }
  }

  /** The index of a resource, which it gets the first time it is asked for. */
  indexOf(resourceKey: string): number {
    const known = this.indexByKey.get(resourceKey)
    if (known !== undefined) {
      return known
    }
    const index = this.resourceKeys.length
    this.indexByKey.set(resourceKey, index)
    this.resourceKeys.push(resourceKey)
    this.amounts.push(0)
    this.volumesCm3.push(unitVolumeCm3(resourceKey, this.storage))
    this.hasRow.push(false)
    return index
  }

  /** The whole units held of a resource, 0 when the station has no row for it. */
  amountOf(resource: number): number {
    return this.amounts[resource] ?? 0
  }

  /** Adds units, or takes them when `amount` is negative. Adding none adds no row. */
  add(resource: number, amount: number): void {
    if (amount === 0) {
      return
    }
    this.amounts[resource] = this.amountOf(resource) + amount
    this.trackUse(resource, amount)
    if (this.hasRow[resource] !== true) {
      this.addRow(resource)
    }
    this.changed = true
  }

  /** Whether the amounts need more room than the capacity (ADR-0007, section 8). */
  isOverCapacity(): boolean {
    return Number.isNaN(this.useCm3)
      ? exceedsCapacity(this.amounts, this.volumesCm3, this.capacityCm3)
      : this.useCm3 > this.capacityCm3
  }

  hasChanged(): boolean {
    return this.changed
  }

  /**
   * The rows of the station in their order, then the added ones in the order they came.
   *
   * @throws DomainError `invalid_quantity` when an amount left the safe integer range.
   */
  toInventory(): Map<string, Quantity> {
    const inventory = new Map<string, Quantity>()
    for (const [resourceKey, amount] of this.uncheckedInventory()) {
      inventory.set(resourceKey, toQuantity(amount, resourceKey))
    }
    return inventory
  }

  /** `toInventory` for a rule that is exact beyond the safe integer range too. */
  uncheckedInventory(): Map<string, Quantity> {
    return new Map(
      this.rows.map((resource) => [
        this.resourceKeys[resource] ?? '',
        this.amountOf(resource) as Quantity,
      ]),
    )
  }

  private addRow(resource: number): void {
    this.hasRow[resource] = true
    this.rows.push(resource)
  }

  private trackUse(resource: number, amount: number): void {
    const change = amount * (this.volumesCm3[resource] ?? 0)
    // Once the use is `NaN` the sum is `NaN` too, so it stays untracked.
    const next = this.useCm3 + change
    this.useCm3 = Number.isSafeInteger(change) && Number.isSafeInteger(next) ? next : Number.NaN
  }
}
