import type {
  ContractDemandLimitDetail,
  CyclerOutOfReachDetail,
  DeliveryQuoteResponse,
} from '@beltwork/contracts'
import type { MarketTrip } from '../market/marketModels'
import type { DeliveryLine } from './api'

/**
 * State of the trip builder of the market page when its destination is the Aldrin Cycler, as a
 * reducer. Its lines are delivery lines only: a contract and a quantity, never a sale or a
 * purchase. A trip to a hub has its own reducer (`features/market/tripBuilder.ts`) whose lines are
 * trade lines only, so neither builder can hold both kinds (ADR-0011, section 7).
 *
 * 1. `editing`: the player fills in lines; the page shows the live estimate of the browser.
 * 2. `quoting`: the quote route prices the lines (`POST /v1/contracts/quotes`).
 * 3. `confirming`: the page shows the quote with the fixed reward and the trip times.
 * 4. `committing`: the commit route counts the lines under the cycler lock.
 * 5. `committed`: the trip is sent.
 *
 * A `409 contract_demand_limit` of the quote or the commit goes back to `editing` with the largest
 * quantity each refused line can still take. A `409 cycler_out_of_reach` goes back to `editing`
 * and says that the cycler leaves before the freighter can reach it. The reward per unit is fixed
 * for the week, so there is no price tolerance and no `price_moved`.
 */

/** One line the player fills in. A quantity of zero is a line not filled in yet. */
export type DeliveryDraftLine = DeliveryLine & {
  /** Stable key of the line in the list. */
  key: number
}

/** One line of the quote the player confirms. */
export type ConfirmedDeliveryLine = DeliveryLine & {
  resourceId: string
  rewardPerUnitCredits: number
  rewardCredits: number
}

/** The quote the player confirms: the reward of each line and the meeting with the cycler. */
export type ConfirmedDeliveryQuote = {
  lines: ConfirmedDeliveryLine[]
  rewardCredits: number
  departsAtMs: number
  arriveAtMs: number
  returnAtMs: number
}

/** A step of the delivery builder. */
export type DeliveryBuilderStep =
  | { kind: 'editing' }
  | { kind: 'quoting' }
  | {
      kind: 'confirming' | 'committing'
      quote: ConfirmedDeliveryQuote
      /** The key of this confirmation: a retry of the same commit sends it again. */
      idempotencyKey: string
    }
  | { kind: 'committed'; trip: MarketTrip }

/** The whole state of the delivery builder. */
export type DeliveryBuilderState = {
  lines: DeliveryDraftLine[]
  /** The key of the next line added. */
  nextKey: number
  step: DeliveryBuilderStep
  /**
   * The largest quantity that fits, by contract id, for the lines the API refused with
   * `contract_demand_limit`. A change of the line clears its entry.
   */
  refusedMaxQuantities: Readonly<Record<string, number>>
  /**
   * Set when the API refused the trip with `cycler_out_of_reach`: the station's last instant for a
   * delivery, `null` when none of the week is early enough. Cleared by the next action.
   */
  outOfReach: { lastDeliveryAtMs: number | null } | null
  /** The message of the last failed request, cleared by the next action. */
  error: string | null
}

/** What changes the delivery builder. */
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

/**
 * The first state of the delivery builder: no line, or one line for a contract (the "Deliver" link
 * of the contracts page).
 *
 * @param contractId The contract of the first line, or `null`.
 * @returns The state.
 */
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

/**
 * The confirmed quote of a quote response.
 *
 * @param response The parsed body of `POST /v1/contracts/quotes`.
 * @returns The quote the player confirms.
 */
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

/**
 * The reducer of the delivery builder.
 *
 * @param state The current state.
 * @param action What happened.
 * @returns The next state.
 */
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
