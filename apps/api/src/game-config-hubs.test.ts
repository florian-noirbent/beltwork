import {
  assertHubCommodityParameters,
  priceRange,
  purchaseValue,
  quotePurchase,
  quoteSale,
  valueErrorBound,
} from '@beltwork/domain'
import {
  hubOperatorSchema,
  hubsConfigSchema,
  MAX_WHOLE_STOCK_COST_CREDITS,
  resolveHubCommodityPricing,
  wholeMaxStockCost,
  type GameCatalog,
  type HubCommodityPricing,
} from '@beltwork/game-config'
import { beforeAll, describe, expect, it } from 'vitest'
import { HUB_OPERATOR_VALUES } from '@beltwork/contracts'
import { hubParametersFromConfig } from './application/hub/hub-commodities.js'
import { loadApiGameConfig } from './game-config.js'

/**
 * The hub pricing of `@beltwork/domain` applied to `gameconfig/hubs.json` and to its schema. The
 * config package may not import the domain, so it bounds the size of a hub's prices with its own
 * copy of the closed form (`wholeMaxStockCost`). These tests are the one place that may import
 * both: they check that the copy agrees with the domain, and that parameters the schema accepts
 * never make the domain throw `invalid_hub_parameters`.
 */

/** Every trade that reaches a limit of the stock range: the largest totals the hub can quote. */
function expectDomainPrices(pricing: HubCommodityPricing, label: string): void {
  const parameters = hubParametersFromConfig(pricing)
  const { max_stock: maxStock } = pricing

  expect(() => {
    assertHubCommodityParameters(parameters)
  }, label).not.toThrow()

  const wholeCost = purchaseValue(parameters, maxStock, maxStock)
  const tolerance = 2 * valueErrorBound(parameters, maxStock, wholeCost)
  expect(Math.abs(wholeMaxStockCost(pricing) - wholeCost), label).toBeLessThanOrEqual(tolerance)

  const purchase = quotePurchase(parameters, maxStock, maxStock)
  const sale = quoteSale(parameters, 0, maxStock)
  if (!purchase.ok || !sale.ok) {
    throw new Error(`${label}: a trade over the whole stock range was refused`)
  }
  expect(purchase.totalCredits, label).toBeLessThanOrEqual(MAX_WHOLE_STOCK_COST_CREDITS)
  expect(sale.totalCredits, label).toBeLessThanOrEqual(purchase.totalCredits)

  const range = priceRange(parameters)
  expect(Number.isFinite(range.highestAsk), label).toBe(true)
  expect(range.lowestBid, label).toBeLessThanOrEqual(range.highestAsk)
}

describe('hub operators', () => {
  it('are the same in the contracts as in the config schema', () => {
    expect([...HUB_OPERATOR_VALUES]).toEqual(hubOperatorSchema.options)
  })
})

describe('hub pricing on the repository config', () => {
  let catalog: GameCatalog

  beforeAll(async () => {
    catalog = (await loadApiGameConfig()).catalog
  })

  it('prices the whole stock range of every commodity, in agreement with the config bound', () => {
    const { defaults, hubs } = catalog.config.hubs
    expect(hubs.length).toBeGreaterThan(0)
    for (const hub of hubs) {
      for (const commodity of hub.commodities) {
        expectDomainPrices(
          resolveHubCommodityPricing(defaults, commodity),
          `${hub.id} ${commodity.resource_id}`,
        )
      }
    }
  })

  it('pays less for a quantity sold at target stock than it charges to buy it back', () => {
    const { defaults, hubs } = catalog.config.hubs
    for (const hub of hubs) {
      for (const commodity of hub.commodities) {
        const parameters = hubParametersFromConfig(resolveHubCommodityPricing(defaults, commodity))
        const quantity = Math.min(100, parameters.maxStock - parameters.targetStock)
        const sale = quoteSale(parameters, parameters.targetStock, quantity)
        const purchase = quotePurchase(parameters, parameters.targetStock + quantity, quantity)
        if (!sale.ok || !purchase.ok) {
          throw new Error(`${hub.id} ${commodity.resource_id}: a round trip was refused`)
        }
        expect(sale.totalCredits, `${hub.id} ${commodity.resource_id}`).toBeLessThan(
          purchase.totalCredits,
        )
      }
    }
  })
})

describe('hub pricing on parameters at the edges of the hubs.json schema', () => {
  const targetStocks = [1, 7, 1_000, 1_000_000]
  const stockRatios = [1.001, 2, 10, 300]
  const basePrices = [1, 100, 50_000, 9_000_000_000]
  const elasticities = [1e-300, 1e-20, 1e-6, 0.1, 1, 5, 20]
  const spreads = [0, 0.1, 1.99]

  it('never makes the domain throw for a commodity that the schema accepts', () => {
    let accepted = 0
    let rejected = 0
    for (const target_stock of targetStocks) {
      for (const ratio of stockRatios) {
        for (const base_price of basePrices) {
          for (const elasticity of elasticities) {
            for (const spread of spreads) {
              const max_stock = Math.max(target_stock + 1, Math.round(target_stock * ratio))
              const commodity = { resource_id: 'water', target_stock, max_stock, base_price }
              const defaults = { elasticity, spread }
              const result = hubsConfigSchema.safeParse({
                defaults,
                min_commission_rate: 0,
                default_price_tolerance_permille: 10,
                market_guards: {
                  max_trade_ratio: 0.2,
                  max_player_buy_ratio: 0.5,
                  buy_window_hours: 24,
                },
                freighter_slot_stat: 'max_active_freighters',
                commission_rate_stat: 'commission_rate',
                hubs: [
                  {
                    id: 'hub',
                    name: 'Hub',
                    operator: 'mars',
                    x: 0,
                    y: 0,
                    commodities: [commodity],
                  },
                ],
              })
              if (!result.success) {
                rejected += 1
                continue
              }
              accepted += 1
              expectDomainPrices(
                resolveHubCommodityPricing(defaults, commodity),
                JSON.stringify({ ...commodity, ...defaults }),
              )
            }
          }
        }
      }
    }
    // Both sides of the bound are exercised.
    expect(accepted).toBeGreaterThan(100)
    expect(rejected).toBeGreaterThan(100)
  })
})
