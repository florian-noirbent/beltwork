import { describe, expect, it } from 'vitest'
import { buildTradeQuoteResponse, buildTradeTrip } from '../../test/fixtures/marketResponses'
import { toMarketTrip } from './marketModels'
import {
  clampTolerancePermille,
  commitLinesOf,
  confirmedQuoteOf,
  filledLines,
  initialTripBuilderState,
  quoteTotals,
  tripBuilderReducer,
  type TripBuilderAction,
  type TripBuilderState,
} from './tripBuilder'

/** Applies actions one after the other from the first state, with a tolerance of 1 percent. */
function run(...actions: TripBuilderAction[]): TripBuilderState {
  return actions.reduce(tripBuilderReducer, initialTripBuilderState(10))
}

const quote = confirmedQuoteOf(buildTradeQuoteResponse())

/** A builder with one sale of 10 water, at the confirmation step. */
function confirming(): TripBuilderState {
  return run(
    { type: 'addLine', resourceId: 'water', side: 'sale' },
    { type: 'setQuantity', key: 1, quantity: 10 },
    { type: 'quoteStarted' },
    { type: 'quoteSucceeded', quote, idempotencyKey: 'key-1' },
  )
}

describe('tripBuilderReducer', () => {
  it('adds a commodity once, and keeps only the filled lines to price', () => {
    const state = run(
      { type: 'addLine', resourceId: 'water', side: 'sale' },
      { type: 'addLine', resourceId: 'water', side: 'purchase' },
      { type: 'addLine', resourceId: 'metals', side: 'purchase' },
      { type: 'setQuantity', key: 2, quantity: 40 },
    )

    expect(state.lines).toEqual([
      { key: 1, resourceId: 'water', side: 'sale', quantity: 0 },
      { key: 2, resourceId: 'metals', side: 'purchase', quantity: 40 },
    ])
    expect(filledLines(state.lines)).toEqual([
      { resourceId: 'metals', side: 'purchase', quantity: 40 },
    ])
  })

  it('goes back to editing on hub_stock_limit with the largest quantity that fits, until the line changes', () => {
    const refused = tripBuilderReducer(confirming(), {
      type: 'quantityLimitRefused',
      code: 'hub_stock_limit',
      details: [
        {
          message: 'water: the hub can take at most 4',
          path: ['lines', 0],
          resource_id: 'water',
          side: 'sale',
          quantity: 10,
          max_quantity: 4,
        },
      ],
    })

    expect(refused.step).toEqual({ kind: 'editing' })
    expect(refused.refusedMaxQuantities).toEqual({ water: 4 })
    expect(refused.refusedBy).toBe('hub_stock_limit')
    expect(
      tripBuilderReducer(refused, { type: 'setQuantity', key: 1, quantity: 4 })
        .refusedMaxQuantities,
    ).toEqual({})
  })

  it('stays at the confirmation on price_moved, with the fresh prices and a new key', () => {
    const committing = tripBuilderReducer(confirming(), { type: 'commitStarted' })
    const moved = tripBuilderReducer(committing, {
      type: 'priceMoved',
      idempotencyKey: 'key-2',
      details: [
        {
          message: 'water moved',
          path: ['lines', 0],
          resource_id: 'water',
          side: 'sale',
          quantity: 10,
          total_credits: 900,
          commission_credits: 45,
          limit_total_credits: 935,
          moved: true,
        },
      ],
    })

    expect(moved.step).toEqual({
      kind: 'confirming',
      idempotencyKey: 'key-2',
      priceMoved: true,
      quote: {
        ...quote,
        lines: [
          {
            resourceId: 'water',
            side: 'sale',
            quantity: 10,
            totalCredits: 900,
            commissionCredits: 45,
          },
        ],
      },
    })
  })

  it('keeps the confirmation and its key when a commit fails for another reason', () => {
    const committing = tripBuilderReducer(confirming(), { type: 'commitStarted' })

    const failed = tripBuilderReducer(committing, {
      type: 'requestFailed',
      message: 'Every freighter is away.',
    })

    expect(failed.step).toMatchObject({ kind: 'confirming', idempotencyKey: 'key-1' })
    expect(failed.error).toBe('Every freighter is away.')
  })

  it('shows the committed trip, then starts a new one with the same tolerance', () => {
    const trip = toMarketTrip(buildTradeTrip())
    const committed = tripBuilderReducer(
      tripBuilderReducer(
        tripBuilderReducer(confirming(), { type: 'setTolerance', tolerancePermille: 25 }),
        { type: 'commitStarted' },
      ),
      { type: 'committed', trip },
    )

    expect(committed.step).toEqual({ kind: 'committed', trip })
    const next = tripBuilderReducer(committed, { type: 'newTrip' })
    expect(next.lines).toEqual([])
    expect(next.step).toEqual({ kind: 'editing' })
    expect(next.tolerancePermille).toBe(25)
  })
})

describe('commitLinesOf', () => {
  it('sends each line with its estimate adjusted by the tolerance', () => {
    expect(commitLinesOf(quote, 10)).toEqual([
      { resourceId: 'water', side: 'sale', quantity: 10, limitTotalCredits: 935 },
    ])
    expect(
      commitLinesOf(
        {
          ...quote,
          lines: [
            {
              resourceId: 'metals',
              side: 'purchase',
              quantity: 5,
              totalCredits: 501,
              commissionCredits: 0,
            },
          ],
        },
        10,
      ),
    ).toEqual([{ resourceId: 'metals', side: 'purchase', quantity: 5, limitTotalCredits: 507 }])
  })
})

describe('quoteTotals', () => {
  it('sums the sales, their commissions and the purchases', () => {
    expect(
      quoteTotals([
        ...quote.lines,
        {
          resourceId: 'metals',
          side: 'purchase',
          quantity: 5,
          totalCredits: 501,
          commissionCredits: 0,
        },
      ]),
    ).toEqual({
      grossProceedsCredits: 945,
      commissionCredits: 48,
      netProceedsCredits: 897,
      purchaseCostCredits: 501,
    })
  })
})

describe('clampTolerancePermille', () => {
  it('keeps a whole number of thousandths in [0, 1000)', () => {
    expect(clampTolerancePermille(12.4)).toBe(12)
    expect(clampTolerancePermille(-5)).toBe(0)
    expect(clampTolerancePermille(1_500)).toBe(999)
    expect(clampTolerancePermille(Number.NaN)).toBe(0)
  })
})
