import { DomainError } from '../../errors.js'
import { subtractQuantities, toQuantity, ZERO_QUANTITY, type Quantity } from '../../quantity.js'
import type { StationState } from '../state.js'

/**
 * Why a discard is refused, with the error code `POST /v1/station/inventory/discard` answers.
 *
 * - `insufficient_inventory`: the station holds no unit of the resource, so there is nothing to
 *   discard.
 */
export type DiscardRefusal = { readonly code: 'insufficient_inventory' }

/** A discard, or why it is refused. */
export type DiscardResult =
  | {
      readonly ok: true
      /** The station without the discarded units. */
      readonly state: StationState
      /** The units that left the inventory: at least 1, and at most the amount asked for. */
      readonly discarded: Quantity
    }
  | { readonly ok: false; readonly refusal: DiscardRefusal }

/**
 * The discard command (`POST /v1/station/inventory/discard`): throws goods of the inventory away,
 * for nothing in return. It is the way out for a station whose storage is full of goods that no hub
 * buys: over capacity it launches no rig and starts no factory cycle (ADR-0007, section 8).
 *
 * `amount` is the most to discard. The station burns water and its factories take inputs between
 * the snapshot the player read and the command, so a discard of everything the player saw takes
 * what is left instead of failing. A resource whose amount falls to zero keeps its row.
 *
 * Room in the storage may let a blocked factory job start: the settle runs the start pass after
 * every command (ADR-0006, section 6).
 *
 * @example
 * // A station that holds 500 metals.
 * discardGoods(station, 'metals', 200) // { ok: true, discarded: 200, state: 300 metals }
 * discardGoods(station, 'metals', 900) // { ok: true, discarded: 500, state: 0 metals }
 *
 * @param state The station, settled to the instant of the command. It is not changed.
 * @param resourceKey The resource to discard.
 * @param amount The most units to discard, a whole number of at least 1.
 * @returns The new state and the units discarded, or the refusal.
 * @throws DomainError `invalid_quantity` when `amount` is not a whole number of at least 1, which
 *   the route's schema refuses.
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
