import { z } from 'zod'
import { idSchema, positiveIntSchema, reportDuplicates, textSchema } from './common.js'

/**
 * The most that buying the whole `max_stock` may cost. Below it, the floating-point error of a
 * total stays near a thousandth of a credit.
 */
export const MAX_WHOLE_STOCK_COST_CREDITS = 1e10

/** k: how fast the spot price moves with the stock. */
const elasticitySchema = z.number().positive()

/** `ask - bid` as a fraction of the spot price. */
const spreadSchema = z.number().nonnegative().lt(2, 'must be below 2')

export const hubOperatorSchema = z.enum(['mars', 'moon'])

/** Used by a commodity that does not give its own. */
const hubDefaultsSchema = z.strictObject({
  elasticity: elasticitySchema,
  spread: spreadSchema,
})

/** See ADR-0009, section 1. The stock is runtime state, seeded at `target_stock`. */
const hubCommoditySchema = z
  .strictObject({
    resource_id: idSchema,
    /** S0: the stock at which the spot price is `base_price`. */
    target_stock: positiveIntSchema,
    /** The stock at which the hub stops buying. */
    max_stock: positiveIntSchema,
    /** P0, per unit. */
    base_price: positiveIntSchema,
    elasticity: elasticitySchema.optional(),
    spread: spreadSchema.optional(),
    /** True by default. False: the hub sells it and never buys it (ADR-0009, section 1). */
    hub_buys: z.boolean().optional(),
  })
  .superRefine((commodity, ctx) => {
    // The domain prices any `max_stock` of at least 1, so this is the only place that requires it.
    if (commodity.max_stock <= commodity.target_stock) {
      ctx.addIssue({
        code: 'custom',
        path: ['max_stock'],
        message: 'must be greater than target_stock',
      })
    }
  })

const hubDefinitionSchema = z
  .strictObject({
    id: idSchema,
    name: textSchema,
    operator: hubOperatorSchema,
    x: z.number().int(),
    y: z.number().int(),
    /** It trades no other resource. */
    commodities: z.array(hubCommoditySchema).min(1, 'must list at least one commodity'),
  })
  .superRefine((hub, ctx) => {
    reportDuplicates(
      ctx,
      hub.commodities.map((commodity) => commodity.resource_id),
      (index) => ['commodities', index, 'resource_id'],
      'commodity',
    )
  })
type HubDefaults = z.infer<typeof hubDefaultsSchema>
type HubCommodity = z.infer<typeof hubCommoditySchema>
export type HubDefinition = z.infer<typeof hubDefinitionSchema>

const hubCommodityPricingSchema = z.object({
  target_stock: positiveIntSchema,
  max_stock: positiveIntSchema,
  base_price: positiveIntSchema,
  elasticity: elasticitySchema,
  spread: spreadSchema,
  hub_buys: z.boolean(),
})

/** With the defaults applied. The hub state stores these as the parameters last applied. */
export type HubCommodityPricing = Readonly<z.infer<typeof hubCommodityPricingSchema>>

export function resolveHubCommodityPricing(
  defaults: Readonly<HubDefaults>,
  commodity: Readonly<HubCommodity>,
): HubCommodityPricing {
  return {
    target_stock: commodity.target_stock,
    max_stock: commodity.max_stock,
    base_price: commodity.base_price,
    elasticity: commodity.elasticity ?? defaults.elasticity,
    spread: commodity.spread ?? defaults.spread,
    hub_buys: commodity.hub_buys ?? true,
  }
}

/**
 * `(1 + spread / 2) * value(0, max_stock)` (ADR-0009, section 2). No single line can reach a larger
 * total, so the schema bounds it. The exponentials are evaluated with `expm1`, since the plain
 * difference cancels to zero for a very small `k`.
 */
export function wholeMaxStockCost(pricing: HubCommodityPricing): number {
  const { target_stock, max_stock, base_price, elasticity, spread } = pricing
  const scale = (base_price * target_stock) / elasticity
  const value =
    scale *
    Math.exp(elasticity * (1 - max_stock / target_stock)) *
    Math.expm1((elasticity * max_stock) / target_stock)
  // An overflow can also show as NaN (zero times infinity).
  const cost = (1 + spread / 2) * value
  return Number.isNaN(cost) ? Infinity : cost
}

/** The floor under the commission on sales (ADR-0009, section 7), in `[0, 1)`. */
const minCommissionRateSchema = z.number().min(0).lt(1, 'must be below 1')

/**
 * What a client applies to the estimate of a trade line to set its limit (ADR-0009, section 3). The
 * API applies no tolerance of its own.
 */
const priceTolerancePermilleSchema = z.int().nonnegative().lt(1000, 'must be below 1000')

export const hubsConfigSchema = z
  .strictObject({
    defaults: hubDefaultsSchema,
    min_commission_rate: minCommissionRateSchema,
    default_price_tolerance_permille: priceTolerancePermilleSchema,
    /** The number of freighters, in the stepped form. */
    freighter_slot_stat: idSchema,
    /** The commission rate on sales, before the floor. */
    commission_rate_stat: idSchema,
    hubs: z.array(hubDefinitionSchema).min(1, 'must define at least one hub'),
  })
  .superRefine((config, ctx) => {
    reportDuplicates(
      ctx,
      config.hubs.map((hub) => hub.id),
      (index) => ['hubs', index, 'id'],
      'hub id',
    )
    config.hubs.forEach((hub, hubIndex) => {
      hub.commodities.forEach((commodity, commodityIndex) => {
        const pricing = resolveHubCommodityPricing(config.defaults, commodity)
        // Zod runs this refinement even when a field failed its own schema, which is already
        // reported.
        if (!hubCommodityPricingSchema.safeParse(pricing).success) {
          return
        }
        const cost = wholeMaxStockCost(pricing)
        if (!(cost < MAX_WHOLE_STOCK_COST_CREDITS)) {
          ctx.addIssue({
            code: 'custom',
            path: ['hubs', hubIndex, 'commodities', commodityIndex],
            message: `buying the whole max_stock costs ${cost.toExponential(3)} credits, which is not below ${MAX_WHOLE_STOCK_COST_CREDITS.toExponential(0)}`,
          })
        }
      })
    })
  })
