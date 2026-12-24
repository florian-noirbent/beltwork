import type { ResourceQuantities } from '../../construction/level-cost.js'
import { addQuantities, subtractQuantities, toQuantity, ZERO_QUANTITY } from '../../quantity.js'
import type { StationInventory } from '../state.js'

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

/** A resource that falls to zero keeps its row. */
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

/** Adds every unit, whatever the storage use (ADR-0007, section 8). */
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
