import { z } from 'zod'
import { idSchema, positiveIntSchema, reportDuplicates, textSchema } from './common.js'

/**
 * The most that buying the whole `max_stock` of one hub commodity may cost, in credits. The domain
 * evaluates prices in double precision (roadmap `P6-11`), and below this size the error of a total
 * stays near a thousandth of a credit. It is a bound on the config, not a game value.
 */
export const MAX_WHOLE_STOCK_COST_CREDITS = 1e10

/** `elasticity` (k): how fast the spot price moves with the stock. Finite, above zero. */
export const elasticitySchema = z.number().positive()

/** `spread`: `ask - bid` as a fraction of the spot price. Finite, in `[0, 2)`. */
export const spreadSchema = z.number().nonnegative().lt(2, 'must be below 2')

/** Who runs a hub: Mars or the Moon (roadmap decision D10). */
export const hubOperatorSchema = z.enum(['mars', 'moon'])

/** File-level values that a commodity uses when it does not give its own. */
export const hubDefaultsSchema = z.strictObject({
  elasticity: elasticitySchema,
  spread: spreadSchema,
})

/**
 * One commodity that a hub trades, with its pricing parameters (ADR-0009, section 1). The stock is
 * not config: it is runtime state, seeded at `target_stock`.
 */
export const hubCommoditySchema = z
  .strictObject({
    /** Resource id from `resources.json`. */
    resource_id: idSchema,
    /** S0: the stock at which the spot price is `base_price`, and the seed of the stock. */
    target_stock: positiveIntSchema,
    /** S_max: the stock at which the hub stops buying. Above `target_stock`. */
    max_stock: positiveIntSchema,
    /** P0: the spot price at `target_stock`, in whole credits per unit. */
    base_price: positiveIntSchema,
    /** k. Defaults to `defaults.elasticity`. */
    elasticity: elasticitySchema.optional(),
    /** Spread. Defaults to `defaults.spread`. */
    spread: spreadSchema.optional(),
    /**
     * Whether the hub buys the commodity. Defaults to true. False: the hub sells it and never buys
     * it (ADR-0009, section 1, amendment of 2026-12-15).
     */
    hub_buys: z.boolean().optional(),
  })
  .superRefine((commodity, ctx) => {
    // The domain prices any max_stock of at least 1, so this is the only place that requires it.
    if (commodity.max_stock <= commodity.target_stock) {
      ctx.addIssue({
        code: 'custom',
        path: ['max_stock'],
        message: 'must be greater than target_stock',
      })
    }
  })

/** A trading hub: a fixed map entity run by Mars or the Moon. */
export const hubDefinitionSchema = z
  .strictObject({
    id: idSchema,
    name: textSchema,
    operator: hubOperatorSchema,
    /** Position in world units. `map.json` world bounds are checked by a reference rule. */
    x: z.number().int(),
    y: z.number().int(),
    /** What the hub trades. It trades no resource that this list does not name. */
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

export type HubOperator = z.infer<typeof hubOperatorSchema>
export type HubDefaults = z.infer<typeof hubDefaultsSchema>
export type HubCommodity = z.infer<typeof hubCommoditySchema>
export type HubDefinition = z.infer<typeof hubDefinitionSchema>

/**
 * The parameters of a hub commodity, with the defaults applied: the five pricing parameters and
 * `hub_buys`. Each has the range of its field in {@link hubCommoditySchema}.
 */
const hubCommodityPricingSchema = z.object({
  target_stock: positiveIntSchema,
  max_stock: positiveIntSchema,
  base_price: positiveIntSchema,
  elasticity: elasticitySchema,
  spread: spreadSchema,
  hub_buys: z.boolean(),
})

/**
 * The parameters of a hub commodity, with the defaults applied: the five pricing parameters and
 * `hub_buys`. These are what the hub state stores as the parameters last applied (roadmap `P6-12`).
 */
export type HubCommodityPricing = Readonly<z.infer<typeof hubCommodityPricingSchema>>

/**
 * Applies the defaults to a commodity: the file-level `defaults` for `elasticity` and `spread`, and
 * true for `hub_buys`.
 *
 * @param defaults The `defaults` block of `hubs.json`.
 * @param commodity One commodity of a hub.
 * @returns The commodity's parameters, each from the commodity when it gives one.
 */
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
 * The cost of buying a commodity's whole `max_stock` from a hub that holds exactly that much:
 * `(1 + spread / 2) * value(0, max_stock)`, with
 * `value(0, b) = (P0 * S0 / k) * (exp(k) - exp(k * (1 - b / S0)))` (ADR-0009, section 2), before
 * rounding. While the stock is within `[0, max_stock]`, no single line, sale or purchase, can reach
 * a larger total under these parameters, so the schema bounds it by
 * {@link MAX_WHOLE_STOCK_COST_CREDITS}.
 *
 * The difference of the two exponentials is evaluated as `exp(k * (1 - b / S0)) * expm1(k * b / S0)`,
 * the form the ADR prescribes and the domain uses. The plain difference cancels to zero for a very
 * small `k`, and the bound would then accept any base price. The domain's pricing module is the
 * implementation of prices; this function only checks the size of the config, and a test in
 * `apps/api` (`game-config-hubs.test.ts`) checks that the two agree.
 *
 * @param pricing Pricing parameters, defaults applied. `hub_buys` plays no part: a hub that does not
 *   buy a commodity still sells it.
 * @returns Real-valued cost in credits. Infinite when the evaluation overflows.
 */
export function wholeMaxStockCost(pricing: HubCommodityPricing): number {
  const { target_stock, max_stock, base_price, elasticity, spread } = pricing
  const scale = (base_price * target_stock) / elasticity
  const value =
    scale *
    Math.exp(elasticity * (1 - max_stock / target_stock)) *
    Math.expm1((elasticity * max_stock) / target_stock)
  // An overflow can also show as NaN (zero times infinity). The exact cost is then beyond any
  // double, so it is reported as infinite.
  const cost = (1 + spread / 2) * value
  return Number.isNaN(cost) ? Infinity : cost
}

/**
 * `min_commission_rate`: the floor under the commission on sales (ADR-0009, section 7, amendment of
 * 2026-12-15). A fraction in `[0, 1)`: the commission rate of a sale is the larger of the Trade Dock
 * level's rate and this floor, so 0 sets no floor.
 */
export const minCommissionRateSchema = z.number().min(0).lt(1, 'must be below 1')

/**
 * `default_price_tolerance_permille`: the price tolerance a client applies by default to the
 * estimate of a trade line, in thousandths, to set the line's `limit_total_credits` (ADR-0009,
 * section 3). A whole number in `[0, 1000)`: a sale accepts proceeds down to the estimate times
 * `1 - tolerance`, a purchase a cost up to the estimate times `1 + tolerance`. It is a default of
 * the client, which the player can change; the API applies no tolerance of its own.
 */
export const priceTolerancePermilleSchema = z.int().nonnegative().lt(1000, 'must be below 1000')

/**
 * `market_guards`: the caps that keep one player from moving a hub's market too far (ADR-0013,
 * roadmap `P7-07`). Each cap is a share of the commodity's `target_stock`, so it scales with the
 * size of each market:
 *
 * - `max_trade_ratio`: one trade line moves at most `floor(max_trade_ratio * target_stock)` units,
 *   so a single line moves the spot price by at most the factor `exp(elasticity * max_trade_ratio)`.
 * - `max_player_buy_ratio` and `buy_window_hours`: one player buys at most
 *   `floor(max_player_buy_ratio * target_stock)` units of one hub commodity within any
 *   `buy_window_hours` hours, whatever the number of trips. Sales have no such cap.
 *
 * Both ratios are in `(0, 1]`. The final balance pass (`P8-08`) kept the first values (0.2, 0.5
 * and 24 hours) and froze them with two targets of the balance scenarios.
 */
export const marketGuardsSchema = z.strictObject({
  max_trade_ratio: z.number().positive().max(1),
  max_player_buy_ratio: z.number().positive().max(1),
  buy_window_hours: positiveIntSchema,
})

export type MarketGuards = z.infer<typeof marketGuardsSchema>

/** The ratios of `market_guards`, each of which must allow at least one unit of every commodity. */
const MARKET_GUARD_RATIOS = ['max_trade_ratio', 'max_player_buy_ratio'] as const

/**
 * Reports each ratio of `market_guards` that allows less than one unit of a commodity: such a cap
 * would refuse every line, or every purchase, of it.
 *
 * @param ctx The refinement context.
 * @param guards The parsed `market_guards`.
 * @param targetStock The commodity's `target_stock`.
 * @param path Where to report the issue.
 */
function reportCapsBelowOneUnit(
  ctx: z.RefinementCtx,
  guards: MarketGuards,
  targetStock: number,
  path: (string | number)[],
): void {
  for (const ratio of MARKET_GUARD_RATIOS) {
    const share = guards[ratio] * targetStock
    if (share < 1) {
      ctx.addIssue({
        code: 'custom',
        path,
        message: `market_guards.${ratio} times target_stock is ${share}, which allows less than one unit`,
      })
    }
  }
}

/**
 * Schema of `gameconfig/hubs.json`: the NPC trading hubs on the map and what each trades, and the
 * trade rules that do not belong to one hub.
 */
export const hubsConfigSchema = z
  .strictObject({
    defaults: hubDefaultsSchema,
    min_commission_rate: minCommissionRateSchema,
    default_price_tolerance_permille: priceTolerancePermilleSchema,
    market_guards: marketGuardsSchema,
    /**
     * The Trade Dock stat that gives a station its number of freighters, the way `asteroids.json`
     * names `rig_slot_stat`. It uses the stepped form of `level_scaling`.
     */
    freighter_slot_stat: idSchema,
    /** The Trade Dock stat that gives the commission rate on sales at a level, before the floor. */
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
    // Zod runs this refinement even when `market_guards` failed its own schema, which reports it.
    const parsedGuards = marketGuardsSchema.safeParse(config.market_guards)
    const guards = parsedGuards.success ? parsedGuards.data : null
    config.hubs.forEach((hub, hubIndex) => {
      hub.commodities.forEach((commodity, commodityIndex) => {
        const pricing = resolveHubCommodityPricing(config.defaults, commodity)
        // Zod runs this refinement even when a field failed its own schema. Such a field is
        // already reported, and the cost of out-of-range parameters means nothing.
        if (!hubCommodityPricingSchema.safeParse(pricing).success) {
          return
        }
        if (guards !== null) {
          reportCapsBelowOneUnit(ctx, guards, commodity.target_stock, [
            'hubs',
            hubIndex,
            'commodities',
            commodityIndex,
            'target_stock',
          ])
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

export type HubsConfig = z.infer<typeof hubsConfigSchema>
