import type { ContractDemandLimitDetail, CyclerOutOfReachDetail } from '@beltwork/contracts'
import type { MarketTrip } from '../market/marketModels'
import type { DeliveryLine } from './api'

/**
 * State of the trip builder when its destination is the Aldrin Cycler, as a reducer. A trip to a
 * hub has its own reducer (`features/market/tripBuilder.ts`), so neither builder can mix trade and
 * delivery lines (ADR-0011, section 7).
 *
 * The reward is fixed for the week, so a trip is sent straight from `editing`, with nothing to
 * confirm. A refused commit goes back to `editing` with what still fits.
 */

/** A quantity of zero is a line not filled in yet. */
type DeliveryDraftLine = DeliveryLine & {
  /** Stable key of the line in the list. */
  key: number
}

type DeliveryBuilderStep = { kind: 'editing' } | { kind: 'committing'; idempotencyKey: string }

export type DeliveryBuilderState = {
  lines: DeliveryDraftLine[]
  nextKey: number
  step: DeliveryBuilderStep
  /**
   * The key of a commit that failed, whose answer may be lost. Sending the same lines again uses it,
   * so that the trip leaves at most once. A change of the lines clears it.
   */
  retryKey: string | null
  /**
   * The largest quantity that fits, by contract id, for the lines the API refused. A change of the
   * line clears its entry.
   */
  refusedMaxQuantities: Readonly<Record<string, number>>
  /**
   * Set when the API refused the trip. `lastDeliveryAtMs` is `null` when no instant of the week is
   * early enough. The next action clears it.
   */
  outOfReach: { lastDeliveryAtMs: number | null } | null
  /** The next action clears it. */
  error: string | null
  /** The last trip sent, until the player adds a line. */
  sentTrip: MarketTrip | null
}

export type DeliveryBuilderAction =
  | { type: 'addLine'; contractId: string; quantity?: number }
  | { type: 'setQuantity'; key: number; quantity: number }
  | { type: 'removeLine'; key: number }
  | { type: 'demandLimitRefused'; details: readonly ContractDemandLimitDetail[] }
  | { type: 'outOfReachRefused'; detail: CyclerOutOfReachDetail }
  | { type: 'requestFailed'; message: string }
  | { type: 'commitStarted'; idempotencyKey: string }
  | { type: 'committed'; trip: MarketTrip }

export function initialDeliveryBuilderState(contractId: string | null): DeliveryBuilderState {
  const empty: DeliveryBuilderState = {
    lines: [],
    nextKey: 1,
    step: { kind: 'editing' },
    retryKey: null,
    refusedMaxQuantities: {},
    outOfReach: null,
    error: null,
    sentTrip: null,
  }
  return contractId === null
    ? empty
    : deliveryBuilderReducer(empty, { type: 'addLine', contractId })
}

function withoutRefusal(
  refused: Readonly<Record<string, number>>,
  contractId: string | undefined,
): Readonly<Record<string, number>> {
  if (contractId === undefined || !(contractId in refused)) {
    return refused
  }
  const next = { ...refused }
  delete next[contractId]
  return next
}

export function deliveryBuilderReducer(
  state: DeliveryBuilderState,
  action: DeliveryBuilderAction,
): DeliveryBuilderState {
  switch (action.type) {
    case 'addLine':
      if (state.lines.some((line) => line.contractId === action.contractId)) {
        return state
      }
      return {
        ...state,
        lines: [
          ...state.lines,
          { key: state.nextKey, contractId: action.contractId, quantity: action.quantity ?? 0 },
        ],
        nextKey: state.nextKey + 1,
        retryKey: null,
        sentTrip: null,
        outOfReach: null,
        error: null,
      }
    case 'setQuantity': {
      const line = state.lines.find((candidate) => candidate.key === action.key)
      return {
        ...state,
        lines: state.lines.map((candidate) =>
          candidate.key === action.key ? { ...candidate, quantity: action.quantity } : candidate,
        ),
        retryKey: null,
        refusedMaxQuantities: withoutRefusal(state.refusedMaxQuantities, line?.contractId),
        outOfReach: null,
        error: null,
      }
    }
    case 'removeLine': {
      const line = state.lines.find((candidate) => candidate.key === action.key)
      return {
        ...state,
        lines: state.lines.filter((candidate) => candidate.key !== action.key),
        retryKey: null,
        refusedMaxQuantities: withoutRefusal(state.refusedMaxQuantities, line?.contractId),
        outOfReach: null,
        error: null,
      }
    }
    case 'commitStarted':
      return {
        ...state,
        step: { kind: 'committing', idempotencyKey: action.idempotencyKey },
        outOfReach: null,
        error: null,
      }
    case 'demandLimitRefused':
      return {
        ...state,
        step: { kind: 'editing' },
        retryKey: null,
        refusedMaxQuantities: Object.fromEntries(
          action.details.map((detail) => [detail.contract_id, detail.max_quantity]),
        ),
        error: null,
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
        error: null,
      }
    case 'requestFailed':
      return {
        ...state,
        step: { kind: 'editing' },
        retryKey: state.step.kind === 'committing' ? state.step.idempotencyKey : null,
        error: action.message,
      }
    case 'committed':
      return { ...initialDeliveryBuilderState(null), nextKey: state.nextKey, sentTrip: action.trip }
  }
}
