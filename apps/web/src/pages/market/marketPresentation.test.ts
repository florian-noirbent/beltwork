import { apiRoutes } from '@beltwork/contracts'
import { describe, expect, it } from 'vitest'
import { ApiRequestError } from '../../api/errors'
import { toMarketCommodity, toMarketTrip } from '../../features/market/marketModels'
import { buildPricedHubCommodity, buildTradeTrip } from '../../test/fixtures/marketResponses'
import {
  notBoughtMark,
  notSoldMark,
  tradeErrorMessage,
  tripCountdownText,
} from './marketPresentation'

describe('notBoughtMark and notSoldMark', () => {
  it('mark a full stock as not bought, an empty one as not sold, and a good the hub never buys', () => {
    expect(notBoughtMark(toMarketCommodity(buildPricedHubCommodity('water', 2_000)))).toBe(
      'Stock full: not buying',
    )
    expect(notSoldMark(toMarketCommodity(buildPricedHubCommodity('water', 0)))).toBe(
      'Stock empty: not selling',
    )
    expect(
      notBoughtMark(toMarketCommodity(buildPricedHubCommodity('water', 10, { hub_buys: false }))),
    ).toBe('Not bought here')
    const open = toMarketCommodity(buildPricedHubCommodity('water', 1_000))
    expect([notBoughtMark(open), notSoldMark(open)]).toEqual([null, null])
  })
})

describe('tripCountdownText', () => {
  const trip = toMarketTrip(buildTradeTrip())

  it('counts down to the arrival, then to the return', () => {
    expect(tripCountdownText(trip, trip.arriveAtMs - 65_000)).toBe('Outbound, arrives in 1m 05s')
    expect(tripCountdownText(trip, trip.arriveAtMs)).toBe('Returning, home in 5m 00s')
    expect(tripCountdownText(trip, trip.returnAtMs)).toBe('Docking')
    expect(tripCountdownText({ ...trip, phase: 'completed' }, trip.arriveAtMs)).toBe('Home')
  })
})

describe('tradeErrorMessage', () => {
  it('names a known refusal and falls back for anything else', () => {
    expect(
      tradeErrorMessage(new ApiRequestError(apiRoutes.trade.commitTrip, 409, 'insufficient_funds')),
    ).toBe('Your wallet cannot pay for the purchases.')
    expect(tradeErrorMessage(new Error('network'))).toBe('The request failed. Try again.')
  })

  it('says that a confirmation repeated with other limits was already sent', () => {
    expect(
      tradeErrorMessage(
        new ApiRequestError(apiRoutes.trade.commitTrip, 422, 'idempotency_key_reused'),
      ),
    ).toBe(
      'This trip was already sent with other limits. Check your trips before you send it again.',
    )
  })
})
