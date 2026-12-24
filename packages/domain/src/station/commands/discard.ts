import { DomainError } from '../../errors.js'
import { subtractQuantities, toQuantity, ZERO_QUANTITY, type Quantity } from '../../quantity.js'
import type { StationState } from '../state.js'

/** `insufficient_inventory`: the station holds no unit of the resource. */
export type DiscardRefusal = { readonly code: 'insufficient_inventory' }

type DiscardResult =
  | {
      readonly ok: true
      readonly state: StationState
      /** At least 1, and at most the amount asked for. */
      readonly discarded: Quantity
    }
  | { readonly ok: false; readonly refusal: DiscardRefusal }

/**
 * Throws goods away for nothing: the way out for a station whose storage is full of goods that no
 * hub buys. `amount` is a maximum, so a discard of everything the player saw takes what is left
 * instead of failing.
 */
export function discardGoods(
  state: StationState,
  resourceKey: string,
  amount: number,
): DiscardResult {
  const asked = toQuantity(amount, 'discard amount')
  if (asked === ZERO_QUANTITY) {
    throw new DomainError('invalid_quantity', 'a discard takes at least 1 unit')
  }
  const held = state.inventory.get(resourceKey) ?? ZERO_QUANTITY
  if (held === ZERO_QUANTITY) {
    return { ok: false, refusal: { code: 'insufficient_inventory' } }
  }
  const discarded = asked < held ? asked : held
  const inventory = new Map(state.inventory)
  inventory.set(resourceKey, subtractQuantities(held, discarded))
  return { ok: true, discarded, state: { ...state, inventory } }
}
