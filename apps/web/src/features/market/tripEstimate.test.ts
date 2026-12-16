import { quoteTrip } from '@beltwork/domain'
import { describe, expect, it } from 'vitest'
import {
  buildHub,
  buildPricedHubCommodity,
  buildDeliveryTrip,
  buildTradeTrip,
} from '../../test/fixtures/marketResponses'
import { toMarketHub, toMarketTrip } from './marketModels'
import {
  activeTripCount,
  cargoLoad,
  estimateTrip,
  hubStateOf,
  limitTotalCredits,
} from './tripEstimate'

const hub = toMarketHub(buildHub())

describe('limitTotalCredits', () => {
  it('lowers the least proceeds of a sale by the tolerance, rounded down', () => {
    // 945 * 990 / 1000 = 935.55
    expect(limitTotalCredits('sale', 945, 10)).toBe(935)
  })

  it('raises the highest cost of a purchase by the tolerance, rounded up', () => {
    // 1003 * 1010 / 1000 = 1013.03
    expect(limitTotalCredits('purchase', 1003, 10)).toBe(1014)
  })

  it('sends the estimate itself with no tolerance', () => {
    expect(limitTotalCredits('sale', 945, 0)).toBe(945)
    expect(limitTotalCredits('purchase', 945, 0)).toBe(945)
  })

  it('is exact on whole numbers: a round product is not moved', () => {
    expect(limitTotalCredits('sale', 1000, 10)).toBe(990)
    expect(limitTotalCredits('purchase', 1000, 10)).toBe(1010)
  })
})

describe('estimateTrip', () => {
  it('prices the lines as the domain does on the stocks of the feed', () => {
    const lines = [
      { resourceId: 'water', side: 'sale' as const, quantity: 120 },
      { resourceId: 'metals', side: 'purchase' as const, quantity: 40 },
    ]

    const estimate = estimateTrip(hub, lines, 0.05)

    const expected = quoteTrip(hubStateOf(hub), lines, 0.05, null)
    expect(expected.ok).toBe(true)
    expect(estimate).toEqual({ kind: 'priced', quote: expected.ok ? expected.quote : null })
  })

  it('leaves out the lines with no quantity yet, and is empty without any', () => {
    expect(estimateTrip(hub, [{ resourceId: 'water', side: 'sale', quantity: 0 }], 0.05)).toEqual({
      kind: 'empty',
    })
    const estimate = estimateTrip(
      hub,
      [
        { resourceId: 'water', side: 'sale', quantity: 0 },
        { resourceId: 'metals', side: 'sale', quantity: 5 },
      ],
      0.05,
    )
    expect(estimate.kind === 'priced' ? estimate.quote.lines.length : null).toBe(1)
  })

  it('gives the largest quantity that fits each line the stock cannot take', () => {
    const estimate = estimateTrip(
      hub,
      [
        { resourceId: 'water', side: 'sale', quantity: 1_500 },
        { resourceId: 'metals', side: 'purchase', quantity: 1_200 },
      ],
      0.05,
    )

    expect(estimate).toEqual({
      kind: 'stock_limit',
      maxQuantities: new Map([
        ['water', 1_000],
        ['metals', 1_000],
      ]),
    })
  })

  it('refuses a sale of a commodity the hub does not buy', () => {
    const sellOnly = toMarketHub(
      buildHub({ commodities: [buildPricedHubCommodity('water', 1_000, { hub_buys: false })] }),
    )

    expect(estimateTrip(sellOnly, [{ resourceId: 'water', side: 'sale', quantity: 1 }], 0)).toEqual(
      { kind: 'not_traded', resourceIds: ['water'] },
    )
  })
})

describe('estimateTrip and the market guards', () => {
  it('refuses a sale that would pay nothing once the commission is taken', () => {
    const [water] = hub.commodities
    if (water === undefined) {
      throw new Error('the fixture hub trades water')
    }
    const worthless = {
      ...hub,
      commodities: [{ ...water, parameters: { ...water.parameters, basePrice: 0.001 } }],
    }

    expect(
      estimateTrip(worthless, [{ resourceId: 'water', side: 'sale', quantity: 1 }], 0.05),
    ).toEqual({ kind: 'zero_proceeds', resourceIds: ['water'] })
  })

  it('leaves the line cap and the buy cap to the quote route', () => {
    const [water] = hub.commodities
    // A line of the whole target stock: far above any cap of max_trade_ratio below 1.
    const quantity = water?.parameters.targetStock ?? 0
    const estimate = estimateTrip(hub, [{ resourceId: 'water', side: 'purchase', quantity }], 0)
    expect(estimate.kind).not.toBe('stock_limit')
    expect(estimate.kind).toBe('priced')
  })
})

describe('cargoLoad', () => {
  it('sums the sales on the outbound leg and the purchases on the return leg', () => {
    expect(
      cargoLoad([
        { resourceId: 'water', side: 'sale', quantity: 120 },
        { resourceId: 'metals', side: 'purchase', quantity: 40 },
        { resourceId: 'conductors', side: 'sale', quantity: 0 },
      ]),
    ).toEqual({ outboundUnits: 120, returnUnits: 40 })
  })
})

describe('activeTripCount', () => {
  it('counts the trips that are not completed, delivery trips included', () => {
    const trips = [
      toMarketTrip(buildTradeTrip()),
      toMarketTrip(buildTradeTrip({ phase: 'returning' })),
      toMarketTrip(buildTradeTrip({ phase: 'completed' })),
      toMarketTrip(buildDeliveryTrip()),
    ]

    expect(activeTripCount(trips)).toBe(3)
  })
})
