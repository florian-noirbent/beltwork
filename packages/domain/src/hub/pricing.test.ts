import { describe, expect, it } from 'vitest'
import { DomainError } from '../errors.js'
import { hubBuysCommodity, type HubCommodityParameters } from './parameters.js'
import {
  askPrice,
  bidPrice,
  curveValue,
  priceRange,
  purchaseValue,
  quotePurchase,
  quoteSale,
  saleValue,
  spotPrice,
  tradableQuantities,
  valueErrorBound,
} from './pricing.js'

/** The worked example of the hub market design (roadmap section 12, point 2). */
const EXAMPLE: HubCommodityParameters = {
  targetStock: 10_000,
  maxStock: 20_000,
  basePrice: 100,
  elasticity: 1,
  spread: 0.1,
}

describe('hub pricing: the worked example of the design', () => {
  it('prices at base price at target stock, with the spread around it', () => {
    expect(spotPrice(EXAMPLE, 10_000)).toBe(100)
    expect(bidPrice(EXAMPLE, 10_000)).toBeCloseTo(95, 10)
    expect(askPrice(EXAMPLE, 10_000)).toBeCloseTo(105, 10)
  })

  it('pays 90 404 credits for 1 000 units sold at target stock, and the spot falls to 90.48', () => {
    expect(curveValue(EXAMPLE, 10_000, 11_000)).toBeCloseTo(95_162.58, 2)
    expect(saleValue(EXAMPLE, 10_000, 1_000)).toBeCloseTo(90_404.45, 2)
    const quote = quoteSale(EXAMPLE, 10_000, 1_000)
    expect(quote).toEqual({
      ok: true,
      totalCredits: 90_404,
      stockAfter: 11_000,
      spotPriceAfter: expect.closeTo(90.48, 2) as number,
    })
  })

  it('charges 110 430 credits for 1 000 units bought at target stock', () => {
    expect(curveValue(EXAMPLE, 9_000, 10_000)).toBeCloseTo(105_170.92, 2)
    expect(purchaseValue(EXAMPLE, 10_000, 1_000)).toBeCloseTo(110_429.46, 2)
    const quote = quotePurchase(EXAMPLE, 10_000, 1_000)
    expect(quote).toMatchObject({ ok: true, totalCredits: 110_430, stockAfter: 9_000 })
  })

  it('shows the price range 34.95 to 285.42: the bid at max stock and the ask at zero', () => {
    const range = priceRange(EXAMPLE)
    expect(range.lowestBid).toBeCloseTo(34.95, 2)
    expect(range.highestAsk).toBeCloseTo(285.42, 2)
  })

  it('pays out about 600 500 credits at most from target stock, less than P0 * S0 / k', () => {
    const bound = saleValue(EXAMPLE, 10_000, 10_000)
    expect(bound).toBeCloseTo(600_514.53, 2)
    expect(bound).toBeLessThan((100 * 10_000) / 1)
  })

  it('evaluates the integral without cancellation for one unit', () => {
    // One unit at target stock: (P0 * S0 / k) * (1 - exp(-k / S0)), close to the spot price.
    expect(curveValue(EXAMPLE, 10_000, 10_001)).toBeCloseTo(99.995_000_166_66, 9)
    expect(curveValue(EXAMPLE, 10_000, 10_000)).toBe(0)
    // With a target stock of 100 million, exp(1e-8) - 1 would lose half of its digits.
    const deep = { ...EXAMPLE, targetStock: 100_000_000, maxStock: 200_000_000 }
    expect(curveValue(deep, 100_000_000, 100_000_001)).toBeCloseTo(99.999_999_5, 10)
  })

  it('reports an error bound far below one credit for the example totals', () => {
    const value = curveValue(EXAMPLE, 10_000, 20_000)
    expect(valueErrorBound(EXAMPLE, 20_000, value)).toBeLessThan(1e-7)
    expect(valueErrorBound(EXAMPLE, 20_000, value)).toBeGreaterThan(0)
  })
})

describe('hub stock limits', () => {
  it('reports the largest sale and purchase the hub accepts', () => {
    expect(tradableQuantities(EXAMPLE, 10_000)).toEqual({ maxSale: 10_000, maxPurchase: 10_000 })
    expect(tradableQuantities(EXAMPLE, 20_000)).toEqual({ maxSale: 0, maxPurchase: 20_000 })
    expect(tradableQuantities(EXAMPLE, 0)).toEqual({ maxSale: 20_000, maxPurchase: 0 })
    expect(tradableQuantities(EXAMPLE, 25_000)).toEqual({ maxSale: 0, maxPurchase: 25_000 })
  })

  it('treats an absent hubBuys as true', () => {
    expect(tradableQuantities({ ...EXAMPLE, hubBuys: true }, 10_000)).toEqual(
      tradableQuantities(EXAMPLE, 10_000),
    )
    expect(hubBuysCommodity(EXAMPLE)).toBe(true)
    expect(hubBuysCommodity({ ...EXAMPLE, hubBuys: true })).toBe(true)
    expect(hubBuysCommodity({ ...EXAMPLE, hubBuys: false })).toBe(false)
  })

  it('leaves nothing the hub can still buy of a commodity it does not buy, at any stock', () => {
    const sellOnly = { ...EXAMPLE, hubBuys: false }
    for (const stock of [0, 10_000, 20_000, 25_000]) {
      expect(tradableQuantities(sellOnly, stock)).toEqual({ maxSale: 0, maxPurchase: stock })
    }
    expect(quoteSale(sellOnly, 0, 1)).toEqual({
      ok: false,
      refusal: { code: 'hub_stock_limit', maxQuantity: 0 },
    })
  })

  it('prices a purchase of a commodity the hub does not buy as usual', () => {
    const sellOnly = { ...EXAMPLE, hubBuys: false }
    expect(quotePurchase(sellOnly, 10_000, 1_000)).toEqual(quotePurchase(EXAMPLE, 10_000, 1_000))
    expect(priceRange(sellOnly)).toEqual(priceRange(EXAMPLE))
    expect(spotPrice(sellOnly, 7_000)).toBe(spotPrice(EXAMPLE, 7_000))
  })

  it('refuses a sale above max stock as a whole, with the largest quantity that fits', () => {
    expect(quoteSale(EXAMPLE, 19_000, 1_001)).toEqual({
      ok: false,
      refusal: { code: 'hub_stock_limit', maxQuantity: 1_000 },
    })
    expect(quoteSale(EXAMPLE, 19_000, 1_000)).toMatchObject({ ok: true, stockAfter: 20_000 })
  })

  it('refuses a purchase of more than the stock, with the stock as the largest quantity', () => {
    expect(quotePurchase(EXAMPLE, 500, 501)).toEqual({
      ok: false,
      refusal: { code: 'hub_stock_limit', maxQuantity: 500 },
    })
    expect(quotePurchase(EXAMPLE, 500, 500)).toMatchObject({ ok: true, stockAfter: 0 })
  })

  it('refuses every sale above max stock and still sells there, after a retune', () => {
    const retuned = { ...EXAMPLE, maxStock: 8_000 }
    expect(quoteSale(retuned, 10_000, 1)).toEqual({
      ok: false,
      refusal: { code: 'hub_stock_limit', maxQuantity: 0 },
    })
    expect(quotePurchase(retuned, 10_000, 1_000)).toMatchObject({
      ok: true,
      totalCredits: 110_430,
      stockAfter: 9_000,
    })
  })
})

describe('hub pricing input checks', () => {
  const invalidParameters: [string, Partial<HubCommodityParameters>][] = [
    ['a target stock of zero', { targetStock: 0 }],
    ['a fractional target stock', { targetStock: 10.5 }],
    ['a max stock of zero', { maxStock: 0 }],
    ['a base price of zero', { basePrice: 0 }],
    ['an infinite base price', { basePrice: Number.POSITIVE_INFINITY }],
    ['an elasticity of zero', { elasticity: 0 }],
    ['a negative spread', { spread: -0.1 }],
    ['a spread of 2', { spread: 2 }],
    ['a NaN spread', { spread: Number.NaN }],
    ['a hubBuys that is not a boolean', { hubBuys: 'false' as unknown as boolean }],
  ]

  it.each(invalidParameters)('refuses %s with invalid_hub_parameters', (_label, change) => {
    const parameters = { ...EXAMPLE, ...change }
    expect(() => spotPrice(parameters, 0)).toThrowError(
      expect.objectContaining({ code: 'invalid_hub_parameters' }) as Error,
    )
    expect(() => priceRange(parameters)).toThrowError(DomainError)
  })

  it('refuses a stock that is negative or not whole', () => {
    for (const stock of [-1, 0.5, Number.NaN]) {
      expect(() => quoteSale(EXAMPLE, stock, 1)).toThrowError(
        expect.objectContaining({ code: 'invalid_hub_parameters' }) as Error,
      )
    }
  })

  it('refuses a quantity that is not a whole number of at least 1', () => {
    for (const quantity of [0, -1, 1.5, Number.POSITIVE_INFINITY]) {
      expect(() => quoteSale(EXAMPLE, 10_000, quantity)).toThrowError(
        expect.objectContaining({ code: 'invalid_trade_input' }) as Error,
      )
      expect(() => quotePurchase(EXAMPLE, 10_000, quantity)).toThrowError(
        expect.objectContaining({ code: 'invalid_trade_input' }) as Error,
      )
    }
  })

  it('refuses an integral whose upper stock is below its lower stock', () => {
    expect(() => curveValue(EXAMPLE, 2, 1)).toThrowError(
      expect.objectContaining({ code: 'invalid_hub_parameters' }) as Error,
    )
  })

  it('charges at least one credit for a purchase whose evaluation underflows to zero', () => {
    // Stock 200 times the target at an elasticity of 5: the spot price is 100 * exp(-995).
    const steep = { ...EXAMPLE, targetStock: 1, maxStock: 1_000, elasticity: 5 }
    expect(purchaseValue(steep, 200, 5)).toBe(0)
    expect(quotePurchase(steep, 200, 5)).toMatchObject({ ok: true, totalCredits: 1 })
    expect(quoteSale(steep, 200, 5)).toMatchObject({ ok: true, totalCredits: 0 })
  })

  it('prices with a max stock below the target stock, which the config schema rules out', () => {
    const low = { ...EXAMPLE, maxStock: 5_000 }
    expect(priceRange(low).lowestBid).toBeCloseTo(95 * Math.exp(0.5), 9)
    expect(quoteSale(low, 4_000, 1_001)).toEqual({
      ok: false,
      refusal: { code: 'hub_stock_limit', maxQuantity: 1_000 },
    })
    expect(quoteSale(low, 4_000, 1_000)).toMatchObject({ ok: true, stockAfter: 5_000 })
    expect(quotePurchase(low, 10_000, 1_000)).toMatchObject({ ok: true, totalCredits: 110_430 })
  })

  it('refuses a total that is not a safe whole number of credits', () => {
    const huge = { ...EXAMPLE, basePrice: 1e300 }
    expect(() => quoteSale(huge, 10_000, 1)).toThrowError(
      expect.objectContaining({ code: 'invalid_hub_parameters' }) as Error,
    )
  })
})
