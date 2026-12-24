import { z } from 'zod'
import {
  coordinateSchema,
  countSchema,
  isoDateTimeSchema,
  singleQueryValueSchema,
} from './common.js'
import {
  apiErrorSchema,
  invalidPayloadErrorSchema,
  rateLimitedErrorSchema,
  unauthorizedErrorSchema,
} from './errors.js'
import type { RouteContract } from './route.js'
import {
  hubIdRequestSchema,
  hubQuoteParamsSchema,
  hubLimitErrorSchemas,
  resourceIdRequestSchema,
  tradeQuoteRequestSchema,
  tradeQuoteResponseSchema,
} from './trade.js'

/**
 * Copy of `hubOperatorSchema` of `@beltwork/game-config`, which this package cannot import. An API
 * test checks that they are equal.
 */
export const HUB_OPERATOR_VALUES = ['mars', 'moon'] as const

export const hubOperatorSchema = z.enum(HUB_OPERATOR_VALUES)

export type HubOperator = z.infer<typeof hubOperatorSchema>

/** In credits per unit, not rounded. */
const unitPriceSchema = z.number().nonnegative()

const HOUR_MS = 3_600_000

/**
 * The length and the bucket width of each range, in milliseconds. Bucket boundaries are multiples
 * of the width since the Unix epoch.
 */
export const HUB_PRICE_HISTORY_RANGES = {
  '24h': { durationMs: 24 * HOUR_MS, bucketMs: HOUR_MS },
  '7d': { durationMs: 7 * 24 * HOUR_MS, bucketMs: 6 * HOUR_MS },
  '30d': { durationMs: 30 * 24 * HOUR_MS, bucketMs: 24 * HOUR_MS },
} as const satisfies Readonly<
  Record<string, { readonly durationMs: number; readonly bucketMs: number }>
>

export type HubPriceHistoryRange = keyof typeof HUB_PRICE_HISTORY_RANGES

export const HUB_PRICE_HISTORY_RANGE_VALUES = Object.keys(
  HUB_PRICE_HISTORY_RANGES,
) as readonly HubPriceHistoryRange[]

export const DEFAULT_HUB_PRICE_HISTORY_RANGE = '24h' satisfies HubPriceHistoryRange

/** The 24 hours before the request. */
export const HUB_MARKET_STATS_WINDOW_MS = HUB_PRICE_HISTORY_RANGES['24h'].durationMs

const hubPriceHistoryRangeSchema = z.enum(HUB_PRICE_HISTORY_RANGE_VALUES)

/**
 * The bid at `max_stock` and the ask at a stock of zero (ADR-0009, section 2). `lowest_bid_credits`
 * is `null` when the hub does not buy the commodity.
 */
const hubPriceRangeSchema = z.strictObject({
  lowest_bid_credits: unitPriceSchema.nullable(),
  highest_ask_credits: unitPriceSchema,
})

/**
 * An estimate (ADR-0009, section 3). It stays exact until someone trades the commodity at this hub.
 */
export const hubCommoditySchema = z.strictObject({
  resource_id: z.string(),
  /** When false, `max_sale_units` is always zero. */
  hub_buys: z.boolean(),
  /** It may lie above `max_stock_units` after a change of parameters. */
  stock_units: countSchema,
  target_stock_units: z.int().positive(),
  /** The hub buys nothing that would take its stock above it. */
  max_stock_units: z.int().positive(),
  /**
   * The spot price at `target_stock_units`. With `elasticity`, `spread`, the stocks and `hub_buys`,
   * a client can price lines itself (`quoteTrip` of `@beltwork/domain`).
   */
  base_price_credits: z.number().positive(),
  elasticity: z.number().positive(),
  /** `ask - bid` as a fraction of the spot price, in `[0, 2)`. */
  spread: z.number().nonnegative().lt(2),
  spot_price_credits: unitPriceSchema,
  /** `null` when the hub does not buy the commodity. */
  bid_price_credits: unitPriceSchema.nullable(),
  /** Per unit, for a very small purchase. */
  ask_price_credits: unitPriceSchema,
  price_range: hubPriceRangeSchema,
  /** The most the hub can still buy. */
  max_sale_units: countSchema,
  /** The whole stock. */
  max_purchase_units: countSchema,
  /** Without a trade before that instant, the base price the commodity was seeded at. */
  spot_price_24h_ago_credits: unitPriceSchema,
  /** Negative when the price fell. */
  spot_price_change_24h_credits: z.number(),
  /** Sales and purchases together. */
  traded_units_24h: countSchema,
})

export type HubCommodity = z.infer<typeof hubCommoditySchema>

export const hubSchema = z.strictObject({
  id: z.string(),
  name: z.string(),
  operator: hubOperatorSchema,
  x: coordinateSchema,
  y: coordinateSchema,
  /** From the caller's station, `null` without one. */
  distance_units: z.number().nonnegative().nullable(),
  /** `null` without a station. The return leg lasts as long. */
  leg_duration_ms: countSchema.nullable(),
  /** In the order of `gameconfig/hubs.json`. */
  commodities: z.array(hubCommoditySchema),
})

export type Hub = z.infer<typeof hubSchema>

/** At the stored level. The commission rate has `min_commission_rate` applied. */
export const hubTradeDockSchema = z.strictObject({
  level: z.int().positive(),
  commission_rate: z.number().nonnegative().lt(1),
  cargo_units: z.int().positive(),
  max_active_freighters: z.int().positive(),
})

export type HubTradeDock = z.infer<typeof hubTradeDockSchema>

export const hubsResponseSchema = z.strictObject({
  hubs: z.array(hubSchema),
  trade_dock: hubTradeDockSchema.nullable(),
})

export type HubsResponse = z.infer<typeof hubsResponseSchema>

const hubPriceHistoryParamsSchema = z.object({
  hubId: hubIdRequestSchema,
  resource: resourceIdRequestSchema,
})

/** `24h` by default. */
export const hubPriceHistoryQuerySchema = z.object({
  range: singleQueryValueSchema
    .pipe(hubPriceHistoryRangeSchema)
    .default(DEFAULT_HUB_PRICE_HISTORY_RANGE),
})

const HUB_PRICE_POINT_SOURCES = ['sale', 'purchase', 'retune', 'boundary'] as const

const hubPricePointSourceSchema = z.enum(HUB_PRICE_POINT_SOURCES)

/** The spot price in force from `at` on. */
export const hubPricePointSchema = z.strictObject({
  at: isoDateTimeSchema,
  spot_price_credits: unitPriceSchema,
  source: hubPricePointSourceSchema,
})

export type HubPricePoint = z.infer<typeof hubPricePointSchema>

/**
 * The spot price is a step function: it changes only at a trade or a change of parameters. The
 * first and the last point are the boundaries at `from` and `to`.
 */
export const hubPriceHistoryResponseSchema = z.strictObject({
  hub_id: z.string(),
  resource_id: z.string(),
  range: hubPriceHistoryRangeSchema,
  from: isoDateTimeSchema,
  /** The time of the request. */
  to: isoDateTimeSchema,
  bucket_ms: z.int().positive(),
  points: z.array(hubPricePointSchema).min(2),
})

export type HubPriceHistoryResponse = z.infer<typeof hubPriceHistoryResponseSchema>

export const hubRoutes = {
  listHubs: {
    method: 'GET',
    path: '/v1/hubs',
    summary:
      'Return the trading hubs with their positions, stocks and price estimates, read without a lock.',
    responses: {
      200: hubsResponseSchema,
      401: unauthorizedErrorSchema,
    },
  },
  createQuote: {
    method: 'POST',
    path: '/v1/hubs/:hubId/quotes',
    summary:
      "Price exact trade lines at a hub for the player's station, read without a lock: an estimate that binds nobody.",
    params: hubQuoteParamsSchema,
    body: tradeQuoteRequestSchema,
    rateLimit: 'trade',
    responses: {
      200: tradeQuoteResponseSchema,
      400: invalidPayloadErrorSchema,
      401: unauthorizedErrorSchema,
      404: apiErrorSchema(['station_not_found', 'hub_not_found']),
      409: z.union([
        apiErrorSchema(['trade_dock_required', 'commodity_not_traded']),
        ...hubLimitErrorSchemas,
      ]),
      429: rateLimitedErrorSchema,
    },
  },
  getPriceHistory: {
    method: 'GET',
    path: '/v1/hubs/:hubId/commodities/:resource/history',
    summary:
      'Return the spot price of one hub commodity over a time range: one point per stored trade or retune and one per bucket boundary.',
    params: hubPriceHistoryParamsSchema,
    query: hubPriceHistoryQuerySchema,
    responses: {
      200: hubPriceHistoryResponseSchema,
      400: invalidPayloadErrorSchema,
      401: unauthorizedErrorSchema,
      404: apiErrorSchema(['hub_not_found']),
      409: apiErrorSchema(['commodity_not_traded']),
    },
  },
} as const satisfies Record<string, RouteContract>
