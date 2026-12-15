import fc from 'fast-check'
import { afterAll, describe, expect, it } from 'vitest'
import type { HubCommodityParameters } from './parameters.js'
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
  type LineQuoteResult,
} from './pricing.js'

/**
 * Parameters in a range wider than any config will use. `maxStock` is at least `targetStock`, as
 * a hub that starts at target stock needs. The changed-parameters test also lowers the `maxStock`
 * of its new parameters, to below the target stock too.
 */
function parametersArbitrary(maxTargetStock: number): fc.Arbitrary<HubCommodityParameters> {
  return fc
    .record({
      targetStock: fc.integer({ min: 1, max: maxTargetStock }),
      headroom: fc.double({ min: 0, max: 3, noNaN: true }),
      basePrice: fc.double({ min: 1, max: 10_000, noNaN: true }),
      elasticity: fc.double({ min: 0.05, max: 5, noNaN: true }),
      spread: fc.double({ min: 0, max: 0.5, noNaN: true }),
    })
    .map(({ targetStock, headroom, ...rest }) => ({
      ...rest,
      targetStock,
      maxStock: targetStock + Math.floor(targetStock * headroom),
    }))
}

const parameters = parametersArbitrary(1_000_000)

/** Parameters with small stocks, so that random sequences of trades reach both stock limits. */
const smallParameters = parametersArbitrary(2_000)

function accepted(result: LineQuoteResult): Extract<LineQuoteResult, { ok: true }> {
  if (!result.ok) {
    throw new Error(`expected an accepted quote, got ${JSON.stringify(result)}`)
  }
  return result
}

function isNearWholeNumber(
  params: HubCommodityParameters,
  upperStock: number,
  value: number,
): boolean {
  return Math.abs(value - Math.round(value)) <= valueErrorBound(params, upperStock, value)
}

/** A quantity of at least 2 and up to nine cut points inside it, which split it into parts. */
function splitArbitrary(quantity: number): fc.Arbitrary<number[]> {
  return fc.uniqueArray(fc.integer({ min: 1, max: quantity - 1 }), { maxLength: 9 }).map((cuts) => {
    const sorted = [...cuts].sort((left, right) => left - right)
    return [...sorted, quantity].map((cut, index) => cut - (index === 0 ? 0 : sorted[index - 1]!))
  })
}

describe('spot price', () => {
  it('falls as the stock rises and equals the base price at target stock', () => {
    fc.assert(
      fc.property(
        parameters.chain((params) =>
          fc.tuple(
            fc.constant(params),
            fc.integer({ min: 0, max: 2 * params.maxStock }),
            fc.integer({ min: 1, max: 2 * params.maxStock }),
          ),
        ),
        ([params, stock, step]) => {
          expect(spotPrice(params, stock + step)).toBeLessThan(spotPrice(params, stock))
          expect(spotPrice(params, params.targetStock)).toBe(params.basePrice)
        },
      ),
    )
  })

  it('stays in the price range, with the bid and the ask, for every stock up to max stock', () => {
    fc.assert(
      fc.property(
        parameters.chain((params) =>
          fc.tuple(fc.constant(params), fc.integer({ min: 0, max: params.maxStock })),
        ),
        ([params, stock]) => {
          const { lowestBid, highestAsk } = priceRange(params)
          const bid = bidPrice(params, stock)
          const spot = spotPrice(params, stock)
          const ask = askPrice(params, stock)
          expect(lowestBid).toBeGreaterThan(0)
          expect(lowestBid).toBeLessThanOrEqual(bid)
          expect(bid).toBeLessThanOrEqual(spot)
          expect(spot).toBeLessThanOrEqual(ask)
          expect(ask).toBeLessThanOrEqual(highestAsk)
        },
      ),
    )
  })
})

describe('stock limits', () => {
  it('accept exactly the trades that keep the stock in [0, max stock], and name what fits', () => {
    fc.assert(
      fc.property(
        parameters.chain((params) =>
          fc.tuple(
            fc.constant(params),
            fc.integer({ min: 0, max: params.maxStock }),
            fc.integer({ min: 1, max: 2 * params.maxStock }),
          ),
        ),
        ([params, stock, quantity]) => {
          const { maxSale, maxPurchase } = tradableQuantities(params, stock)

          const sale = quoteSale(params, stock, quantity)
          if (stock + quantity > params.maxStock) {
            expect(sale).toEqual({
              ok: false,
              refusal: { code: 'hub_stock_limit', maxQuantity: params.maxStock - stock },
            })
          } else {
            expect(accepted(sale).stockAfter).toBe(stock + quantity)
          }
          if (maxSale > 0) {
            const largest = accepted(quoteSale(params, stock, maxSale))
            expect(largest.stockAfter).toBe(params.maxStock)
          }

          const purchase = quotePurchase(params, stock, quantity)
          if (quantity > stock) {
            expect(purchase).toEqual({
              ok: false,
              refusal: { code: 'hub_stock_limit', maxQuantity: stock },
            })
          } else {
            expect(accepted(purchase).stockAfter).toBe(stock - quantity)
          }
          if (maxPurchase > 0) {
            expect(accepted(quotePurchase(params, stock, maxPurchase)).stockAfter).toBe(0)
          }
        },
      ),
    )
  })
})

describe('path independence', () => {
  /**
   * Share of runs in which a real-valued total lies within its evaluation error of a whole number.
   * Each such run may round one credit to either side, so the test allows one more credit. The
   * error is about 1e-13 of the total, so these runs should almost never happen: more than one in
   * a hundred means the bound is wrong or the evaluation lost precision.
   */
  const MAX_NEAR_WHOLE_SHARE = 0.01
  const runs = { total: 0, nearWhole: 0 }

  afterAll(() => {
    expect(runs.total).toBeGreaterThan(0)
    expect(runs.nearWhole / runs.total).toBeLessThanOrEqual(MAX_NEAR_WHOLE_SHARE)
  })

  const saleCase = parameters
    .filter((params) => params.maxStock >= 2)
    .chain((params) =>
      fc.tuple(fc.constant(params), fc.integer({ min: 0, max: params.maxStock - 2 })),
    )
    .chain(([params, stock]) =>
      fc
        .integer({ min: 2, max: Math.min(params.maxStock - stock, 50_000) })
        .chain((quantity) =>
          fc.tuple(fc.constant(params), fc.constant(stock), splitArbitrary(quantity)),
        ),
    )

  const purchaseCase = parameters
    .filter((params) => params.maxStock >= 2)
    .chain((params) => fc.tuple(fc.constant(params), fc.integer({ min: 2, max: params.maxStock })))
    .chain(([params, stock]) =>
      fc
        .integer({ min: 2, max: Math.min(stock, 50_000) })
        .chain((quantity) =>
          fc.tuple(fc.constant(params), fc.constant(stock), splitArbitrary(quantity)),
        ),
    )

  it('a sale cut into parts ends at the same stock and never pays more, by at most n - 1', () => {
    fc.assert(
      fc.property(saleCase, ([params, stock, parts]) => {
        const quantity = parts.reduce((sum, part) => sum + part, 0)
        const single = accepted(quoteSale(params, stock, quantity))
        let nearWhole = isNearWholeNumber(
          params,
          stock + quantity,
          saleValue(params, stock, quantity),
        )

        let current = stock
        let partsTotal = 0
        for (const part of parts) {
          nearWhole ||= isNearWholeNumber(params, current + part, saleValue(params, current, part))
          const quote = accepted(quoteSale(params, current, part))
          partsTotal += quote.totalCredits
          current = quote.stockAfter
        }

        const slack = nearWhole ? 1 : 0
        runs.total += 1
        runs.nearWhole += slack
        expect(current).toBe(single.stockAfter)
        expect(partsTotal).toBeLessThanOrEqual(single.totalCredits + slack)
        expect(single.totalCredits - partsTotal).toBeLessThanOrEqual(parts.length - 1 + slack)
      }),
      { numRuns: 500 },
    )
  })

  it('a purchase cut into parts ends at the same stock and never costs less, by at most n - 1', () => {
    fc.assert(
      fc.property(purchaseCase, ([params, stock, parts]) => {
        const quantity = parts.reduce((sum, part) => sum + part, 0)
        const single = accepted(quotePurchase(params, stock, quantity))
        let nearWhole = isNearWholeNumber(params, stock, purchaseValue(params, stock, quantity))

        let current = stock
        let partsTotal = 0
        for (const part of parts) {
          nearWhole ||= isNearWholeNumber(params, current, purchaseValue(params, current, part))
          const quote = accepted(quotePurchase(params, current, part))
          partsTotal += quote.totalCredits
          current = quote.stockAfter
        }

        const slack = nearWhole ? 1 : 0
        runs.total += 1
        runs.nearWhole += slack
        expect(current).toBe(single.stockAfter)
        expect(partsTotal).toBeGreaterThanOrEqual(single.totalCredits - slack)
        expect(partsTotal - single.totalCredits).toBeLessThanOrEqual(parts.length - 1 + slack)
      }),
      { numRuns: 500 },
    )
  })
})

describe('what players can gain from a hub', () => {
  const tradeArbitrary = fc.record({
    actor: fc.integer({ min: 0, max: 3 }),
    side: fc.constantFrom('sale' as const, 'purchase' as const),
    quantity: fc.integer({ min: 1, max: 1_500 }),
  })

  const sequenceCase = fc.tuple(smallParameters, fc.array(tradeArbitrary, { maxLength: 60 }))

  /** Plays the trades from target stock and skips the ones the stock limits refuse. */
  function play(
    params: HubCommodityParameters,
    trades: readonly { actor: number; side: 'sale' | 'purchase'; quantity: number }[],
  ) {
    const credits = new Map<number, number>()
    let stock = params.targetStock
    for (const { actor, side, quantity } of trades) {
      const quote =
        side === 'sale'
          ? quoteSale(params, stock, quantity)
          : quotePurchase(params, stock, quantity)
      if (!quote.ok) {
        continue
      }
      expect(quote.stockAfter).toBeGreaterThanOrEqual(0)
      expect(quote.stockAfter).toBeLessThanOrEqual(params.maxStock)
      const signed = side === 'sale' ? quote.totalCredits : -quote.totalCredits
      credits.set(actor, (credits.get(actor) ?? 0) + signed)
      stock = quote.stockAfter
    }
    const gained = [...credits.values()].reduce((sum, value) => sum + value, 0)
    return { gained, netDelivered: stock - params.targetStock }
  }

  it('no sequence gains more than base price times the net units delivered', () => {
    fc.assert(
      fc.property(sequenceCase, ([params, trades]) => {
        const { gained, netDelivered } = play(params, trades)
        if (netDelivered === 0) {
          expect(gained).toBeLessThanOrEqual(0)
        } else {
          expect(gained).toBeLessThanOrEqual(params.basePrice * netDelivered)
        }
      }),
      { numRuns: 500 },
    )
  })

  it('all actors together never gain more than (1 - spread / 2) * value(S0, max stock)', () => {
    fc.assert(
      fc.property(sequenceCase, ([params, trades]) => {
        const { gained } = play(params, trades)
        const bound =
          (1 - params.spread / 2) * curveValue(params, params.targetStock, params.maxStock)
        expect(gained).toBeLessThanOrEqual(bound + valueErrorBound(params, params.maxStock, bound))
      }),
      { numRuns: 500 },
    )
  })

  it('the whole bound is reached by selling up to max stock in one trade', () => {
    fc.assert(
      fc.property(smallParameters, (params) => {
        fc.pre(params.maxStock > params.targetStock)
        const sale = accepted(
          quoteSale(params, params.targetStock, params.maxStock - params.targetStock),
        )
        const bound =
          (1 - params.spread / 2) * curveValue(params, params.targetStock, params.maxStock)
        expect(sale.totalCredits).toBe(Math.floor(bound))
      }),
    )
  })

  it('a sale followed by the purchase of the same quantity never costs less than it paid', () => {
    fc.assert(
      fc.property(
        parameters.chain((params) =>
          fc
            .integer({ min: 0, max: params.maxStock - 1 })
            .chain((stock) =>
              fc.tuple(
                fc.constant(params),
                fc.constant(stock),
                fc.integer({ min: 1, max: params.maxStock - stock }),
              ),
            ),
        ),
        ([params, stock, quantity]) => {
          const sale = accepted(quoteSale(params, stock, quantity))
          const purchase = accepted(quotePurchase(params, sale.stockAfter, quantity))
          expect(purchase.stockAfter).toBe(stock)
          expect(purchase.totalCredits).toBeGreaterThanOrEqual(sale.totalCredits)
        },
      ),
    )
  })
})

describe('volume moves the price', () => {
  it('the average price of a sale falls, and that of a purchase rises, as the quantity grows', () => {
    fc.assert(
      fc.property(
        parameters.chain((params) =>
          fc.tuple(
            fc.constant(params),
            fc.integer({ min: 0, max: params.maxStock }),
            fc.integer({ min: 1, max: params.maxStock }),
            fc.integer({ min: 1, max: params.maxStock }),
          ),
        ),
        ([params, stock, smaller, extra]) => {
          const larger = smaller + extra
          // The real-valued totals: the rounding to whole credits can lift the average of a
          // larger trade by less than one credit divided by its quantity.
          expect(saleValue(params, stock, larger) / larger).toBeLessThan(
            saleValue(params, stock, smaller) / smaller,
          )
          const purchaseStock = stock + larger
          expect(purchaseValue(params, purchaseStock, larger) / larger).toBeGreaterThan(
            purchaseValue(params, purchaseStock, smaller) / smaller,
          )
        },
      ),
    )
  })
})

describe('changed parameters', () => {
  it('quote validly at an unchanged stock, above the new max stock too', () => {
    fc.assert(
      fc.property(
        parameters,
        parameters,
        fc.double({ min: 0, max: 1, minExcluded: true, noNaN: true }),
        fc.double({ min: 0, max: 4, noNaN: true }),
        fc.integer({ min: 1, max: 4_000_000 }),
        (oldParams, drawnParams, maxStockShare, position, quantity) => {
          // Half of the runs lower the new maximum, to below the target stock too.
          const newParams = {
            ...drawnParams,
            maxStock: Math.max(
              1,
              Math.floor(drawnParams.maxStock * Math.min(1, 2 * maxStockShare)),
            ),
          }
          // A stock the old parameters allowed, anywhere from zero to four times the new maximum.
          const stock = Math.floor(
            Math.min(oldParams.maxStock, newParams.maxStock * 4) * (position / 4),
          )
          const { maxSale, maxPurchase } = tradableQuantities(newParams, stock)
          expect(maxSale).toBe(Math.max(0, newParams.maxStock - stock))
          expect(maxPurchase).toBe(stock)
          expect(Number.isFinite(spotPrice(newParams, stock))).toBe(true)
          expect(spotPrice(newParams, stock)).toBeGreaterThan(0)

          const sale = quoteSale(newParams, stock, quantity)
          if (stock >= newParams.maxStock) {
            expect(sale).toEqual({
              ok: false,
              refusal: { code: 'hub_stock_limit', maxQuantity: 0 },
            })
          }
          if (sale.ok) {
            expect(Number.isSafeInteger(sale.totalCredits)).toBe(true)
            expect(sale.totalCredits).toBeGreaterThanOrEqual(0)
          }

          const purchase = quotePurchase(newParams, stock, Math.min(quantity, Math.max(stock, 1)))
          if (stock > 0) {
            const priced = accepted(purchase)
            expect(Number.isSafeInteger(priced.totalCredits)).toBe(true)
            expect(priced.totalCredits).toBeGreaterThan(0)
            expect(priced.stockAfter).toBeGreaterThanOrEqual(0)
          } else {
            expect(purchase.ok).toBe(false)
          }
        },
      ),
    )
  })
})
