import { describe, expect, it } from 'vitest'
import { buildDeliveryTrip } from '../../test/fixtures/marketResponses'
import { toMarketTrip } from '../market/marketModels'
import {
  deliveryBuilderReducer,
  initialDeliveryBuilderState,
  type DeliveryBuilderState,
} from './deliveryBuilder'

/** A delivery of 10 units on its way to the API. */
function committing(): DeliveryBuilderState {
  const withLine = deliveryBuilderReducer(initialDeliveryBuilderState('mars'), {
    type: 'setQuantity',
    key: 1,
    quantity: 10,
  })
  return deliveryBuilderReducer(withLine, { type: 'commitStarted', idempotencyKey: 'key-1' })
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
    const refused = deliveryBuilderReducer(committing(), {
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
    })

    expect(refused.step).toEqual({ kind: 'editing' })
    expect(refused.refusedMaxQuantities).toEqual({ mars: 4 })
    const edited = deliveryBuilderReducer(refused, { type: 'setQuantity', key: 1, quantity: 4 })
    expect(edited.refusedMaxQuantities).toEqual({})
  })

  it('goes back to editing with the last instant on cycler_out_of_reach', () => {
    const refused = deliveryBuilderReducer(committing(), {
      type: 'outOfReachRefused',
      detail: {
        message: 'late',
        last_delivery_at: '2027-01-10T23:00:00.000Z',
        closes_at: '2027-01-11T00:00:00.000Z',
      },
    })

    expect(refused.step).toEqual({ kind: 'editing' })
    expect(refused.outOfReach).toEqual({
      lastDeliveryAtMs: Date.parse('2027-01-10T23:00:00.000Z'),
    })
    expect(
      deliveryBuilderReducer(refused, { type: 'commitStarted', idempotencyKey: 'key-2' })
        .outOfReach,
    ).toBeNull()
  })

  it('keeps the key of a commit that failed until the lines change', () => {
    const failed = deliveryBuilderReducer(committing(), { type: 'requestFailed', message: 'down' })

    expect(failed.step).toEqual({ kind: 'editing' })
    expect(failed.retryKey).toBe('key-1')
    expect(failed.error).toBe('down')
    expect(
      deliveryBuilderReducer(failed, { type: 'setQuantity', key: 1, quantity: 11 }).retryKey,
    ).toBeNull()
  })

  it('starts over once a trip is sent, and names it until the next line', () => {
    const trip = toMarketTrip(buildDeliveryTrip())
    const sent = deliveryBuilderReducer(committing(), { type: 'committed', trip })

    expect(sent).toEqual({ ...initialDeliveryBuilderState(null), nextKey: 2, sentTrip: trip })
    expect(
      deliveryBuilderReducer(sent, { type: 'addLine', contractId: 'moon' }).sentTrip,
    ).toBeNull()
  })
})
