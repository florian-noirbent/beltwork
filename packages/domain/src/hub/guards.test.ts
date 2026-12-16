import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { expectDomainError } from '../test-support/expect-domain-error.js'
import {
  assertMarketGuardRules,
  buyWindowStart,
  marketGuardRulesFromConfig,
  maxLineUnits,
  playerBuyCapUnits,
  playerBuyRoomUnits,
  shareOfStockUnits,
  type MarketGuardRules,
  type TripGuards,
} from './guards.js'
import type { HubCommodityParameters } from './parameters.js'
import { spotPrice } from './pricing.js'
import { quoteTrip, type HubState, type TradeLine, type TripQuoteResult } from './trip.js'

const DAY_MS = 86_400_000

const RULES: MarketGuardRules = { maxTradeRatio: 0.2, maxPlayerBuyRatio: 0.5, buyWindowMs: DAY_MS }

const EXAMPLE: HubCommodityParameters = {
  targetStock: 10_000,
  maxStock: 20_000,
  basePrice: 100,
  elasticity: 1,
  spread: 0.1,
}

const HUB: HubState = new Map([
  ['iron_ore', { parameters: EXAMPLE, stock: 10_000 }],
  ['water_ice', { parameters: { ...EXAMPLE, targetStock: 3_000, maxStock: 9_000 }, stock: 3_000 }],
])

function guards(bought: Record<string, number> = {}, rules = RULES): TripGuards {
  return { rules, boughtInWindow: new Map(Object.entries(bought)) }
}

function refusalOf(result: TripQuoteResult) {
  if (result.ok) {
    throw new Error('expected a refusal, got a quote')
  }
  return result.refusal
}

describe('marketGuardRulesFromConfig', () => {
  it('turns the hours of the window into milliseconds', () => {
    expect(
      marketGuardRulesFromConfig({
        max_trade_ratio: 0.2,
        max_player_buy_ratio: 0.5,
        buy_window_hours: 24,
      }),
    ).toEqual(RULES)
  })

  it.each([
    [{ ...RULES, maxTradeRatio: 0 }, /maxTradeRatio/],
    [{ ...RULES, maxTradeRatio: 1.01 }, /maxTradeRatio/],
    [{ ...RULES, maxPlayerBuyRatio: Number.NaN }, /maxPlayerBuyRatio/],
    [{ ...RULES, buyWindowMs: 0 }, /buyWindowMs/],
    [{ ...RULES, buyWindowMs: 1.5 }, /buyWindowMs/],
  ])('refuses rules out of range: %o', (rules, message) => {
    expectDomainError(() => assertMarketGuardRules(rules), 'invalid_trade_input')
    expect(() => assertMarketGuardRules(rules)).toThrow(message)
  })
})

describe('shareOfStockUnits', () => {
  it('rounds down to whole units', () => {
    expect(shareOfStockUnits(0.2, 3_001)).toBe(600)
    expect(shareOfStockUnits(0.5, 3)).toBe(1)
    expect(shareOfStockUnits(0.2, 4)).toBe(0)
  })

  it('applies a ratio as the decimal it was written as', () => {
    // 0.29 * 100 is 28.999999999999996 in floating point.
    expect(shareOfStockUnits(0.29, 100)).toBe(29)
    expect(shareOfStockUnits(0.57, 100)).toBe(57)
  })
})

describe('the caps of one commodity', () => {
  it('are shares of the target stock', () => {
    expect(maxLineUnits(EXAMPLE, RULES)).toBe(2_000)
    expect(playerBuyCapUnits(EXAMPLE, RULES)).toBe(5_000)
  })

  it('leave the player the cap less what was bought in the window, never below zero', () => {
    expect(playerBuyRoomUnits(EXAMPLE, RULES, 0)).toBe(5_000)
    expect(playerBuyRoomUnits(EXAMPLE, RULES, 4_200)).toBe(800)
    expect(playerBuyRoomUnits(EXAMPLE, RULES, 5_000)).toBe(0)
    // A cap lowered by a retune below what was already bought.
    expect(playerBuyRoomUnits(EXAMPLE, RULES, 7_000)).toBe(0)
  })

  it('count a purchase for exactly one window after its commit', () => {
    const at = Date.UTC(2026, 11, 16, 12)
    expect(buyWindowStart(at, RULES)).toBe(at - DAY_MS)
  })
})

describe('quoteTrip with guards', () => {
  it('prices lines within every cap as without guards', () => {
    const lines: TradeLine[] = [
      { resourceId: 'iron_ore', side: 'sale', quantity: 2_000 },
      { resourceId: 'water_ice', side: 'purchase', quantity: 600 },
    ]
    expect(quoteTrip(HUB, lines, 0.05, guards({ water_ice: 900 }))).toEqual(
      quoteTrip(HUB, lines, 0.05, null),
    )
  })

  it('refuses every line above the line cap, sales and purchases, with the cap', () => {
    const lines: TradeLine[] = [
      { resourceId: 'iron_ore', side: 'sale', quantity: 2_001 },
      { resourceId: 'water_ice', side: 'purchase', quantity: 601 },
    ]
    expect(refusalOf(quoteTrip(HUB, lines, 0, guards()))).toEqual({
      code: 'trade_size_limit',
      lines: [
        { resourceId: 'iron_ore', side: 'sale', quantity: 2_001, maxQuantity: 2_000 },
        { resourceId: 'water_ice', side: 'purchase', quantity: 601, maxQuantity: 600 },
      ],
    })
    // Without guards the same lines are priced.
    expect(quoteTrip(HUB, lines, 0, null).ok).toBe(true)
  })

  it('refuses a purchase beyond what the player may still buy in the window', () => {
    const lines: TradeLine[] = [{ resourceId: 'water_ice', side: 'purchase', quantity: 600 }]
    // The cap is 1 500; 1 000 were bought in the window, so 500 remain.
    expect(refusalOf(quoteTrip(HUB, lines, 0, guards({ water_ice: 1_000 })))).toEqual({
      code: 'player_buy_limit',
      lines: [{ resourceId: 'water_ice', side: 'purchase', quantity: 600, maxQuantity: 500 }],
    })
    expect(
      quoteTrip(HUB, [{ ...lines[0]!, quantity: 500 }], 0, guards({ water_ice: 1_000 })).ok,
    ).toBe(true)
  })

  it('puts no buy cap on sales, whatever the player bought', () => {
    const sale: TradeLine = { resourceId: 'water_ice', side: 'sale', quantity: 600 }
    expect(quoteTrip(HUB, [sale], 0, guards({ water_ice: 1_500 })).ok).toBe(true)
  })

  it('checks the line cap before the buy cap, and both before the stock limits', () => {
    const empty: HubState = new Map([
      ['water_ice', { parameters: HUB.get('water_ice')!.parameters, stock: 10 }],
    ])
    const tooLarge: TradeLine = { resourceId: 'water_ice', side: 'purchase', quantity: 700 }
    expect(refusalOf(quoteTrip(empty, [tooLarge], 0, guards({ water_ice: 1_500 }))).code).toBe(
      'trade_size_limit',
    )
    const overCap: TradeLine = { ...tooLarge, quantity: 100 }
    expect(refusalOf(quoteTrip(empty, [overCap], 0, guards({ water_ice: 1_500 }))).code).toBe(
      'player_buy_limit',
    )
    expect(refusalOf(quoteTrip(empty, [overCap], 0, guards())).code).toBe('hub_stock_limit')
  })

  it('refuses commodities the hub does not trade before any guard', () => {
    const lines: TradeLine[] = [{ resourceId: 'gold', side: 'purchase', quantity: 1_000_000 }]
    expect(refusalOf(quoteTrip(HUB, lines, 0, guards())).code).toBe('commodity_not_traded')
  })

  it('refuses guard rules out of range', () => {
    const lines: TradeLine[] = [{ resourceId: 'iron_ore', side: 'sale', quantity: 1 }]
    expectDomainError(
      () => quoteTrip(HUB, lines, 0, guards({}, { ...RULES, maxTradeRatio: 2 })),
      'invalid_trade_input',
    )
  })
})

describe('quoteTrip refuses a sale that pays nothing', () => {
  // A commodity so cheap at full stock that one unit sells for one credit.
  const cheap: HubCommodityParameters = {
    targetStock: 100,
    maxStock: 1_000,
    basePrice: 100,
    elasticity: 5,
    spread: 0.1,
  }

  it('when the commission takes the whole proceeds, with or without guards', () => {
    const hub: HubState = new Map([['slag', { parameters: cheap, stock: 190 }]])
    const sale: TradeLine = { resourceId: 'slag', side: 'sale', quantity: 1 }
    const priced = quoteTrip(hub, [sale], 0, null)
    expect(priced.ok && priced.quote.lines[0]?.totalCredits).toBe(1)

    const refusal = { ok: false, refusal: { code: 'zero_proceeds', resourceIds: ['slag'] } }
    expect(quoteTrip(hub, [sale], 0.03, null)).toEqual(refusal)
    expect(quoteTrip(hub, [sale], 0.03, guards({}, { ...RULES, maxTradeRatio: 1 }))).toEqual(
      refusal,
    )
  })

  it('when the proceeds round down to zero', () => {
    const hub: HubState = new Map([['slag', { parameters: cheap, stock: 900 }]])
    const sale: TradeLine = { resourceId: 'slag', side: 'sale', quantity: 1 }
    expect(refusalOf(quoteTrip(hub, [sale], 0, null))).toEqual({
      code: 'zero_proceeds',
      resourceIds: ['slag'],
    })
  })

  it('but not a purchase, and only after the stock limits', () => {
    const full: HubState = new Map([['slag', { parameters: cheap, stock: 1_000 }]])
    expect(
      quoteTrip(full, [{ resourceId: 'slag', side: 'purchase', quantity: 1 }], 0.5, null).ok,
    ).toBe(true)
    expect(
      refusalOf(quoteTrip(full, [{ resourceId: 'slag', side: 'sale', quantity: 1 }], 0.5, null))
        .code,
    ).toBe('hub_stock_limit')
  })
})

describe('the line cap bounds the move of the spot price', () => {
  it('the largest single line moves the spot price by at most exp(elasticity * max_trade_ratio)', () => {
    fc.assert(
      fc.property(
        fc
          .record({
            targetStock: fc.integer({ min: 1, max: 1_000_000 }),
            headroom: fc.double({ min: 0.01, max: 3, noNaN: true }),
            basePrice: fc.double({ min: 1, max: 10_000, noNaN: true }),
            elasticity: fc.double({ min: 0.05, max: 5, noNaN: true }),
            spread: fc.double({ min: 0, max: 0.5, noNaN: true }),
            maxTradeRatio: fc.double({ min: 0.001, max: 1, noNaN: true }),
            stockShare: fc.double({ min: 0, max: 1, noNaN: true }),
            side: fc.constantFrom('sale' as const, 'purchase' as const),
          })
          .filter(
            ({ targetStock, maxTradeRatio }) => shareOfStockUnits(maxTradeRatio, targetStock) >= 1,
          ),
        ({ targetStock, headroom, maxTradeRatio, stockShare, side, ...prices }) => {
          const parameters: HubCommodityParameters = {
            ...prices,
            targetStock,
            maxStock: targetStock + Math.max(1, Math.floor(targetStock * headroom)),
          }
          const rules = { ...RULES, maxTradeRatio }
          const stock = Math.floor(stockShare * parameters.maxStock)
          // The largest line the cap and the stock limits allow on this side.
          const room = side === 'sale' ? parameters.maxStock - stock : stock
          const quantity = Math.min(maxLineUnits(parameters, rules), room)
          fc.pre(quantity >= 1)

          const hub: HubState = new Map([['ore', { parameters, stock }]])
          const result = quoteTrip(
            hub,
            [{ resourceId: 'ore', side, quantity }],
            0,
            guards({}, { ...rules, maxPlayerBuyRatio: 1 }),
          )
          if (!result.ok) {
            // Only a sale that pays nothing is refused here; the cap has nothing to bound then.
            expect(result.refusal.code).toBe('zero_proceeds')
            return
          }
          const after = result.quote.lines[0]!.spotPriceAfter
          const before = spotPrice(parameters, stock)
          const factor = Math.max(after / before, before / after)
          const bound = Math.exp(parameters.elasticity * maxTradeRatio)
          expect(factor).toBeLessThanOrEqual(bound * (1 + 1e-12))
        },
      ),
    )
  })

  it('and a line one unit larger is refused', () => {
    const rules = { ...RULES, maxTradeRatio: 0.2 }
    const lines: TradeLine[] = [{ resourceId: 'iron_ore', side: 'purchase', quantity: 2_001 }]
    expect(refusalOf(quoteTrip(HUB, lines, 0, guards({}, rules))).code).toBe('trade_size_limit')
  })
})
