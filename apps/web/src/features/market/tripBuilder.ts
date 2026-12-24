import type { PriceMovedDetail, QuantityLimitDetail, TradeQuoteResponse } from '@beltwork/contracts'
import type { MarketCommitLine, MarketTradeLine } from './api'
import type { MarketTrip } from './marketModels'
import type { QuantityLimitCode } from './tradeErrors'
import { limitTotalCredits } from './tripEstimate'

/**
 * State of the trip builder of the market page, as a reducer.
 *
 * A refusal by a quantity cap goes back to `editing` with the largest quantity that fits. A
 * `price_moved` of the commit stays in `confirming` with the fresh prices and asks again.
 */

/** A quantity of zero is a line not filled in yet. */
type DraftLine = MarketTradeLine & {
  /** Stable key of the line in the list. */
  key: number
}

export type ConfirmedLine = MarketTradeLine & {
  /** Proceeds of a sale or cost of a purchase, before commission. */
  totalCredits: number
  /** Zero for a purchase. */
  commissionCredits: number
}

export type ConfirmedQuote = {
  lines: ConfirmedLine[]
  legDurationMs: number
  commissionRate: number
}

type TripBuilderStep =
  | { kind: 'editing' }
  | { kind: 'quoting' }
  | {
      kind: 'confirming' | 'committing'
      quote: ConfirmedQuote
      /** A retry of the same commit sends it again. */
      idempotencyKey: string
      /** Whether the quote is the fresh price of a commit refused with `price_moved`. */
      priceMoved: boolean
    }
  | { kind: 'committed'; trip: MarketTrip }

export type TripBuilderState = {
  lines: DraftLine[]
  nextKey: number
  /** A whole number in `[0, 1000)`. */
  tolerancePermille: number
  step: TripBuilderStep
  /**
   * The largest quantity that fits, by resource id, for the lines the API refused. A change of the
   * line clears its entry.
   */
  refusedMaxQuantities: Readonly<Record<string, number>>
  /** The cap that refused the lines of `refusedMaxQuantities`. */
  refusedBy: QuantityLimitCode | null
  /** The next action clears it. */
  error: string | null
}

export type TripBuilderAction =
  | { type: 'addLine'; resourceId: string; side: MarketTradeLine['side'] }
  | { type: 'setQuantity'; key: number; quantity: number }
  | { type: 'setSide'; key: number; side: MarketTradeLine['side'] }
  | { type: 'removeLine'; key: number }
  | { type: 'setTolerance'; tolerancePermille: number }
  | { type: 'quoteStarted' }
  | { type: 'quoteSucceeded'; quote: ConfirmedQuote; idempotencyKey: string }
  | {
      type: 'quantityLimitRefused'
      code: QuantityLimitCode
      details: readonly QuantityLimitDetail[]
    }
  | { type: 'requestFailed'; message: string }
  | { type: 'commitStarted' }
  | { type: 'priceMoved'; details: readonly PriceMovedDetail[]; idempotencyKey: string }
  | { type: 'committed'; trip: MarketTrip }
  | { type: 'backToEditing' }
  | { type: 'newTrip' }

export function initialTripBuilderState(tolerancePermille: number): TripBuilderState {
  return {
    lines: [],
    nextKey: 1,
    tolerancePermille,
    step: { kind: 'editing' },
    refusedMaxQuantities: {},
    refusedBy: null,
    error: null,
  }
}

/** To a whole number in `[0, 1000)`. */
export function clampTolerancePermille(permille: number): number {
  if (!Number.isFinite(permille)) {
    return 0
  }
  return Math.min(999, Math.max(0, Math.round(permille)))
}

export function confirmedQuoteOf(response: TradeQuoteResponse): ConfirmedQuote {
  return {
    lines: response.lines.map((line) => ({
      resourceId: line.resource_id,
      side: line.side,
      quantity: line.quantity,
      totalCredits: line.total_credits,
      commissionCredits: line.commission_credits,
    })),
    legDurationMs: response.leg_duration_ms,
    commissionRate: response.commission_rate,
  }
}

export type QuoteTotals = {
  grossProceedsCredits: number
  commissionCredits: number
  netProceedsCredits: number
  purchaseCostCredits: number
}

export function quoteTotals(lines: readonly ConfirmedLine[]): QuoteTotals {
  let grossProceedsCredits = 0
  let commissionCredits = 0
  let purchaseCostCredits = 0
  for (const line of lines) {
    if (line.side === 'sale') {
      grossProceedsCredits += line.totalCredits
      commissionCredits += line.commissionCredits
    } else {
      purchaseCostCredits += line.totalCredits
    }
  }
  return {
    grossProceedsCredits,
    commissionCredits,
    netProceedsCredits: grossProceedsCredits - commissionCredits,
    purchaseCostCredits,
  }
}

/** Each confirmed line with its limit (`limitTotalCredits`). */
export function commitLinesOf(
  quote: ConfirmedQuote,
  tolerancePermille: number,
): MarketCommitLine[] {
  return quote.lines.map((line) => ({
    resourceId: line.resourceId,
    side: line.side,
    quantity: line.quantity,
    limitTotalCredits: limitTotalCredits(line.side, line.totalCredits, tolerancePermille),
  }))
}

export function filledLines(lines: readonly DraftLine[]): MarketTradeLine[] {
  return lines
    .filter((line) => Number.isSafeInteger(line.quantity) && line.quantity >= 1)
    .map(({ resourceId, side, quantity }) => ({ resourceId, side, quantity }))
}

function withoutRefusal(
  refused: Readonly<Record<string, number>>,
  resourceId: string | undefined,
): Readonly<Record<string, number>> {
  if (resourceId === undefined || !(resourceId in refused)) {
    return refused
  }
  const next = { ...refused }
  delete next[resourceId]
  return next
}

function editLine(
  state: TripBuilderState,
  key: number,
  patch: Partial<Pick<DraftLine, 'side' | 'quantity'>>,
): TripBuilderState {
  const line = state.lines.find((candidate) => candidate.key === key)
  return {
    ...state,
    lines: state.lines.map((candidate) =>
      candidate.key === key ? { ...candidate, ...patch } : candidate,
    ),
    refusedMaxQuantities: withoutRefusal(state.refusedMaxQuantities, line?.resourceId),
    error: null,
  }
}

/** After a commit refused with `price_moved`: every line at its fresh price. */
function movedQuote(
  previous: ConfirmedQuote,
  details: readonly PriceMovedDetail[],
): ConfirmedQuote {
  return {
    ...previous,
    lines: details.map((detail) => ({
      resourceId: detail.resource_id,
      side: detail.side,
      quantity: detail.quantity,
      totalCredits: detail.total_credits,
      commissionCredits: detail.commission_credits,
    })),
  }
}

export function tripBuilderReducer(
  state: TripBuilderState,
  action: TripBuilderAction,
): TripBuilderState {
  switch (action.type) {
    case 'addLine':
      if (state.lines.some((line) => line.resourceId === action.resourceId)) {
        return state
      }
      return {
        ...state,
        lines: [
          ...state.lines,
          { key: state.nextKey, resourceId: action.resourceId, side: action.side, quantity: 0 },
        ],
        nextKey: state.nextKey + 1,
        error: null,
      }
    case 'setQuantity':
      return editLine(state, action.key, { quantity: action.quantity })
    case 'setSide':
      return editLine(state, action.key, { side: action.side })
    case 'removeLine': {
      const line = state.lines.find((candidate) => candidate.key === action.key)
      return {
        ...state,
        lines: state.lines.filter((candidate) => candidate.key !== action.key),
        refusedMaxQuantities: withoutRefusal(state.refusedMaxQuantities, line?.resourceId),
        error: null,
      }
    }
    case 'setTolerance':
      return { ...state, tolerancePermille: clampTolerancePermille(action.tolerancePermille) }
    case 'quoteStarted':
      return { ...state, step: { kind: 'quoting' }, error: null }
    case 'quoteSucceeded':
      return {
        ...state,
        step: {
          kind: 'confirming',
          quote: action.quote,
          idempotencyKey: action.idempotencyKey,
          priceMoved: false,
        },
        refusedMaxQuantities: {},
        refusedBy: null,
      }
    case 'quantityLimitRefused':
      return {
        ...state,
        step: { kind: 'editing' },
        refusedMaxQuantities: Object.fromEntries(
          action.details.map((detail) => [detail.resource_id, detail.max_quantity]),
        ),
        refusedBy: action.code,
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
    case 'priceMoved':
      return state.step.kind === 'committing'
        ? {
            ...state,
            step: {
              kind: 'confirming',
              quote: movedQuote(state.step.quote, action.details),
              idempotencyKey: action.idempotencyKey,
              priceMoved: true,
            },
            error: null,
          }
        : state
    case 'committed':
      return { ...state, step: { kind: 'committed', trip: action.trip }, error: null }
    case 'backToEditing':
      return { ...state, step: { kind: 'editing' }, error: null }
    case 'newTrip':
      return { ...initialTripBuilderState(state.tolerancePermille), nextKey: state.nextKey }
  }
}
