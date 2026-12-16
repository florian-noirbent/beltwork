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
 * Who runs a hub: the values of `hubOperatorSchema` of `@beltwork/game-config`, which this package
 * cannot import. A test of the API checks that the lists are equal.
 */
export const HUB_OPERATOR_VALUES = ['mars', 'moon'] as const

export const hubOperatorSchema = z.enum(HUB_OPERATOR_VALUES)

export type HubOperator = z.infer<typeof hubOperatorSchema>

/** A price in credits per unit: a finite number of at least zero, not rounded. */
const unitPriceSchema = z.number().nonnegative()

const HOUR_MS = 3_600_000

/**
 * The time ranges of the price history (`GET /v1/hubs/:hubId/commodities/:resource/history`), each
 * with its length and the width of its buckets, in milliseconds. A range ends at the time of the
 * request. Its bucket boundaries are the multiples of the bucket width since the Unix epoch, so the
 * hourly boundaries of `24h` fall on the full UTC hours and the daily ones of `30d` at UTC midnight.
 * These are display choices of the API, not game rules: the price itself never depends on time.
 */
export const HUB_PRICE_HISTORY_RANGES = {
  '24h': { durationMs: 24 * HOUR_MS, bucketMs: HOUR_MS },
  '7d': { durationMs: 7 * 24 * HOUR_MS, bucketMs: 6 * HOUR_MS },
  '30d': { durationMs: 30 * 24 * HOUR_MS, bucketMs: 24 * HOUR_MS },
} as const satisfies Readonly<
  Record<string, { readonly durationMs: number; readonly bucketMs: number }>
>

/** A key of `HUB_PRICE_HISTORY_RANGES`. */
export type HubPriceHistoryRange = keyof typeof HUB_PRICE_HISTORY_RANGES

/** The values of the `range` query parameter, in the order of `HUB_PRICE_HISTORY_RANGES`. */
export const HUB_PRICE_HISTORY_RANGE_VALUES = Object.keys(
  HUB_PRICE_HISTORY_RANGES,
) as readonly HubPriceHistoryRange[]

/** The range the price history answers when the request names none. */
export const DEFAULT_HUB_PRICE_HISTORY_RANGE = '24h' satisfies HubPriceHistoryRange

/**
 * The window of the market statistics of `GET /v1/hubs` (the price change and the traded volume):
 * the 24 hours before the request, the same length as the `24h` range of the price history.
 */
export const HUB_MARKET_STATS_WINDOW_MS = HUB_PRICE_HISTORY_RANGES['24h'].durationMs

export const hubPriceHistoryRangeSchema = z.enum(HUB_PRICE_HISTORY_RANGE_VALUES)

/**
 * The prices a hub can ever pay or charge for a unit of a commodity under its current parameters:
 * the bid at `max_stock` and the ask at a stock of zero (ADR-0009, section 2). `lowest_bid_credits`
 * is `null` when the hub does not buy the commodity.
 */
export const hubPriceRangeSchema = z.strictObject({
  lowest_bid_credits: unitPriceSchema.nullable(),
  highest_ask_credits: unitPriceSchema,
})

export type HubPriceRange = z.infer<typeof hubPriceRangeSchema>

/**
 * One commodity of a hub, as an estimate: the stored stock priced with the parameters last applied.
 * It binds nobody (ADR-0009, section 3) and stays exact for as long as nobody trades the commodity
 * at this hub, because a price does not move with time.
 */
export const hubCommoditySchema = z.strictObject({
  resource_id: z.string(),
  /** False for a good the hub sells and never buys: `max_sale_units` is then always zero. */
  hub_buys: z.boolean(),
  /** The stock, whole units. It may lie above `max_stock_units` after a change of parameters. */
  stock_units: countSchema,
  /** The stock at which the spot price is the base price. */
  target_stock_units: z.int().positive(),
  /** The hub buys nothing that would take its stock above it. */
  max_stock_units: z.int().positive(),
  /**
   * The base price (P0) last applied: the spot price at `target_stock_units`, in credits per unit.
   * With `elasticity`, `spread`, the two stocks and `hub_buys`, these are the pricing parameters of
   * the commodity, from which a client prices exact lines with the hub pricing of
   * `@beltwork/domain` (`quoteTrip`), as the quote route does.
   */
  base_price_credits: z.number().positive(),
  /** The elasticity (k) last applied: how fast the spot price moves with the stock. */
  elasticity: z.number().positive(),
  /** The spread last applied: `ask - bid` as a fraction of the spot price, in `[0, 2)`. */
  spread: z.number().nonnegative().lt(2),
  spot_price_credits: unitPriceSchema,
  /** What the hub pays per unit for a very small sale; `null` when it does not buy the commodity. */
  bid_price_credits: unitPriceSchema.nullable(),
  /** What the hub charges per unit for a very small purchase. */
  ask_price_credits: unitPriceSchema,
  price_range: hubPriceRangeSchema,
  /** The most a player can still sell to the hub, in units: the most the hub can still buy. */
  max_sale_units: countSchema,
  /** The most a player can still buy from the hub, in units: the whole stock. */
  max_purchase_units: countSchema,
  /**
   * The spot price at the start of the 24 hours before the request (`HUB_MARKET_STATS_WINDOW_MS`):
   * the price stored with the last row of the hub's history before that instant, or the base price
   * the commodity was seeded at when it has no such row.
   */
  spot_price_24h_ago_credits: unitPriceSchema,
  /** `spot_price_credits` minus `spot_price_24h_ago_credits`: negative when the price fell. */
  spot_price_change_24h_credits: z.number(),
  /** The units sold to and bought from the hub in the 24 hours before the request, both sides together. */
  traded_units_24h: countSchema,
})

export type HubCommodity = z.infer<typeof hubCommoditySchema>

/** One trading hub on the map. */
export const hubSchema = z.strictObject({
  id: z.string(),
  name: z.string(),
  operator: hubOperatorSchema,
  x: coordinateSchema,
  y: coordinateSchema,
  /**
   * Straight-line distance from the caller's station, in map units, or `null` when the caller has
   * no station.
   */
  distance_units: z.number().nonnegative().nullable(),
  /**
   * Duration of one leg of a trip from the caller's station to the hub, in milliseconds, at the
   * speed of the Trade Dock's freighter (the return leg lasts as long), or `null` when the caller
   * has no station. It is the `leg_duration_ms` a quote for this hub answers.
   */
  leg_duration_ms: countSchema.nullable(),
  /** What the hub trades, in the order of `gameconfig/hubs.json`. */
  commodities: z.array(hubCommoditySchema),
})

export type Hub = z.infer<typeof hubSchema>

/**
 * What the caller's Trade Dock gives, at the level stored for it (as a quote reads it, without a
 * settle): the commission rate of a sale, the floor `min_commission_rate` applied, the units one
 * leg of a trip carries at most, and how many freighters can be away at once.
 */
export const hubTradeDockSchema = z.strictObject({
  level: z.int().positive(),
  commission_rate: z.number().nonnegative().lt(1),
  cargo_units: z.int().positive(),
  max_active_freighters: z.int().positive(),
})

export type HubTradeDock = z.infer<typeof hubTradeDockSchema>

/**
 * `GET /v1/hubs` body: every hub, in the order of `gameconfig/hubs.json`, and the caller's Trade
 * Dock, `null` when the caller has no station or no built Trade Dock (a station needs one to trade).
 */
export const hubsResponseSchema = z.strictObject({
  hubs: z.array(hubSchema),
  trade_dock: hubTradeDockSchema.nullable(),
})

export type HubsResponse = z.infer<typeof hubsResponseSchema>

/** `GET /v1/hubs/:hubId/commodities/:resource/history` path parameters. */
export const hubPriceHistoryParamsSchema = z.object({
  hubId: hubIdRequestSchema,
  resource: resourceIdRequestSchema,
})

/** `GET /v1/hubs/:hubId/commodities/:resource/history` query string: `range`, `24h` by default. */
export const hubPriceHistoryQuerySchema = z.object({
  range: singleQueryValueSchema
    .pipe(hubPriceHistoryRangeSchema)
    .default(DEFAULT_HUB_PRICE_HISTORY_RANGE),
})

export type HubPriceHistoryQuery = z.infer<typeof hubPriceHistoryQuerySchema>

/**
 * What a point of the price history stands for: a `sale` or a `purchase` (a row of the hub's
 * history, after the trade), a `retune` (a change of parameters, which gives two points at one
 * instant: the price before it, then the price after it), or a `boundary` (a bucket boundary,
 * which carries the last price forward).
 */
export const HUB_PRICE_POINT_SOURCES = ['sale', 'purchase', 'retune', 'boundary'] as const

export const hubPricePointSourceSchema = z.enum(HUB_PRICE_POINT_SOURCES)

export type HubPricePointSource = z.infer<typeof hubPricePointSourceSchema>

/** One point of the price history: the spot price in force from `at` on. */
export const hubPricePointSchema = z.strictObject({
  at: isoDateTimeSchema,
  spot_price_credits: unitPriceSchema,
  source: hubPricePointSourceSchema,
})

export type HubPricePoint = z.infer<typeof hubPricePointSchema>

/**
 * `GET /v1/hubs/:hubId/commodities/:resource/history` body. The spot price is a step function of
 * time: it changes only at a trade or at a change of parameters, and between two points it is the
 * price of the earlier one. `points` is in time order, and at one instant the rows of the hub's
 * history come before the boundary. The first point and the last are the boundaries at `from` and
 * at `to`.
 */
export const hubPriceHistoryResponseSchema = z.strictObject({
  hub_id: z.string(),
  resource_id: z.string(),
  range: hubPriceHistoryRangeSchema,
  /** Start of the range: `to` minus the range's length. */
  from: isoDateTimeSchema,
  /** End of the range: the time of the request. */
  to: isoDateTimeSchema,
  /** Width of the buckets, in milliseconds. */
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
