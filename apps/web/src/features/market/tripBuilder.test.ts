import { describe, expect, it } from 'vitest'
import { buildTradeTrip } from '../../test/fixtures/marketResponses'
import { toMarketTrip } from './marketModels'
import {
  commitLinesOf,
  filledLines,
  initialTripBuilderState,
  tripBuilderReducer,
  type PricedLine,
  type TripBuilderAction,
  type TripBuilderState,
} from './tripBuilder'

function run(state: TripBuilderState, ...actions: TripBuilderAction[]): TripBuilderState {
  return actions.reduce(tripBuilderReducer, state)
}

const PRICED: PricedLine[] = [
  { resourceId: 'water', side: 'sale', quantity: 10, totalCredits: 945, commissionCredits: 48 },
]

/** A sale of 10 water on its way to the API. */
function committing(): TripBuilderState {
  return run(
    initialTripBuilderState(),
    { type: 'addLine', resourceId: 'water', side: 'sale' },
    { type: 'setQuantity', key: 1, quantity: 10 },
    { type: 'commitStarted', lines: PRICED, idempotencyKey: 'key-1' },
  )
}

const MOVED: TripBuilderAction = {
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
}

describe('tripBuilderReducer', () => {
  it('holds a commodity once, and keeps only the filled lines to price', () => {
    const state = run(
      initialTripBuilderState(),
      { type: 'addLine', resourceId: 'water', side: 'sale' },
      { type: 'addLine', resourceId: 'water', side: 'sale' },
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

  it('turns a sale into an empty purchase when the player buys the same commodity', () => {
    const state = run(
      initialTripBuilderState(),
      { type: 'addLine', resourceId: 'water', side: 'sale' },
      { type: 'setQuantity', key: 1, quantity: 10 },
      { type: 'addLine', resourceId: 'water', side: 'purchase' },
    )

    expect(state.lines).toEqual([{ key: 1, resourceId: 'water', side: 'purchase', quantity: 0 }])
  })

  it('goes back to editing on hub_stock_limit with the largest quantity that fits, until the line changes', () => {
    const refused = run(committing(), {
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
    expect(run(refused, { type: 'setQuantity', key: 1, quantity: 4 }).refusedMaxQuantities).toEqual(
      {},
    )
  })

  it('asks for a confirmation on price_moved, with both prices and a new key', () => {
    expect(run(committing(), MOVED).step).toEqual({
      kind: 'confirming',
      idempotencyKey: 'key-2',
      lines: [{ ...PRICED[0], totalCredits: 900, commissionCredits: 45 }],
      movedFrom: PRICED,
    })
  })

  it('keeps the key of a commit that failed until the lines change', () => {
    const failed = run(committing(), { type: 'requestFailed', message: 'down' })

    expect(failed.step).toEqual({ kind: 'editing' })
    expect(failed.retryKey).toBe('key-1')
    expect(failed.error).toBe('down')
    expect(run(failed, { type: 'setQuantity', key: 1, quantity: 11 }).retryKey).toBeNull()
    expect(run(failed, { type: 'removeLine', key: 1 }).retryKey).toBeNull()
    expect(run(failed, { type: 'addLine', resourceId: 'metals', side: 'sale' }).retryKey).toBeNull()
  })

  it('stays at the confirmation with its key when the commit of a new price fails', () => {
    const moved = run(committing(), MOVED)
    const failed = run(
      moved,
      {
        type: 'commitStarted',
        lines: [{ ...PRICED[0], totalCredits: 900, commissionCredits: 45 }],
        idempotencyKey: 'key-2',
      },
      { type: 'requestFailed', message: 'down' },
    )

    expect(failed.step).toEqual(moved.step)
    expect(failed.error).toBe('down')
    expect(run(failed, { type: 'backToEditing' }).lines).toEqual(moved.lines)
  })

  it('starts over once a trip is sent, and names it until the next line', () => {
    const trip = toMarketTrip(buildTradeTrip())
    const sent = run(committing(), { type: 'committed', trip })

    expect(sent).toEqual({ ...initialTripBuilderState(), nextKey: 2, sentTrip: trip })
    expect(run(sent, { type: 'addLine', resourceId: 'metals', side: 'sale' }).sentTrip).toBeNull()
  })
})

describe('commitLinesOf', () => {
  it('sends each line with its estimate adjusted by the tolerance', () => {
    expect(
      commitLinesOf(
        [
          ...PRICED,
          {
            resourceId: 'metals',
            side: 'purchase',
            quantity: 5,
            totalCredits: 501,
            commissionCredits: 0,
          },
        ],
        10,
      ),
    ).toEqual([
      { resourceId: 'water', side: 'sale', quantity: 10, limitTotalCredits: 935 },
      { resourceId: 'metals', side: 'purchase', quantity: 5, limitTotalCredits: 507 },
    ])
  })
})
