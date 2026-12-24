import type {
  ContractDemandLimitDetail,
  CyclerOutOfReachDetail,
  DeliveryQuoteResponse,
} from '@beltwork/contracts'
import type { MarketTrip } from '../market/marketModels'
import type { DeliveryLine } from './api'

/**
 * State of the trip builder when its destination is the Aldrin Cycler, as a reducer. A trip to a
 * hub has its own reducer (`features/market/tripBuilder.ts`), so neither builder can mix trade and
 * delivery lines (ADR-0011, section 7).
 *
 * A refused quote or commit goes back to `editing` with what still fits. The reward is fixed for
 * the week, so there is no price tolerance.
 */

/** A quantity of zero is a line not filled in yet. */
type DeliveryDraftLine = DeliveryLine & {
  /** Stable key of the line in the list. */
  key: number
}

type ConfirmedDeliveryLine = DeliveryLine & {
  resourceId: string
  rewardPerUnitCredits: number
  rewardCredits: number
}

export type ConfirmedDeliveryQuote = {
  lines: ConfirmedDeliveryLine[]
  rewardCredits: number
  departsAtMs: number
  arriveAtMs: number
  returnAtMs: number
}

type DeliveryBuilderStep =
  | { kind: 'editing' }
  | { kind: 'quoting' }
  | {
      kind: 'confirming' | 'committing'
      quote: ConfirmedDeliveryQuote
      /** A retry of the same commit sends it again. */
      idempotencyKey: string
    }
  | { kind: 'committed'; trip: MarketTrip }

export type DeliveryBuilderState = {
  lines: DeliveryDraftLine[]
  nextKey: number
  step: DeliveryBuilderStep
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
}

export type DeliveryBuilderAction =
  | { type: 'addLine'; contractId: string; quantity?: number }
  | { type: 'setQuantity'; key: number; quantity: number }
  | { type: 'removeLine'; key: number }
  | { type: 'quoteStarted' }
  | { type: 'quoteSucceeded'; quote: ConfirmedDeliveryQuote; idempotencyKey: string }
  | { type: 'demandLimitRefused'; details: readonly ContractDemandLimitDetail[] }
  | { type: 'outOfReachRefused'; detail: CyclerOutOfReachDetail }
  | { type: 'requestFailed'; message: string }
  | { type: 'commitStarted' }
  | { type: 'committed'; trip: MarketTrip }
  | { type: 'backToEditing' }
  | { type: 'newTrip' }

export function initialDeliveryBuilderState(contractId: string | null): DeliveryBuilderState {
  const empty: DeliveryBuilderState = {
    lines: [],
    nextKey: 1,
    step: { kind: 'editing' },
    refusedMaxQuantities: {},
    outOfReach: null,
    error: null,
  }
  return contractId === null
    ? empty
    : deliveryBuilderReducer(empty, { type: 'addLine', contractId })
}

export function confirmedDeliveryQuoteOf(response: DeliveryQuoteResponse): ConfirmedDeliveryQuote {
  return {
    lines: response.lines.map((line) => ({
      contractId: line.contract_id,
      resourceId: line.resource_id,
      quantity: line.quantity,
      rewardPerUnitCredits: line.reward_per_unit_credits,
      rewardCredits: line.reward_credits,
    })),
    rewardCredits: response.reward_credits,
    departsAtMs: Date.parse(response.departs_at),
    arriveAtMs: Date.parse(response.arrive_at),
    returnAtMs: Date.parse(response.return_at),
  }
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
        refusedMaxQuantities: withoutRefusal(state.refusedMaxQuantities, line?.contractId),
        outOfReach: null,
        error: null,
      }
    }
    case 'quoteStarted':
      return { ...state, step: { kind: 'quoting' }, outOfReach: null, error: null }
    case 'quoteSucceeded':
      return {
        ...state,
        step: { kind: 'confirming', quote: action.quote, idempotencyKey: action.idempotencyKey },
        refusedMaxQuantities: {},
      }
    case 'demandLimitRefused':
      return {
        ...state,
        step: { kind: 'editing' },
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
        step:
          state.step.kind === 'committing'
            ? { ...state.step, kind: 'confirming' }
            : { kind: 'editing' },
        error: action.message,
      }
    case 'commitStarted':
      return state.step.kind === 'confirming'
        ? { ...state, step: { ...state.step, kind: 'committing' }, error: null }
        : state
    case 'committed':
      return { ...state, step: { kind: 'committed', trip: action.trip }, error: null }
    case 'backToEditing':
      return { ...state, step: { kind: 'editing' }, error: null }
    case 'newTrip':
      return { ...initialDeliveryBuilderState(null), nextKey: state.nextKey }
  }
}
