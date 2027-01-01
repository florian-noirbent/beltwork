import { describe, expect, it } from 'vitest'
import { buildDeliveryTrip } from '../../test/fixtures/marketResponses'
import { toMarketTrip } from '../market/marketModels'
import {
  deliveryFormReducer,
  initialDeliveryFormState,
  type DeliveryFormState,
} from './deliveryForm'

/** A delivery of 10 units on its way to the API. */
function committing(): DeliveryFormState {
  const filled = deliveryFormReducer(initialDeliveryFormState, {
    type: 'setQuantity',
    quantity: 10,
  })
  return deliveryFormReducer(filled, { type: 'commitStarted', idempotencyKey: 'key-1' })
}

describe('deliveryFormReducer', () => {
  it('goes back to editing with the largest quantity that fits, until the quantity changes', () => {
    const refused = deliveryFormReducer(committing(), {
      type: 'demandLimitRefused',
      maxQuantity: 4,
    })

    expect(refused).toMatchObject({
      quantity: 10,
      step: { kind: 'editing' },
      refusedMaxQuantity: 4,
    })
    expect(
      deliveryFormReducer(refused, { type: 'setQuantity', quantity: 4 }).refusedMaxQuantity,
    ).toBeNull()
  })

  it('goes back to editing with the last instant on cycler_out_of_reach, until the next commit', () => {
    const refused = deliveryFormReducer(committing(), {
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
      deliveryFormReducer(refused, { type: 'commitStarted', idempotencyKey: 'key-2' }).outOfReach,
    ).toBeNull()
  })

  it('keeps the key of a commit that failed until the quantity changes', () => {
    const failed = deliveryFormReducer(committing(), { type: 'requestFailed', message: 'down' })

    expect(failed).toMatchObject({
      step: { kind: 'editing' },
      retryKey: 'key-1',
      error: 'down',
    })
    expect(deliveryFormReducer(failed, { type: 'setQuantity', quantity: 11 }).retryKey).toBeNull()
  })

  it('starts over once a trip is sent, and names it until the next quantity', () => {
    const trip = toMarketTrip(buildDeliveryTrip())
    const sent = deliveryFormReducer(committing(), { type: 'committed', trip })

    expect(sent).toEqual({ ...initialDeliveryFormState, sentTrip: trip })
    expect(deliveryFormReducer(sent, { type: 'setQuantity', quantity: 1 }).sentTrip).toBeNull()
  })
})
