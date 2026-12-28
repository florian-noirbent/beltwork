import { addQuantities, toQuantity, ZERO_QUANTITY } from '../../quantity.js'
import type { StationState } from '../state.js'

/**
 * Adds goods that come from outside the game's economy, such as a store purchase. They never get
 * lost, so they may take the station over its storage capacity.
 */
export function receiveGoods(
  state: StationState,
  goods: Iterable<readonly [resourceKey: string, amount: number]>,
): StationState {
  const inventory = new Map(state.inventory)
  for (const [resourceKey, amount] of goods) {
    const held = inventory.get(resourceKey) ?? ZERO_QUANTITY
    inventory.set(resourceKey, addQuantities(held, toQuantity(amount, 'received amount')))
  }
  return { ...state, inventory }
}
