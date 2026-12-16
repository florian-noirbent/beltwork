import type { PriceMovedDetail, QuantityLimitDetail, TradeQuoteResponse } from '@beltwork/contracts'
import type { MarketCommitLine, MarketTradeLine } from './api'
import type { MarketTrip } from './marketModels'
import type { QuantityLimitCode } from './tradeErrors'
import { limitTotalCredits } from './tripEstimate'

/**
 * State of the trip builder of the market page, as a reducer: the lines the player fills in, the
 * price tolerance, and the steps of a trip.
 *
 * 1. `editing`: the player fills in lines; the page shows the live estimate of the browser.
 * 2. `quoting`: the quote route prices the lines (`POST /v1/hubs/:hubId/quotes`).
 * 3. `confirming`: the page shows the quote, still an estimate, with the limit of each line (the
 *    quote's total adjusted by the tolerance), and asks the player to confirm.
 * 4. `committing`: the commit route prices the lines again under the hub lock.
 * 5. `committed`: the trip is sent at the prices the commit fixed.
 *
 * A refusal by a quantity cap of the quote or the commit (`409 hub_stock_limit`,
 * `trade_size_limit` or `player_buy_limit`) goes back to `editing`, with the largest quantity that
 * the cap allows for each refused line. A `409 price_moved` of the commit stays in `confirming`
 * with the fresh prices of the refusal, flagged as moved, and asks again.
 */

/** One line the player fills in. A quantity of zero is a line not filled in yet. */
export type DraftLine = MarketTradeLine & {
  /** Stable key of the line in the list. */
  key: number
}

/** One priced line of the quote the player confirms. */
export type ConfirmedLine = MarketTradeLine & {
  /** Proceeds of a sale or cost of a purchase, before commission, whole credits. */
  totalCredits: number
  /** Commission of a sale; zero for a purchase. */
  commissionCredits: number
}

/** The quote the player confirms: the lines priced by the API, and the trip's terms. */
export type ConfirmedQuote = {
  lines: ConfirmedLine[]
  /** One leg of the trip, in milliseconds. */
  legDurationMs: number
  commissionRate: number
}

/** A step of the trip builder. */
export type TripBuilderStep =
  | { kind: 'editing' }
  | { kind: 'quoting' }
  | {
      kind: 'confirming' | 'committing'
      quote: ConfirmedQuote
      /** The key of this confirmation: a retry of the same commit sends it again. */
      idempotencyKey: string
      /** Whether the quote is the fresh price of a commit refused with `price_moved`. */
      priceMoved: boolean
    }
  | { kind: 'committed'; trip: MarketTrip }

/** The whole state of the trip builder. */
export type TripBuilderState = {
  lines: DraftLine[]
  /** The key of the next line added. */
  nextKey: number
  /** The price tolerance, in thousandths, a whole number in `[0, 1000)`. */
  tolerancePermille: number
  step: TripBuilderStep
  /**
   * The largest quantity that fits, by resource id, for the lines the API refused with a quantity
   * cap. A change of the line clears its entry.
   */
  refusedMaxQuantities: Readonly<Record<string, number>>
  /**
   * The cap that refused the lines of `refusedMaxQuantities`, so that the builder can say why a
   * line does not fit. One refusal names one cap. `null` before any refusal.
   */
  refusedBy: QuantityLimitCode | null
  /** The message of the last failed request, cleared by the next action. */
  error: string | null
}

/** What changes the trip builder. */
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

/**
 * The first state of the trip builder: no line, the given tolerance.
 *
 * @param tolerancePermille The default tolerance, from the catalog.
 * @returns The state.
 */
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

/**
 * Clamps a tolerance to a whole number of thousandths in `[0, 1000)`.
 *
 * @param permille A tolerance, possibly fractional or out of range.
 * @returns The tolerance the builder keeps.
 */
export function clampTolerancePermille(permille: number): number {
  if (!Number.isFinite(permille)) {
    return 0
  }
  return Math.min(999, Math.max(0, Math.round(permille)))
}

/**
 * The confirmed quote of a quote response.
 *
 * @param response The parsed body of `POST /v1/hubs/:hubId/quotes`.
 * @returns The quote the player confirms.
 */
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

/** The totals of a confirmed quote. */
export type QuoteTotals = {
  grossProceedsCredits: number
  commissionCredits: number
  netProceedsCredits: number
  purchaseCostCredits: number
}

/**
 * The totals of the lines of a quote.
 *
 * @param lines The priced lines.
 * @returns The sums of the sales, their commissions, the net proceeds and the purchases.
 */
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

/**
 * The lines of a commit: each confirmed line with its limit, its total adjusted by the tolerance
 * (`limitTotalCredits`).
 *
 * @param quote The confirmed quote.
 * @param tolerancePermille The tolerance, in thousandths.
 * @returns The lines to send, in the quote's order.
 */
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

/**
 * The lines that are filled in: a quantity of at least 1.
 *
 * @param lines The lines of the builder.
 * @returns The lines to price, without their keys.
 */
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

/**
 * The confirmed quote of a commit refused with `price_moved`: every line at its fresh price.
 *
 * @param previous The quote the player had confirmed.
 * @param details The fresh price of every line, in request order.
 * @returns The quote to confirm again.
 */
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

/**
 * The reducer of the trip builder.
 *
 * @param state The current state.
 * @param action What happened.
 * @returns The next state.
 */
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
