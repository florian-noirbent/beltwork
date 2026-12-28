import type { PriceMovedDetail, QuantityLimitDetail } from '@beltwork/contracts'
import type { TripQuote } from '@beltwork/domain'
import type { MarketCommitLine, MarketTradeLine } from './api'
import type { MarketTrip } from './marketModels'
import type { QuantityLimitCode } from './tradeErrors'
import { limitTotalCredits } from './tripEstimate'

/**
 * State of the trip builder of the market page, as a reducer.
 *
 * A trip is sent straight from `editing`, at the prices of the estimate and within the player's
 * tolerance. Only a price that moved further (`price_moved`) asks for a confirmation, with the fresh
 * prices. A refusal by a quantity cap goes back to `editing` with the largest quantity that fits.
 */

/** A quantity of zero is a line not filled in yet. */
type DraftLine = MarketTradeLine & {
  /** Stable key of the line in the list. */
  key: number
}

export type PricedLine = MarketTradeLine & {
  /** Proceeds of a sale or cost of a purchase, before commission. */
  totalCredits: number
  /** Zero for a purchase. */
  commissionCredits: number
}

type TripBuilderStep =
  | { kind: 'editing' }
  | {
      kind: 'confirming' | 'committing'
      lines: readonly PricedLine[]
      /** A retry of the same commit sends it again. */
      idempotencyKey: string
      /** The prices the API refused with `price_moved`. `null` for a trip sent from `editing`. */
      movedFrom: readonly PricedLine[] | null
    }

export type TripBuilderState = {
  lines: DraftLine[]
  nextKey: number
  step: TripBuilderStep
  /**
   * The key of a commit that failed, whose answer may be lost. Sending the same lines again uses it,
   * so that the trip leaves at most once. A change of the lines clears it.
   */
  retryKey: string | null
  /**
   * The largest quantity that fits, by resource id, for the lines the API refused. A change of the
   * line clears its entry.
   */
  refusedMaxQuantities: Readonly<Record<string, number>>
  /** The cap that refused the lines of `refusedMaxQuantities`. */
  refusedBy: QuantityLimitCode | null
  /** The next action clears it. */
  error: string | null
  /** The last trip sent, until the player adds a line. */
  sentTrip: MarketTrip | null
}

export type TripBuilderAction =
  | { type: 'addLine'; resourceId: string; side: MarketTradeLine['side'] }
  | { type: 'setQuantity'; key: number; quantity: number }
  | { type: 'removeLine'; key: number }
  | { type: 'commitStarted'; lines: readonly PricedLine[]; idempotencyKey: string }
  | {
      type: 'quantityLimitRefused'
      code: QuantityLimitCode
      details: readonly QuantityLimitDetail[]
    }
  | { type: 'requestFailed'; message: string }
  | { type: 'priceMoved'; details: readonly PriceMovedDetail[]; idempotencyKey: string }
  | { type: 'committed'; trip: MarketTrip }
  | { type: 'backToEditing' }

export function initialTripBuilderState(): TripBuilderState {
  return {
    lines: [],
    nextKey: 1,
    step: { kind: 'editing' },
    retryKey: null,
    refusedMaxQuantities: {},
    refusedBy: null,
    error: null,
    sentTrip: null,
  }
}

export function pricedLinesOf(quote: TripQuote): PricedLine[] {
  return quote.lines.map(({ resourceId, side, quantity, totalCredits, commissionCredits }) => ({
    resourceId,
    side,
    quantity,
    totalCredits,
    commissionCredits,
  }))
}

/** Each line with its limit (`limitTotalCredits`). */
export function commitLinesOf(
  lines: readonly PricedLine[],
  tolerancePermille: number,
): MarketCommitLine[] {
  return lines.map((line) => ({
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
    retryKey: null,
    refusedMaxQuantities: withoutRefusal(state.refusedMaxQuantities, line?.resourceId),
    error: null,
  }
}

export function tripBuilderReducer(
  state: TripBuilderState,
  action: TripBuilderAction,
): TripBuilderState {
  switch (action.type) {
    case 'addLine': {
      // A trip trades a commodity once, so the other side takes the place of the first one.
      const existing = state.lines.find((line) => line.resourceId === action.resourceId)
      if (existing !== undefined) {
        return existing.side === action.side
          ? state
          : editLine(state, existing.key, { side: action.side, quantity: 0 })
      }
      return {
        ...state,
        lines: [
          ...state.lines,
          { key: state.nextKey, resourceId: action.resourceId, side: action.side, quantity: 0 },
        ],
        nextKey: state.nextKey + 1,
        retryKey: null,
        error: null,
        sentTrip: null,
      }
    }
    case 'setQuantity':
      return editLine(state, action.key, { quantity: action.quantity })
    case 'removeLine': {
      const line = state.lines.find((candidate) => candidate.key === action.key)
      return {
        ...state,
        lines: state.lines.filter((candidate) => candidate.key !== action.key),
        retryKey: null,
        refusedMaxQuantities: withoutRefusal(state.refusedMaxQuantities, line?.resourceId),
        error: null,
      }
    }
    case 'commitStarted':
      return {
        ...state,
        step: {
          kind: 'committing',
          lines: action.lines,
          idempotencyKey: action.idempotencyKey,
          movedFrom: state.step.kind === 'confirming' ? state.step.movedFrom : null,
        },
        error: null,
      }
    case 'quantityLimitRefused':
      return {
        ...state,
        step: { kind: 'editing' },
        retryKey: null,
        refusedMaxQuantities: Object.fromEntries(
          action.details.map((detail) => [detail.resource_id, detail.max_quantity]),
        ),
        refusedBy: action.code,
        error: null,
      }
    case 'requestFailed':
      if (state.step.kind !== 'committing') {
        return state
      }
      return state.step.movedFrom === null
        ? {
            ...state,
            step: { kind: 'editing' },
            retryKey: state.step.idempotencyKey,
            error: action.message,
          }
        : { ...state, step: { ...state.step, kind: 'confirming' }, error: action.message }
    case 'priceMoved':
      return state.step.kind === 'committing'
        ? {
            ...state,
            step: {
              kind: 'confirming',
              lines: action.details.map((detail) => ({
                resourceId: detail.resource_id,
                side: detail.side,
                quantity: detail.quantity,
                totalCredits: detail.total_credits,
                commissionCredits: detail.commission_credits,
              })),
              idempotencyKey: action.idempotencyKey,
              movedFrom: state.step.lines,
            },
            error: null,
          }
        : state
    case 'committed':
      return { ...initialTripBuilderState(), nextKey: state.nextKey, sentTrip: action.trip }
    case 'backToEditing':
      return { ...state, step: { kind: 'editing' }, retryKey: null, error: null }
  }
}
