import { describe, expect, it } from 'vitest'
import {
  deliveryBuilderReducer,
  initialDeliveryBuilderState,
  type ConfirmedDeliveryQuote,
  type DeliveryBuilderState,
} from './deliveryBuilder'

const QUOTE: ConfirmedDeliveryQuote = {
  lines: [
    {
      contractId: 'mars',
      resourceId: 'metal_plates',
      quantity: 10,
      rewardPerUnitCredits: 3_000,
      rewardCredits: 30_000,
    },
  ],
  rewardCredits: 30_000,
  departsAtMs: 0,
  arriveAtMs: 1_000,
  returnAtMs: 2_000,
}

function confirming(): DeliveryBuilderState {
  const withLine = deliveryBuilderReducer(initialDeliveryBuilderState('mars'), {
    type: 'setQuantity',
    key: 1,
    quantity: 10,
  })
  return deliveryBuilderReducer(withLine, {
    type: 'quoteSucceeded',
    quote: QUOTE,
    idempotencyKey: 'key-1',
  })
}

describe('deliveryBuilderReducer', () => {
  it('starts with a delivery line for the contract of the link, and holds delivery lines only', () => {
    const state = initialDeliveryBuilderState('mars')

    expect(state.lines).toEqual([{ key: 1, contractId: 'mars', quantity: 0 }])
    const twice = deliveryBuilderReducer(state, { type: 'addLine', contractId: 'mars' })
    expect(twice).toBe(state)
    const both = deliveryBuilderReducer(state, { type: 'addLine', contractId: 'moon' })
    // Every line names a contract; none has a side or a resource of a trade line.
    expect(both.lines.map((line) => Object.keys(line).sort())).toEqual([
      ['contractId', 'key', 'quantity'],
      ['contractId', 'key', 'quantity'],
    ])
  })

  it('goes back to editing with the largest quantity that fits on contract_demand_limit, until the line changes', () => {
    const refused = deliveryBuilderReducer(
      { ...confirming(), step: { kind: 'committing', quote: QUOTE, idempotencyKey: 'key-1' } },
      {
        type: 'demandLimitRefused',
        details: [
          {
            message: 'over',
            path: ['lines', 0],
            contract_id: 'mars',
            quantity: 10,
            max_quantity: 4,
          },
        ],
      },
    )

    expect(refused.step).toEqual({ kind: 'editing' })
    expect(refused.refusedMaxQuantities).toEqual({ mars: 4 })
    const edited = deliveryBuilderReducer(refused, { type: 'setQuantity', key: 1, quantity: 4 })
    expect(edited.refusedMaxQuantities).toEqual({})
  })

  it('goes back to editing with the last instant on cycler_out_of_reach', () => {
    const refused = deliveryBuilderReducer(
      { ...confirming(), step: { kind: 'committing', quote: QUOTE, idempotencyKey: 'key-1' } },
      {
        type: 'outOfReachRefused',
        detail: {
          message: 'late',
          last_delivery_at: '2027-01-10T23:00:00.000Z',
          closes_at: '2027-01-11T00:00:00.000Z',
        },
      },
    )

    expect(refused.step).toEqual({ kind: 'editing' })
    expect(refused.outOfReach).toEqual({
      lastDeliveryAtMs: Date.parse('2027-01-10T23:00:00.000Z'),
    })
    expect(deliveryBuilderReducer(refused, { type: 'quoteStarted' }).outOfReach).toBeNull()
  })

  it('keeps the confirmation and its key when a commit fails, and starts over after a trip', () => {
    const committing = deliveryBuilderReducer(confirming(), { type: 'commitStarted' })
    expect(committing.step).toMatchObject({ kind: 'committing', idempotencyKey: 'key-1' })

    const failed = deliveryBuilderReducer(committing, { type: 'requestFailed', message: 'down' })
    expect(failed.step).toMatchObject({ kind: 'confirming', idempotencyKey: 'key-1' })
    expect(failed.error).toBe('down')

    const fresh = deliveryBuilderReducer(failed, { type: 'newTrip' })
    expect(fresh.lines).toEqual([])
    expect(fresh.step).toEqual({ kind: 'editing' })
    expect(fresh.nextKey).toBe(failed.nextKey)
  })
})
