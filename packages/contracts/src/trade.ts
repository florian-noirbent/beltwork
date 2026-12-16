import { z } from 'zod'
import { countSchema, entityIdSchema, isoDateTimeSchema } from './common.js'
import {
  apiErrorSchema,
  apiErrorWithDetailsSchema,
  idempotencyKeyReusedErrorSchema,
  invalidPayloadErrorSchema,
  rateLimitedErrorSchema,
  unauthorizedErrorSchema,
} from './errors.js'
import {
  deliveryConflictErrorSchemas,
  deliveryLineRequestSchema,
  mapPointSchema,
  refineOneLinePerContract,
} from './contract.js'
import type { RouteContract } from './route.js'
import { walletResponseSchema } from './wallet.js'

/**
 * Trade with the hubs (ADR-0009): the quote of exact lines, the trip commit and the player's trips.
 * Every trade is between one player and one hub, priced on the hub's stock, and travels on a
 * freighter of the player's Trade Dock. The trip commit and the trip list also carry the delivery
 * trips to the week's Aldrin Cycler (ADR-0011, section 7), which use the same freighters.
 */

/** Direction of a trade line, seen from the player: a sale to the hub or a purchase from it. */
export const TRADE_SIDES = ['sale', 'purchase'] as const

/** Where a trip is: flying to its destination, flying home, or home with its freighter free. */
export const TRADE_TRIP_PHASE_VALUES = ['outbound', 'returning', 'completed'] as const

export const tradeSideSchema = z.enum(TRADE_SIDES)
export const tradeTripPhaseSchema = z.enum(TRADE_TRIP_PHASE_VALUES)

export type TradeSideValue = z.infer<typeof tradeSideSchema>
export type TradeTripPhaseValue = z.infer<typeof tradeTripPhaseSchema>

/** Whole credits, at least zero, within the safe integer range. */
const creditsSchema = countSchema

/** A quantity of units in a request: a whole number of at least 1. */
const quantityRequestSchema = z.int().positive()

/** A resource id of `gameconfig/resources.json`, as a client sends it. */
export const resourceIdRequestSchema = z.string().min(1).max(64)

/** A hub id of `gameconfig/hubs.json`, as a client sends it. */
export const hubIdRequestSchema = z.string().min(1).max(64)

/**
 * Adds an issue for every line whose `resource_id` an earlier line already named: a trip trades a
 * commodity at most once (ADR-0009, section 5). Lines without a `resource_id` (delivery lines) are
 * skipped.
 */
function refineOneLinePerResource(
  lines: readonly ({ readonly resource_id: string } | { readonly contract_id: string })[],
  context: z.RefinementCtx,
): void {
  const seen = new Set<string>()
  lines.forEach((line, index) => {
    if (!('resource_id' in line)) {
      return
    }
    if (seen.has(line.resource_id)) {
      context.addIssue({
        code: 'custom',
        path: [index, 'resource_id'],
        message: `${line.resource_id} appears more than once`,
      })
    }
    seen.add(line.resource_id)
  })
}

/** One line of a quote request: a commodity, a side and a quantity. */
export const tradeQuoteLineSchema = z.strictObject({
  resource_id: resourceIdRequestSchema,
  side: tradeSideSchema,
  quantity: quantityRequestSchema,
})

export type TradeQuoteLine = z.infer<typeof tradeQuoteLineSchema>

/** `POST /v1/hubs/:hubId/quotes` path parameters. */
export const hubQuoteParamsSchema = z.object({
  hubId: hubIdRequestSchema,
})

/** `POST /v1/hubs/:hubId/quotes` body: at least one line, each commodity at most once. */
export const tradeQuoteRequestSchema = z.strictObject({
  lines: z.array(tradeQuoteLineSchema).min(1).superRefine(refineOneLinePerResource),
})

export type TradeQuoteRequest = z.infer<typeof tradeQuoteRequestSchema>

/**
 * One line of a trip commit: a quote line with `limit_total_credits`, the least proceeds the player
 * accepts for a sale or the highest cost for a purchase (ADR-0009, section 3). It is required: the
 * commit prices every line again under the hub lock and refuses the trip with `price_moved` when a
 * line is worse than its limit.
 */
export const tradeTripLineRequestSchema = tradeQuoteLineSchema.extend({
  limit_total_credits: creditsSchema,
})

export type TradeTripLineRequest = z.infer<typeof tradeTripLineRequestSchema>

/**
 * One line of a trip commit: a trade line (`sale` or `purchase`) for a trip to a hub, or a delivery
 * line (`deliver`) for a trip to the cycler. The schema accepts both kinds in both destinations, so
 * that the route can refuse a trip that mixes them with `409 trip_mixed_destination` (ADR-0011,
 * section 7).
 */
export const tripLineRequestSchema = z.discriminatedUnion('side', [
  tradeTripLineRequestSchema,
  deliveryLineRequestSchema,
])

export type TripLineRequest = z.infer<typeof tripLineRequestSchema>

/** The lines of a trip commit: at least one, each commodity and each contract at most once. */
const tripLinesRequestSchema = z
  .array(tripLineRequestSchema)
  .min(1)
  .superRefine(refineOneLinePerResource)
  .superRefine(refineOneLinePerContract)

/** `POST /v1/trade/trips` body of a trip to a hub: the hub and its trade lines. */
export const hubTripRequestSchema = z.strictObject({
  destination: z.literal('hub').optional(),
  hub_id: hubIdRequestSchema,
  lines: tripLinesRequestSchema,
})

/** `POST /v1/trade/trips` body of a delivery trip to the week's cycler: its delivery lines. */
export const cyclerTripRequestSchema = z.strictObject({
  destination: z.literal('cycler'),
  lines: tripLinesRequestSchema,
})

/**
 * `POST /v1/trade/trips` body: a trip to a hub (`hub_id`, and `destination` `hub` or none) or a
 * trip to the cycler (`destination` `cycler`, no `hub_id`).
 */
export const tradeTripRequestSchema = z.union([hubTripRequestSchema, cyclerTripRequestSchema])

export type TradeTripRequest = z.infer<typeof tradeTripRequestSchema>
export type HubTripRequest = z.infer<typeof hubTripRequestSchema>
export type CyclerTripRequest = z.infer<typeof cyclerTripRequestSchema>

/** One priced line of a quote. */
export const tradeQuoteLineResponseSchema = z.strictObject({
  resource_id: z.string(),
  side: tradeSideSchema,
  quantity: z.int().positive(),
  /** Proceeds of a sale (rounded down) or cost of a purchase (rounded up), before commission. */
  total_credits: creditsSchema,
  /** `total_credits / quantity`, not rounded. */
  average_unit_price_credits: z.number().nonnegative(),
  /** Commission of a sale at the station's rate; zero for a purchase. */
  commission_credits: creditsSchema,
  /**
   * The largest quantity of this side that the hub can still take at its current stock: what it
   * can still buy for a sale, its stock for a purchase.
   */
  max_quantity: countSchema,
  /** The hub's stock after the line. */
  stock_after_units: countSchema,
  /** The spot price at `stock_after_units`, in credits per unit. */
  spot_price_after_credits: z.number().nonnegative(),
})

export type TradeQuoteLineResponse = z.infer<typeof tradeQuoteLineResponseSchema>

/**
 * `POST /v1/hubs/:hubId/quotes` body: an estimate for the lines, priced on the hub's stock read
 * without a lock. It binds nobody, and stays exact for as long as nobody trades these commodities at
 * this hub, however much time passes (ADR-0009, section 3).
 */
export const tradeQuoteResponseSchema = z.strictObject({
  hub_id: z.string(),
  /** The commission rate of a sale at the station's Trade Dock level, the floor applied. */
  commission_rate: z.number().nonnegative().lt(1),
  /** Duration of one leg of a trip from the station to the hub, in milliseconds. */
  leg_duration_ms: countSchema,
  lines: z.array(tradeQuoteLineResponseSchema),
  /** Sum of the sale totals, before commission. */
  gross_proceeds_credits: creditsSchema,
  /** Sum of the commissions. */
  commission_credits: creditsSchema,
  /** `gross_proceeds_credits - commission_credits`. */
  net_proceeds_credits: creditsSchema,
  /** Sum of the purchase totals. */
  purchase_cost_credits: creditsSchema,
})

export type TradeQuoteResponse = z.infer<typeof tradeQuoteResponseSchema>

/** One line of a committed trip, with the price that the commit fixed for good (D19). */
export const tradeTripLineSchema = z.strictObject({
  resource_id: z.string(),
  side: tradeSideSchema,
  quantity: z.int().positive(),
  /** Final proceeds of a sale or cost of a purchase, before commission. */
  total_credits: creditsSchema,
  /** Commission of a sale; zero for a purchase. */
  commission_credits: creditsSchema,
})

export type TradeTripLineResponse = z.infer<typeof tradeTripLineSchema>

/** A trip of one freighter from the player's station to one hub and back (ADR-0009, section 5). */
export const tradeTripSchema = z.strictObject({
  id: entityIdSchema,
  destination: z.literal('hub'),
  hub_id: z.string(),
  phase: tradeTripPhaseSchema,
  /** The commit. */
  launched_at: isoDateTimeSchema,
  /** The freighter reaches the hub, and `transit_credits` move to the wallet. */
  arrive_at: isoDateTimeSchema,
  /** The freighter is home with the goods bought, and free again. */
  return_at: isoDateTimeSchema,
  /** The net proceeds minus the part of the purchases they paid, released at `arrive_at`. */
  transit_credits: creditsSchema,
  lines: z.array(tradeTripLineSchema),
})

export type TradeTripResponse = z.infer<typeof tradeTripSchema>

/** One line of a committed delivery trip, with the reward that the commit fixed. */
export const deliveryTripLineSchema = z.strictObject({
  side: z.literal('deliver'),
  contract_id: entityIdSchema,
  /** The resource the contract asks for, which left the station for good at commit. */
  resource_id: z.string(),
  quantity: z.int().positive(),
  /** The reward: `quantity` times the contract's reward per unit. No commission is taken. */
  total_credits: creditsSchema,
})

export type DeliveryTripLineResponse = z.infer<typeof deliveryTripLineSchema>

/**
 * A trip of one freighter from the player's station to the Aldrin Cycler of a contract week and
 * back (ADR-0011, section 7). It meets the moving cycler at `arrive_at` at `meeting_point` and
 * flies home empty from there, so its two legs differ in length.
 */
export const deliveryTripSchema = z.strictObject({
  id: entityIdSchema,
  destination: z.literal('cycler'),
  contract_week_id: entityIdSchema,
  phase: tradeTripPhaseSchema,
  /** The commit. */
  launched_at: isoDateTimeSchema,
  /** The freighter meets the cycler, and `transit_credits` move to the wallet. */
  arrive_at: isoDateTimeSchema,
  /** The freighter is home, and free again. */
  return_at: isoDateTimeSchema,
  /** Where the freighter meets the cycler. */
  meeting_point: mapPointSchema,
  /** The reward of every line, released at `arrive_at`. */
  transit_credits: creditsSchema,
  lines: z.array(deliveryTripLineSchema),
})

export type DeliveryTripResponse = z.infer<typeof deliveryTripSchema>

/** Any trip of the player's freighters: to a hub or to the cycler, told apart by `destination`. */
export const freighterTripSchema = z.discriminatedUnion('destination', [
  tradeTripSchema,
  deliveryTripSchema,
])

export type FreighterTripResponse = z.infer<typeof freighterTripSchema>

/** `POST /v1/trade/trips` body: the trip as committed, and the balances after the commit. */
export const tradeTripCommitResponseSchema = z.strictObject({
  trip: freighterTripSchema,
  wallet: walletResponseSchema,
})

export type TradeTripCommitResponse = z.infer<typeof tradeTripCommitResponseSchema>

/**
 * `GET /v1/trade/trips` body: the player's active trips and the most recent completed ones, newest
 * launch first, to hubs and to the cycler alike: every trip uses a freighter of the Trade Dock.
 */
export const tradeTripsResponseSchema = z.strictObject({
  trips: z.array(freighterTripSchema),
})

export type TradeTripsResponse = z.infer<typeof tradeTripsResponseSchema>

/** The path of a line in the request, `["lines", index]`, in `details` of a trade refusal. */
const linePathSchema = z.tuple([z.literal('lines'), z.int().nonnegative()])

/**
 * One entry of `details` of a refusal by a quantity cap (`hub_stock_limit`, `trade_size_limit` or
 * `player_buy_limit`): a refused line, with the largest quantity of its side that this cap allows.
 * The line is refused as a whole and never filled in part. Each cap reports its own largest
 * quantity, so a line cut to it may still meet another cap.
 */
export const quantityLimitDetailSchema = z.strictObject({
  message: z.string(),
  path: linePathSchema,
  resource_id: z.string(),
  side: tradeSideSchema,
  quantity: z.int().positive(),
  max_quantity: countSchema,
})

export type QuantityLimitDetail = z.infer<typeof quantityLimitDetailSchema>

/**
 * One entry of `details` of `409 hub_stock_limit`: a line that would take the hub's stock above
 * `max_stock` (a sale) or below zero (a purchase), with the largest quantity of its side that fits.
 */
export const hubStockLimitDetailSchema = quantityLimitDetailSchema

export type HubStockLimitDetail = QuantityLimitDetail

/**
 * One entry of `details` of `409 zero_proceeds`: a sale line whose proceeds, once the commission
 * is taken, would be zero credits (ADR-0013). The goods would leave the station for nothing.
 */
export const zeroProceedsDetailSchema = z.strictObject({
  message: z.string(),
  path: linePathSchema,
  resource_id: z.string(),
  quantity: z.int().positive(),
})

export type ZeroProceedsDetail = z.infer<typeof zeroProceedsDetailSchema>

/**
 * One entry of `details` of `409 price_moved`, one for every line of the trip: the fresh price of
 * the line under the hub lock, and `moved` when it is worse than the line's `limit_total_credits`.
 * The client can commit again with new limits.
 */
export const priceMovedDetailSchema = z.strictObject({
  message: z.string(),
  path: linePathSchema,
  resource_id: z.string(),
  side: tradeSideSchema,
  quantity: z.int().positive(),
  total_credits: creditsSchema,
  commission_credits: creditsSchema,
  limit_total_credits: creditsSchema,
  moved: z.boolean(),
})

export type PriceMovedDetail = z.infer<typeof priceMovedDetailSchema>

/** `409 hub_stock_limit`, with the largest quantity of every refused line. */
export const hubStockLimitErrorSchema = apiErrorWithDetailsSchema(
  'hub_stock_limit',
  hubStockLimitDetailSchema,
)

/**
 * `409 trade_size_limit`: lines that move more than `floor(max_trade_ratio * target_stock)` units of
 * their commodity (ADR-0013), each with that largest quantity.
 */
export const tradeSizeLimitErrorSchema = apiErrorWithDetailsSchema(
  'trade_size_limit',
  quantityLimitDetailSchema,
)

/**
 * `409 player_buy_limit`: purchase lines that would take what the player bought of their commodity
 * at this hub within the buy window above its cap (ADR-0013), each with what the player may still
 * buy in the window.
 */
export const playerBuyLimitErrorSchema = apiErrorWithDetailsSchema(
  'player_buy_limit',
  quantityLimitDetailSchema,
)

/** `409 zero_proceeds`, with every sale line that would pay nothing. */
export const zeroProceedsErrorSchema = apiErrorWithDetailsSchema(
  'zero_proceeds',
  zeroProceedsDetailSchema,
)

/**
 * The `409` refusals of a hub that carry details, for the quote and the commit: the quantity caps
 * and the sale that pays nothing.
 */
export const hubLimitErrorSchemas = [
  hubStockLimitErrorSchema,
  tradeSizeLimitErrorSchema,
  playerBuyLimitErrorSchema,
  zeroProceedsErrorSchema,
] as const

/** `409 price_moved`, with the fresh price of every line. */
export const priceMovedErrorSchema = apiErrorWithDetailsSchema(
  'price_moved',
  priceMovedDetailSchema,
)

export const tradeRoutes = {
  commitTrip: {
    method: 'POST',
    path: '/v1/trade/trips',
    summary:
      "Commit a freighter trip: to a hub, priced under the hub's lock, or to the week's cycler, counted under the cycler's lock.",
    body: tradeTripRequestSchema,
    idempotent: true,
    rateLimit: 'trade',
    responses: {
      200: tradeTripCommitResponseSchema,
      400: invalidPayloadErrorSchema,
      401: unauthorizedErrorSchema,
      404: apiErrorSchema([
        'station_not_found',
        'hub_not_found',
        'wallet_not_found',
        'contract_not_found',
      ]),
      409: z.union([
        apiErrorSchema([
          'trip_mixed_destination',
          'trade_dock_required',
          'no_free_freighter',
          'cargo_capacity_exceeded',
          'commodity_not_traded',
          'insufficient_inventory',
          'insufficient_funds',
          'storage_full',
        ]),
        ...hubLimitErrorSchemas,
        priceMovedErrorSchema,
        ...deliveryConflictErrorSchemas,
      ]),
      422: idempotencyKeyReusedErrorSchema,
      429: rateLimitedErrorSchema,
    },
  },
  listTrips: {
    method: 'GET',
    path: '/v1/trade/trips',
    summary:
      "Settle the player's station, then return its active trips and the latest completed ones.",
    responses: {
      200: tradeTripsResponseSchema,
      401: unauthorizedErrorSchema,
      404: apiErrorSchema(['station_not_found']),
    },
  },
} as const satisfies Record<string, RouteContract>
