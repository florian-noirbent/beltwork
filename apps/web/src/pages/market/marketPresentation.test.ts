import { apiRoutes } from '@beltwork/contracts'
import { describe, expect, it } from 'vitest'
import { ApiRequestError } from '../../api/errors'
import { toMarketCommodity, toMarketTrip } from '../../features/market/marketModels'
import {
  buildDeliveryTrip,
  buildPricedHubCommodity,
  buildTradeTrip,
} from '../../test/fixtures/marketResponses'
import {
  hubOperatorName,
  notBoughtMark,
  notSoldMark,
  quantityLimitMessage,
  tradeErrorMessage,
  tripCountdownText,
  tripLineVerb,
} from './marketPresentation'

describe('hubOperatorName', () => {
  it('names each operator', () => {
    expect(hubOperatorName('mars')).toBe('Mars')
    expect(hubOperatorName('moon')).toBe('Moon')
  })
})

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

describe('tripLineVerb', () => {
  it('names a sale, a purchase and a delivery', () => {
    expect([tripLineVerb('sale'), tripLineVerb('purchase'), tripLineVerb('deliver')]).toEqual([
      'Sold',
      'Bought',
      'Delivered',
    ])
  })
})

describe('toMarketTrip', () => {
  it('maps a delivery trip to the cycler, without a hub and without commission', () => {
    expect(toMarketTrip(buildDeliveryTrip())).toEqual({
      id: buildDeliveryTrip().id,
      destination: 'cycler',
      hubId: null,
      meetingPoint: { x: 5_000, y: 4_500 },
      phase: 'outbound',
      launchedAtMs: Date.parse('2026-12-16T12:00:00.000Z'),
      arriveAtMs: Date.parse('2026-12-16T14:00:00.000Z'),
      returnAtMs: Date.parse('2026-12-16T16:00:00.000Z'),
      transitCredits: 30_000,
      lines: [
        {
          resourceId: 'station_parts',
          side: 'deliver',
          quantity: 10,
          totalCredits: 30_000,
          commissionCredits: 0,
        },
      ],
    })
    expect(toMarketTrip(buildTradeTrip())).toMatchObject({
      destination: 'hub',
      hubId: 'ares_depot',
    })
  })
})

describe('quantityLimitMessage', () => {
  it('says which cap refused a line and the largest quantity it allows', () => {
    expect(quantityLimitMessage('hub_stock_limit', 1_200)).toBe(
      'The hub can take at most 1,200 now.',
    )
    expect(quantityLimitMessage('hub_stock_limit', 0)).toBe('The hub takes none now.')
    expect(quantityLimitMessage('trade_size_limit', 600)).toBe(
      'One line moves at most 600 of this commodity at this hub. Send the rest on another trip.',
    )
    expect(quantityLimitMessage('player_buy_limit', 10)).toBe(
      'You have nearly reached your buy limit for this commodity at this hub: at most 10 more for now.',
    )
    expect(quantityLimitMessage('player_buy_limit', 0)).toBe(
      'You have reached your buy limit for this commodity at this hub. It frees up as your earlier purchases age; other hubs are not affected.',
    )
  })
})

describe('tradeErrorMessage', () => {
  it('names a known refusal and falls back for anything else', () => {
    expect(
      tradeErrorMessage(new ApiRequestError(apiRoutes.trade.commitTrip, 409, 'insufficient_funds')),
    ).toBe('Your wallet cannot pay for the purchases.')
    expect(tradeErrorMessage(new Error('network'))).toBe('The request failed. Try again.')
  })

  it('names the refusals of the market guards that offer no quantity', () => {
    expect(
      tradeErrorMessage(new ApiRequestError(apiRoutes.trade.commitTrip, 409, 'zero_proceeds')),
    ).toBe('A sale would pay nothing once the commission is taken.')
    expect(
      tradeErrorMessage(new ApiRequestError(apiRoutes.hub.createQuote, 429, 'rate_limited')),
    ).toBe('Too many market requests. Wait a moment and try again.')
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
