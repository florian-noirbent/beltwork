import { z } from 'zod'
import { coordinateSchema, countSchema } from './common.js'
import { apiErrorSchema, invalidPayloadErrorSchema, unauthorizedErrorSchema } from './errors.js'
import type { RouteContract } from './route.js'
import {
  hubQuoteParamsSchema,
  hubStockLimitErrorSchema,
  tradeQuoteRequestSchema,
  tradeQuoteResponseSchema,
} from './trade.js'

/**
 * Who runs a hub: the values of `hubOperatorSchema` of `@beltwork/game-config`, which this package
 * cannot import. A test of the API checks that the lists are equal.
 */
export const HUB_OPERATOR_VALUES = ['mars', 'moon'] as const

export const hubOperatorSchema = z.enum(HUB_OPERATOR_VALUES)

/** A price in credits per unit: a finite number of at least zero, not rounded. */
const unitPriceSchema = z.number().nonnegative()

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
  /** What the hub trades, in the order of `gameconfig/hubs.json`. */
  commodities: z.array(hubCommoditySchema),
})

export type Hub = z.infer<typeof hubSchema>

/** `GET /v1/hubs` body: every hub, in the order of `gameconfig/hubs.json`. */
export const hubsResponseSchema = z.strictObject({
  hubs: z.array(hubSchema),
})

export type HubsResponse = z.infer<typeof hubsResponseSchema>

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
    responses: {
      200: tradeQuoteResponseSchema,
      400: invalidPayloadErrorSchema,
      401: unauthorizedErrorSchema,
      404: apiErrorSchema(['station_not_found', 'hub_not_found']),
      409: z.union([
        apiErrorSchema(['trade_dock_required', 'commodity_not_traded']),
        hubStockLimitErrorSchema,
      ]),
    },
  },
} as const satisfies Record<string, RouteContract>
