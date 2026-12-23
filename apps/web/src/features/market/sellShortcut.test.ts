import { describe, expect, it } from 'vitest'
import { buildHub, buildPricedHubCommodity } from '../../test/fixtures/marketResponses'
import { toMarketHub } from './marketModels'
import {
  hubForSale,
  MARKET_SELL_PARAM,
  marketSellPath,
  saleShortcutQuantity,
  saleShortcutTripBuilderState,
} from './sellShortcut'

describe('marketSellPath', () => {
  it('names the resource in the query string, encoded', () => {
    expect(marketSellPath('water')).toBe(`/market?${MARKET_SELL_PARAM}=water`)
    expect(marketSellPath('a b&c')).toBe('/market?sell=a+b%26c')
  })
})

describe('hubForSale', () => {
  const ares = toMarketHub(
    buildHub({ id: 'ares', commodities: [buildPricedHubCommodity('water', 1_000)] }),
  )
  const relay = toMarketHub(
    buildHub({ id: 'relay', commodities: [buildPricedHubCommodity('water', 400)] }),
  )
  const full = toMarketHub(
    buildHub({ id: 'full', commodities: [buildPricedHubCommodity('water', 2_000)] }),
  )
  const sellsOnly = toMarketHub(
    buildHub({
      id: 'sells_only',
      commodities: [buildPricedHubCommodity('water', 100, { hub_buys: false })],
    }),
  )

  it('picks the hub with the highest bid among those that buy the resource now', () => {
    expect(hubForSale([ares, relay], 'water')?.id).toBe('relay')
    expect(hubForSale([relay, ares], 'water')?.id).toBe('relay')
  })

  it('prefers a closer hub that pays at least 90% of the best bid', () => {
    const offer = (id: string, bidPriceCredits: number, legDurationMs: number | null) => ({
      ...ares,
      id,
      legDurationMs,
      commodities: ares.commodities.map((commodity) => ({ ...commodity, bidPriceCredits })),
    })
    const far = offer('far', 100, 900_000)

    expect(hubForSale([far, offer('near', 90, 300_000)], 'water')?.id).toBe('near')
    expect(hubForSale([far, offer('near', 89, 300_000)], 'water')?.id).toBe('far')
    expect(hubForSale([offer('low', 95, 900_000), far], 'water')?.id).toBe('far')
    expect(hubForSale([offer('one', 95, null), offer('two', 100, null)], 'water')?.id).toBe('two')
  })

  it('keeps the first hub on a tie', () => {
    const twin = { ...ares, id: 'twin' }
    expect(hubForSale([ares, twin], 'water')?.id).toBe('ares')
  })

  it('skips a hub whose stock is full, one that never buys, and one that does not trade it', () => {
    expect(hubForSale([full, sellsOnly, ares], 'water')?.id).toBe('ares')
    expect(hubForSale([full, sellsOnly], 'water')).toBeUndefined()
    expect(hubForSale([ares], 'metals')).toBeUndefined()
  })
})

describe('saleShortcutQuantity', () => {
  it('takes the least of what the station holds, a freighter carries and the hub buys', () => {
    expect(saleShortcutQuantity(200, 500, 1_000)).toBe(200)
    expect(saleShortcutQuantity(900, 500, 1_000)).toBe(500)
    expect(saleShortcutQuantity(900, 500, 120)).toBe(120)
    expect(saleShortcutQuantity(0, 500, 120)).toBe(0)
  })
})

describe('saleShortcutTripBuilderState', () => {
  it('holds one sale line of the resource with the quantity, still editing', () => {
    const state = saleShortcutTripBuilderState(10, 'water', 150)

    expect(state.lines).toEqual([{ key: 1, resourceId: 'water', side: 'sale', quantity: 150 }])
    expect(state.tolerancePermille).toBe(10)
    expect(state.step).toEqual({ kind: 'editing' })
  })
})
