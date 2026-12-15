import type { ResourceQuantities } from '../../construction/level-cost.js'
import { addQuantities, subtractQuantities, toQuantity, ZERO_QUANTITY } from '../../quantity.js'
import type { StationInventory } from '../state.js'

/**
 * Units missing from an inventory to pay a cost.
 *
 * @example
 * resourceShortfall(new Map([['metals', 50]]), { metals: 80, conductors: 30 })
 * // { metals: 30, conductors: 30 }
 *
 * @param inventory Resources held. A resource without a row counts as 0.
 * @param cost Whole units per resource.
 * @returns The missing units of each resource the inventory holds less of than the cost, in the
 *   order of the cost. Empty when the inventory pays the cost.
 */
export function resourceShortfall(
  inventory: StationInventory,
  cost: ResourceQuantities,
): ResourceQuantities {
  const missing: Record<string, number> = {}
  for (const [resourceKey, amount] of Object.entries(cost)) {
    const held = inventory.get(resourceKey) ?? 0
    if (held < amount) {
      missing[resourceKey] = amount - held
    }
  }
  return missing
}

/**
 * Takes a cost the inventory can pay ({@link resourceShortfall} is empty). A resource whose
 * amount falls to zero keeps its row, and a cost line of zero units adds no row.
 *
 * @param inventory Resources held, at least the cost of each resource.
 * @param cost Whole units per resource.
 * @returns The inventory after the debit. The inventory given is not changed.
 * @throws DomainError `invalid_quantity` when the inventory holds less than the cost of a
 *   resource, which the commands check first.
 */
export function debitCost(inventory: StationInventory, cost: ResourceQuantities): StationInventory {
  const next = new Map(inventory)
  for (const [resourceKey, amount] of Object.entries(cost)) {
    const held = next.get(resourceKey)
    if (held === undefined && amount === 0) {
      continue
    }
    next.set(
      resourceKey,
      subtractQuantities(held ?? ZERO_QUANTITY, toQuantity(amount, `${resourceKey} cost`)),
    )
  }
  return next
}

/**
 * Gives a cost back, as the cancel command does with the cost a construction or an upgrade took.
 * It is the inverse of {@link debitCost}: `refundCost(debitCost(inventory, cost), cost)` equals
 * `inventory`. Every unit is added, whatever the station's storage use (ADR-0007, section 8). A
 * cost line of zero units adds no row.
 *
 * @example
 * refundCost(new Map([['metals', 22]]), { metals: 78, carbon_materials: 39 })
 * // Map { 'metals' => 100, 'carbon_materials' => 39 }
 *
 * @param inventory Resources held.
 * @param cost Whole units per resource.
 * @returns The inventory after the refund. The inventory given is not changed.
 * @throws DomainError `invalid_quantity` when a sum is above `Number.MAX_SAFE_INTEGER`.
 */
export function refundCost(
  inventory: StationInventory,
  cost: ResourceQuantities,
): StationInventory {
  const next = new Map(inventory)
  for (const [resourceKey, amount] of Object.entries(cost)) {
    const held = next.get(resourceKey)
    if (held === undefined && amount === 0) {
      continue
    }
    next.set(
      resourceKey,
      addQuantities(held ?? ZERO_QUANTITY, toQuantity(amount, `${resourceKey} refund`)),
    )
  }
  return next
}
