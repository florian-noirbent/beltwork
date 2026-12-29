import * as fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import type { HubCommodityParameters } from './parameters.js'
import { quotePurchase, quoteSale, spotPrice } from './pricing.js'
import {
  deliveryTrip,
  EXAMPLE_DELIVERY_LINES,
  EXAMPLE_DELIVERY_REWARD_CREDITS,
  EXAMPLE_TRIP_LINES,
  EXAMPLE_TRIP_TRANSIT_CREDITS,
  tradeTrip,
} from '../test-support/trade-trips.js'
import {
  isDeliveryTrip,
  isDeliveryTripLine,
  quoteTrip,
  saleCommission,
  tradeTripCargoHome,
  tradeTripCommitCredits,
  tradeTripNextChangeAt,
  tradeTripTransitCredits,
  type HubState,
  type TradeLine,
  type TradeTripLine,
  type TripQuote,
  type TripQuoteResult,
} from './trip.js'

const EXAMPLE: HubCommodityParameters = {
  targetStock: 10_000,
  maxStock: 20_000,
  basePrice: 100,
  elasticity: 1,
  spread: 0.1,
}

const HUB: HubState = new Map([
  ['iron_ore', { parameters: EXAMPLE, stock: 10_000 }],
  ['water_ice', { parameters: { ...EXAMPLE, basePrice: 250, maxStock: 12_000 }, stock: 11_500 }],
])

const [SALE, PURCHASE] = EXAMPLE_TRIP_LINES as [TradeTripLine, TradeTripLine]

function quoteOf(result: ReturnType<typeof quoteTrip>): TripQuote {
  if (!result.ok) {
    throw new Error(`expected a quote, got ${JSON.stringify(result)}`)
  }
  return result.quote
}

describe('quoteTrip', () => {
  it('prices a sale and a purchase on the stocks before the trip, with the commission', () => {
    const quote = quoteOf(
      quoteTrip(
        HUB,
        [
          { resourceId: 'iron_ore', side: 'sale', quantity: 1_000 },
          { resourceId: 'water_ice', side: 'purchase', quantity: 500 },
        ],
        0.05,
      ),
    )
    const purchase = quotePurchase(HUB.get('water_ice')!.parameters, 11_500, 500)
    expect(purchase.ok).toBe(true)
    const purchaseCost = purchase.ok ? purchase.totalCredits : 0

    expect(quote.lines).toEqual([
      {
        resourceId: 'iron_ore',
        side: 'sale',
        quantity: 1_000,
        totalCredits: 90_404,
        // ceil(90 404 * 0.05) = ceil(4 520.2)
        commissionCredits: 4_521,
        stockBefore: 10_000,
        stockAfter: 11_000,
        spotPriceAfter: spotPrice(EXAMPLE, 11_000),
      },
      {
        resourceId: 'water_ice',
        side: 'purchase',
        quantity: 500,
        totalCredits: purchaseCost,
        commissionCredits: 0,
        stockBefore: 11_500,
        stockAfter: 11_000,
        spotPriceAfter: spotPrice(HUB.get('water_ice')!.parameters, 11_000),
      },
    ])
    expect(quote.grossProceedsCredits).toBe(90_404)
    expect(quote.commissionCredits).toBe(4_521)
    expect(quote.netProceedsCredits).toBe(85_883)
    expect(quote.purchaseCostCredits).toBe(purchaseCost)
    expect(quote.stocksAfter).toEqual(
      new Map([
        ['iron_ore', 11_000],
        ['water_ice', 11_000],
      ]),
    )
  })

  it('refuses delivery lines, which go to the cycler, before any other check', () => {
    const delivery = { side: 'deliver', contractId: 'mars-station-parts', quantity: 1 } as const
    const mixed = { ok: false, refusal: { code: 'trip_mixed_destination' } }
    expect(
      quoteTrip(HUB, [{ resourceId: 'iron_ore', side: 'sale', quantity: 1 }, delivery], 0.05),
    ).toEqual(mixed)
    expect(quoteTrip(HUB, [delivery], 0.05)).toEqual(mixed)
    expect(quoteTrip(HUB, [{ ...delivery, quantity: 0 }], 2)).toEqual(mixed)
  })

  it('refuses commodities the hub does not trade, before any other check', () => {
    expect(
      quoteTrip(
        HUB,
        [
          { resourceId: 'iron_ore', side: 'sale', quantity: 999_999 },
          { resourceId: 'helium_3', side: 'purchase', quantity: 1 },
          { resourceId: 'gold', side: 'sale', quantity: 1 },
        ],
        0,
      ),
    ).toEqual({
      ok: false,
      refusal: { code: 'commodity_not_traded', resourceIds: ['helium_3', 'gold'] },
    })
  })

  it('refuses a sale line of a commodity the hub does not buy with commodity_not_traded', () => {
    const hub: HubState = new Map([
      ...HUB,
      ['rig_kits', { parameters: { ...EXAMPLE, hubBuys: false }, stock: 10_000 }],
    ])

    expect(
      quoteTrip(
        hub,
        [
          { resourceId: 'iron_ore', side: 'sale', quantity: 10 },
          { resourceId: 'rig_kits', side: 'sale', quantity: 1 },
        ],
        0,
      ),
    ).toEqual({ ok: false, refusal: { code: 'commodity_not_traded', resourceIds: ['rig_kits'] } })
  })

  it('prices a purchase line of a commodity the hub does not buy as usual', () => {
    const hub: HubState = new Map([
      ['rig_kits', { parameters: { ...EXAMPLE, hubBuys: false }, stock: 10_000 }],
    ])
    const usual: HubState = new Map([['rig_kits', { parameters: EXAMPLE, stock: 10_000 }]])
    const lines: TradeLine[] = [{ resourceId: 'rig_kits', side: 'purchase', quantity: 1_000 }]

    expect(quoteTrip(hub, lines, 0)).toEqual(quoteTrip(usual, lines, 0))
    expect(quoteOf(quoteTrip(hub, lines, 0)).purchaseCostCredits).toBe(110_430)
  })

  it('refuses the whole trip on a stock limit and lists every line with what fits', () => {
    expect(
      quoteTrip(
        HUB,
        [
          { resourceId: 'iron_ore', side: 'purchase', quantity: 10_001 },
          { resourceId: 'water_ice', side: 'sale', quantity: 501 },
        ],
        0,
      ),
    ).toEqual({
      ok: false,
      refusal: {
        code: 'hub_stock_limit',
        lines: [
          { resourceId: 'iron_ore', side: 'purchase', quantity: 10_001, maxQuantity: 10_000 },
          { resourceId: 'water_ice', side: 'sale', quantity: 501, maxQuantity: 500 },
        ],
      },
    })
  })

  it('accepts a line at its limit and refuses one worse than it with the fresh quote', () => {
    const atLimit: TradeLine[] = [
      { resourceId: 'iron_ore', side: 'sale', quantity: 1_000, limitTotalCredits: 90_404 },
      { resourceId: 'water_ice', side: 'purchase', quantity: 1, limitTotalCredits: 1_000_000 },
    ]
    const accepted = quoteOf(quoteTrip(HUB, atLimit, 0))

    const saleMoved = quoteTrip(HUB, [{ ...atLimit[0]!, limitTotalCredits: 90_405 }], 0)
    expect(saleMoved).toMatchObject({
      ok: false,
      refusal: { code: 'price_moved', resourceIds: ['iron_ore'] },
    })

    const purchaseCost = accepted.lines[1]!.totalCredits
    const purchaseAtLimit = quoteTrip(HUB, [{ ...atLimit[1]!, limitTotalCredits: purchaseCost }], 0)
    expect(purchaseAtLimit.ok).toBe(true)
    const bothMoved = quoteTrip(
      HUB,
      [
        { ...atLimit[0]!, limitTotalCredits: 90_405 },
        { ...atLimit[1]!, limitTotalCredits: purchaseCost - 1 },
      ],
      0,
    )
    expect(bothMoved).toEqual({
      ok: false,
      refusal: { code: 'price_moved', resourceIds: ['iron_ore', 'water_ice'], quote: accepted },
    })
  })

  it('takes no commission at a rate of zero and none on purchases', () => {
    const quote = quoteOf(
      quoteTrip(
        HUB,
        [
          { resourceId: 'iron_ore', side: 'sale', quantity: 10 },
          { resourceId: 'water_ice', side: 'purchase', quantity: 10 },
        ],
        0,
      ),
    )
    expect(quote.commissionCredits).toBe(0)
    expect(quote.lines.map((line) => line.commissionCredits)).toEqual([0, 0])
  })

  it('refuses malformed input as a bug', () => {
    const line: TradeLine = { resourceId: 'iron_ore', side: 'sale', quantity: 1 }
    const cases: [TradeLine[], number][] = [
      [[], 0],
      [[line, { ...line, side: 'purchase' }], 0],
      [[{ ...line, quantity: 0 }], 0],
      [[{ ...line, quantity: 2.5 }], 0],
      [[{ ...line, limitTotalCredits: -1 }], 0],
      [[{ ...line, limitTotalCredits: 0.5 }], 0],
      [[line], -0.01],
      [[line], 1],
      [[line], Number.NaN],
    ]
    for (const [lines, rate] of cases) {
      expect(() => quoteTrip(HUB, lines, rate)).toThrowError(
        expect.objectContaining({ code: 'invalid_trade_input' }) as Error,
      )
    }
  })

  const tripCase = fc
    .uniqueArray(
      fc.record({
        resourceId: fc.constantFrom('iron_ore', 'water_ice'),
        side: fc.constantFrom('sale' as const, 'purchase' as const),
        quantity: fc.integer({ min: 1, max: 15_000 }),
      }),
      { minLength: 1, maxLength: 2, selector: (line) => line.resourceId },
    )
    .chain((lines) => fc.tuple(fc.constant(lines), fc.double({ min: 0, max: 0.99, noNaN: true })))

  it('prices each line as quoteSale and quotePurchase do, and sums them', async () => {
    await fc.assert(
      fc.property(tripCase, ([lines, rate]) => {
        const result = quoteTrip(HUB, lines, rate)
        const singles = lines.map((line) => {
          const { parameters, stock } = HUB.get(line.resourceId)!
          return line.side === 'sale'
            ? quoteSale(parameters, stock, line.quantity)
            : quotePurchase(parameters, stock, line.quantity)
        })
        if (singles.some((single) => !single.ok)) {
          expect(result).toMatchObject({ ok: false, refusal: { code: 'hub_stock_limit' } })
          return
        }
        const paysNothing = lines.filter((line, index) => {
          const single = singles[index]!
          return (
            line.side === 'sale' &&
            single.ok &&
            saleCommission(single.totalCredits, rate) === single.totalCredits
          )
        })
        if (paysNothing.length > 0) {
          const resourceIds = paysNothing.map(({ resourceId }) => resourceId)
          expect(result).toEqual({ ok: false, refusal: { code: 'zero_proceeds', resourceIds } })
          return
        }
        const quote = quoteOf(result)
        let gross = 0
        let cost = 0
        quote.lines.forEach((quoted, index) => {
          const single = singles[index]!
          expect(single.ok && quoted.totalCredits === single.totalCredits).toBe(true)
          expect(quoted.commissionCredits).toBeLessThanOrEqual(quoted.totalCredits)
          if (quoted.side === 'sale') {
            gross += quoted.totalCredits
            expect(quoted.commissionCredits).toBe(saleCommission(quoted.totalCredits, rate))
          } else {
            cost += quoted.totalCredits
          }
        })
        expect(quote.grossProceedsCredits).toBe(gross)
        expect(quote.purchaseCostCredits).toBe(cost)
        expect(quote.netProceedsCredits).toBeGreaterThanOrEqual(0)
        expect(quoteTrip(HUB, lines, rate)).toEqual(result)
      }),
      // The commission rounds up to the whole proceeds of this sale.
      { examples: [[[[{ resourceId: 'iron_ore', side: 'sale', quantity: 1 }], 0.99]]] },
    )
  })
})

function refusalOf(result: TripQuoteResult) {
  if (result.ok) {
    throw new Error('expected a refusal, got a quote')
  }
  return result.refusal
}

describe('quoteTrip refuses a sale that pays nothing', () => {
  // A commodity so cheap at full stock that one unit sells for one credit.
  const cheap: HubCommodityParameters = {
    targetStock: 100,
    maxStock: 1_000,
    basePrice: 100,
    elasticity: 5,
    spread: 0.1,
  }

  it('when the commission takes the whole proceeds', () => {
    const hub: HubState = new Map([['slag', { parameters: cheap, stock: 190 }]])
    const sale: TradeLine = { resourceId: 'slag', side: 'sale', quantity: 1 }
    const priced = quoteTrip(hub, [sale], 0)
    expect(priced.ok && priced.quote.lines[0]?.totalCredits).toBe(1)

    const refusal = { ok: false, refusal: { code: 'zero_proceeds', resourceIds: ['slag'] } }
    expect(quoteTrip(hub, [sale], 0.03)).toEqual(refusal)
  })

  it('when the proceeds round down to zero', () => {
    const hub: HubState = new Map([['slag', { parameters: cheap, stock: 900 }]])
    const sale: TradeLine = { resourceId: 'slag', side: 'sale', quantity: 1 }
    expect(refusalOf(quoteTrip(hub, [sale], 0))).toEqual({
      code: 'zero_proceeds',
      resourceIds: ['slag'],
    })
  })

  it('but not a purchase, and only after the stock limits', () => {
    const full: HubState = new Map([['slag', { parameters: cheap, stock: 1_000 }]])
    expect(quoteTrip(full, [{ resourceId: 'slag', side: 'purchase', quantity: 1 }], 0.5).ok).toBe(
      true,
    )
    expect(
      refusalOf(quoteTrip(full, [{ resourceId: 'slag', side: 'sale', quantity: 1 }], 0.5)).code,
    ).toBe('hub_stock_limit')
  })
})

describe('saleCommission', () => {
  it('rounds up, in the hub favour', () => {
    expect(saleCommission(90_404, 0.05)).toBe(4_521)
    expect(saleCommission(1, 0.01)).toBe(1)
    expect(saleCommission(0, 0.05)).toBe(0)
    expect(saleCommission(1_000, 0)).toBe(0)
  })

  it('applies a rate as the decimal it was written as', () => {
    // 100 * 0.07 is 7.000000000000001 in floating point.
    expect(100 * 0.07).toBeGreaterThan(7)
    expect(saleCommission(100, 0.07)).toBe(7)
    expect(saleCommission(1_000, 0.035)).toBe(35)
  })

  it('is a whole number between the exact product and the proceeds', async () => {
    await fc.assert(
      fc.property(
        fc.integer({ min: 0, max: 1e12 }),
        fc.double({ min: 0, max: 0.99, noNaN: true }),
        (proceeds, rate) => {
          const commission = saleCommission(proceeds, rate)
          expect(Number.isSafeInteger(commission)).toBe(true)
          expect(commission).toBeLessThanOrEqual(proceeds)
          expect(commission).toBeGreaterThanOrEqual(Math.floor(proceeds * rate))
          expect(commission).toBeLessThanOrEqual(Math.ceil(proceeds * rate))
        },
      ),
    )
  })
})

describe('tradeTripTransitCredits', () => {
  it('leaves the net proceeds minus the purchases in transit, as in ADR-0009, section 10', () => {
    expect(tradeTripTransitCredits(EXAMPLE_TRIP_LINES)).toBe(EXAMPLE_TRIP_TRANSIT_CREDITS)
  })

  it('leaves the net proceeds of a trip that only sells', () => {
    expect(tradeTripTransitCredits([SALE])).toBe(46_332 - 2_317)
  })

  it('leaves nothing when the purchases cost as much as the net proceeds or more', () => {
    expect(tradeTripTransitCredits([PURCHASE])).toBe(0)
    expect(tradeTripTransitCredits([SALE, { ...PURCHASE, totalCredits: 44_015 }])).toBe(0)
    expect(tradeTripTransitCredits([SALE, { ...PURCHASE, totalCredits: 90_000 }])).toBe(0)
  })
})

describe('tradeTripCommitCredits', () => {
  it('pays the purchase from the net proceeds, as in ADR-0009, section 10', () => {
    expect(tradeTripCommitCredits(EXAMPLE_TRIP_LINES)).toEqual({
      grossProceedsCredits: 46_332,
      commissionCredits: 2_317,
      rewardCredits: 0,
      purchaseCostCredits: 21_106,
      purchaseFromTransitCredits: 21_106,
      purchaseFromWalletCredits: 0,
      transitCredits: EXAMPLE_TRIP_TRANSIT_CREDITS,
    })
  })

  it('takes from the wallet what the net proceeds do not cover', () => {
    expect(tradeTripCommitCredits([SALE, { ...PURCHASE, totalCredits: 50_000 }])).toEqual({
      grossProceedsCredits: 46_332,
      commissionCredits: 2_317,
      rewardCredits: 0,
      purchaseCostCredits: 50_000,
      purchaseFromTransitCredits: 44_015,
      purchaseFromWalletCredits: 5_985,
      transitCredits: 0,
    })
    expect(tradeTripCommitCredits([PURCHASE]).purchaseFromWalletCredits).toBe(21_106)
  })

  it('leaves the whole reward of a delivery trip in transit, as in ADR-0011, section 14', () => {
    expect(tradeTripCommitCredits(EXAMPLE_DELIVERY_LINES)).toEqual({
      grossProceedsCredits: 0,
      commissionCredits: 0,
      rewardCredits: EXAMPLE_DELIVERY_REWARD_CREDITS,
      purchaseCostCredits: 0,
      purchaseFromTransitCredits: 0,
      purchaseFromWalletCredits: 0,
      transitCredits: EXAMPLE_DELIVERY_REWARD_CREDITS,
    })
    expect(tradeTripTransitCredits(EXAMPLE_DELIVERY_LINES)).toBe(42_000)
  })

  it('moves exactly the net of the trip, split between the wallet and transit', async () => {
    await fc.assert(
      fc.property(
        fc.array(
          fc.record({
            side: fc.constantFrom('sale' as const, 'purchase' as const),
            totalCredits: fc.integer({ min: 0, max: 1_000_000 }),
            commissionPermille: fc.integer({ min: 0, max: 1_000 }),
          }),
          { minLength: 1, maxLength: 6 },
        ),
        (drawn) => {
          const lines: TradeTripLine[] = drawn.map((line, index) => ({
            resourceId: `r${index}`,
            side: line.side,
            quantity: 1,
            totalCredits: line.totalCredits,
            commissionCredits:
              line.side === 'sale'
                ? Math.floor((line.totalCredits * line.commissionPermille) / 1_000)
                : 0,
          }))
          const credits = tradeTripCommitCredits(lines)
          const net =
            credits.grossProceedsCredits - credits.commissionCredits - credits.purchaseCostCredits
          expect(credits.transitCredits - credits.purchaseFromWalletCredits).toBe(net)
          expect(credits.transitCredits).toBeGreaterThanOrEqual(0)
          expect(credits.purchaseFromWalletCredits).toBeGreaterThanOrEqual(0)
          expect(credits.transitCredits === 0 || credits.purchaseFromWalletCredits === 0).toBe(true)
          expect(credits.transitCredits).toBe(tradeTripTransitCredits(lines))
        },
      ),
    )
  })
})

describe('tradeTripCargoHome', () => {
  it('brings home the quantity of every purchase line and nothing that was sold', () => {
    expect(tradeTripCargoHome(EXAMPLE_TRIP_LINES)).toEqual(new Map([['water', 200]]))
    expect(tradeTripCargoHome([SALE])).toEqual(new Map())
  })

  it('brings nothing home from the cycler', () => {
    expect(tradeTripCargoHome(EXAMPLE_DELIVERY_LINES)).toEqual(new Map())
  })
})

describe('isDeliveryTrip and isDeliveryTripLine', () => {
  it('tell a trip to the cycler and its lines from a trip to a hub and its lines', () => {
    const delivery = deliveryTrip({ id: 'trip-2', launchedAt: 0, outMs: 10, backMs: 9 })
    const trade = tradeTrip({ id: 'trip-1', launchedAt: 0, legMs: 10 })

    expect(isDeliveryTrip(delivery)).toBe(true)
    expect(isDeliveryTrip(trade)).toBe(false)
    expect(delivery.lines.every(isDeliveryTripLine)).toBe(true)
    expect(trade.lines.some(isDeliveryTripLine)).toBe(false)
  })
})

describe('tradeTripNextChangeAt', () => {
  const trip = tradeTrip({ id: 'trip-1', launchedAt: 1_000, legMs: 900 })

  it('is the arrival while outbound, the return while returning, and none once completed', () => {
    expect(tradeTripNextChangeAt(trip)).toBe(1_900)
    expect(tradeTripNextChangeAt({ ...trip, phase: 'returning' })).toBe(2_800)
    expect(tradeTripNextChangeAt({ ...trip, phase: 'completed' })).toBeNull()
  })

  it('reads the stored times of a delivery trip, whose legs differ', () => {
    const delivery = deliveryTrip({ id: 'trip-2', launchedAt: 1_000, outMs: 900, backMs: 700 })

    expect(tradeTripNextChangeAt(delivery)).toBe(1_900)
    expect(tradeTripNextChangeAt({ ...delivery, phase: 'returning' })).toBe(2_600)
    expect(tradeTripNextChangeAt({ ...delivery, phase: 'completed' })).toBeNull()
  })
})
