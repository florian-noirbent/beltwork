import type { CyclerOutOfReachDetail } from '@beltwork/contracts'
import type { MarketTrip } from '../market/marketModels'

/**
 * State of the delivery form of a contract, as a reducer. The reward is fixed for the week, so a
 * trip is sent straight from `editing`, with nothing to confirm. A refused commit goes back to
 * `editing` with what still fits.
 */

type DeliveryFormStep = { kind: 'editing' } | { kind: 'committing'; idempotencyKey: string }

export type DeliveryFormState = {
  /** Zero while it is not filled in. */
  quantity: number
  step: DeliveryFormStep
  /**
   * The key of a commit that failed, whose answer may be lost. Sending the same quantity again uses
   * it, so that the trip leaves at most once. A change of the quantity clears it.
   */
  retryKey: string | null
  /** The largest quantity that fits, when the API refused more. What a contract takes never grows. */
  refusedMaxQuantity: number | null
  /**
   * Set when the API refused the trip. `lastDeliveryAtMs` is `null` when no instant of the week is
   * early enough. The next action clears it.
   */
  outOfReach: { lastDeliveryAtMs: number | null } | null
  /** The next action clears it. */
  error: string | null
  /** The last trip sent, until the player changes the quantity. */
  sentTrip: MarketTrip | null
}

export type DeliveryFormAction =
  | { type: 'setQuantity'; quantity: number }
  | { type: 'demandLimitRefused'; maxQuantity: number }
  | { type: 'outOfReachRefused'; detail: CyclerOutOfReachDetail }
  | { type: 'requestFailed'; message: string }
  | { type: 'commitStarted'; idempotencyKey: string }
  | { type: 'committed'; trip: MarketTrip }

export const initialDeliveryFormState: DeliveryFormState = {
  quantity: 0,
  step: { kind: 'editing' },
  retryKey: null,
  refusedMaxQuantity: null,
  outOfReach: null,
  error: null,
  sentTrip: null,
}

export function deliveryFormReducer(
  state: DeliveryFormState,
  action: DeliveryFormAction,
): DeliveryFormState {
  switch (action.type) {
    case 'setQuantity':
      return {
        ...initialDeliveryFormState,
        quantity: action.quantity,
        refusedMaxQuantity: state.refusedMaxQuantity,
      }
    case 'commitStarted':
      return {
        ...state,
        step: { kind: 'committing', idempotencyKey: action.idempotencyKey },
        outOfReach: null,
        error: null,
        sentTrip: null,
      }
    case 'demandLimitRefused':
      return {
        ...state,
        step: { kind: 'editing' },
        retryKey: null,
        refusedMaxQuantity: action.maxQuantity,
      }
    case 'outOfReachRefused':
      return {
        ...state,
        step: { kind: 'editing' },
        outOfReach: {
          lastDeliveryAtMs:
            action.detail.last_delivery_at === null
              ? null
              : Date.parse(action.detail.last_delivery_at),
        },
      }
    case 'requestFailed':
      return {
        ...state,
        step: { kind: 'editing' },
        retryKey: state.step.kind === 'committing' ? state.step.idempotencyKey : null,
        error: action.message,
      }
    case 'committed':
      return { ...initialDeliveryFormState, sentTrip: action.trip }
  }
}
