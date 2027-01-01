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
 * Trade with the hubs (ADR-0009). The trip commit and the trip list also carry the delivery trips
 * to the Aldrin Cycler (ADR-0011, section 7) and the help crates for other players (ADR-0023), which use the same freighters.
 */

const TRADE_SIDES = ['sale', 'purchase'] as const

const TRADE_TRIP_PHASE_VALUES = ['outbound', 'returning', 'completed'] as const

const tradeSideSchema = z.enum(TRADE_SIDES)
const tradeTripPhaseSchema = z.enum(TRADE_TRIP_PHASE_VALUES)

export type TradeSideValue = z.infer<typeof tradeSideSchema>
export type TradeTripPhaseValue = z.infer<typeof tradeTripPhaseSchema>

const creditsSchema = countSchema

const quantityRequestSchema = z.int().positive()

export const resourceIdRequestSchema = z.string().min(1).max(64)

export const hubIdRequestSchema = z.string().min(1).max(64)

/** Lines without a `resource_id` are skipped. */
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

const tradeQuoteLineSchema = z.strictObject({
  resource_id: resourceIdRequestSchema,
  side: tradeSideSchema,
  quantity: quantityRequestSchema,
})

export const hubQuoteParamsSchema = z.object({
  hubId: hubIdRequestSchema,
})

/** Each commodity at most once. */
export const tradeQuoteRequestSchema = z.strictObject({
  lines: z.array(tradeQuoteLineSchema).min(1).superRefine(refineOneLinePerResource),
})

export type TradeQuoteRequest = z.infer<typeof tradeQuoteRequestSchema>

/**
 * `limit_total_credits` is the least proceeds accepted for a sale, or the highest cost for a
 * purchase. A line that is worse at the commit is refused with `price_moved` (ADR-0009, section 3).
 */
const tradeTripLineRequestSchema = tradeQuoteLineSchema.extend({
  limit_total_credits: creditsSchema,
})

/**
 * The schema accepts both kinds in both destinations, so that the route can refuse a mixed trip
 * with `409 trip_mixed_destination`.
 */
const tripLineRequestSchema = z.discriminatedUnion('side', [
  tradeTripLineRequestSchema,
  deliveryLineRequestSchema,
])

/** Each commodity and each contract at most once. */
const tripLinesRequestSchema = z
  .array(tripLineRequestSchema)
  .min(1)
  .superRefine(refineOneLinePerResource)
  .superRefine(refineOneLinePerContract)

const hubTripRequestSchema = z.strictObject({
  destination: z.literal('hub').optional(),
  hub_id: hubIdRequestSchema,
  lines: tripLinesRequestSchema,
})

const cyclerTripRequestSchema = z.strictObject({
  destination: z.literal('cycler'),
  lines: tripLinesRequestSchema,
})

export const tradeTripRequestSchema = z.union([hubTripRequestSchema, cyclerTripRequestSchema])

export type TradeTripRequest = z.infer<typeof tradeTripRequestSchema>

const tradeQuoteLineResponseSchema = z.strictObject({
  resource_id: z.string(),
  side: tradeSideSchema,
  quantity: z.int().positive(),
  /** Proceeds rounded down or cost rounded up, before commission. */
  total_credits: creditsSchema,
  /** Not rounded. */
  average_unit_price_credits: z.number().nonnegative(),
  /** Zero for a purchase. */
  commission_credits: creditsSchema,
  /** The largest quantity of this side that the hub can still take. */
  max_quantity: countSchema,
  stock_after_units: countSchema,
  spot_price_after_credits: z.number().nonnegative(),
})

/** An estimate that binds nobody (ADR-0009, section 3). */
export const tradeQuoteResponseSchema = z.strictObject({
  hub_id: z.string(),
  /** With the floor applied. */
  commission_rate: z.number().nonnegative().lt(1),
  leg_duration_ms: countSchema,
  lines: z.array(tradeQuoteLineResponseSchema),
  gross_proceeds_credits: creditsSchema,
  commission_credits: creditsSchema,
  net_proceeds_credits: creditsSchema,
  purchase_cost_credits: creditsSchema,
})

export type TradeQuoteResponse = z.infer<typeof tradeQuoteResponseSchema>

const tradeTripLineSchema = z.strictObject({
  resource_id: z.string(),
  side: tradeSideSchema,
  quantity: z.int().positive(),
  /** Before commission. */
  total_credits: creditsSchema,
  /** Zero for a purchase. */
  commission_credits: creditsSchema,
})

export const tradeTripSchema = z.strictObject({
  id: entityIdSchema,
  destination: z.literal('hub'),
  hub_id: z.string(),
  phase: tradeTripPhaseSchema,
  /** The commit. */
  launched_at: isoDateTimeSchema,
  /** `transit_credits` move to the wallet. */
  arrive_at: isoDateTimeSchema,
  /** The goods bought arrive and the freighter is free. */
  return_at: isoDateTimeSchema,
  /** The net proceeds minus the part of the purchases they paid. */
  transit_credits: creditsSchema,
  lines: z.array(tradeTripLineSchema),
})

export type TradeTripResponse = z.infer<typeof tradeTripSchema>

const deliveryTripLineSchema = z.strictObject({
  side: z.literal('deliver'),
  contract_id: entityIdSchema,
  resource_id: z.string(),
  quantity: z.int().positive(),
  /** The reward. No commission is taken. */
  total_credits: creditsSchema,
})

/**
 * It meets the moving cycler at `meeting_point` and flies home empty, so its two legs differ in
 * length.
 */
export const deliveryTripSchema = z.strictObject({
  id: entityIdSchema,
  destination: z.literal('cycler'),
  contract_week_id: entityIdSchema,
  phase: tradeTripPhaseSchema,
  launched_at: isoDateTimeSchema,
  /** `transit_credits` move to the wallet. */
  arrive_at: isoDateTimeSchema,
  /** The freighter is free. */
  return_at: isoDateTimeSchema,
  meeting_point: mapPointSchema,
  /** The reward of every line. */
  transit_credits: creditsSchema,
  lines: z.array(deliveryTripLineSchema),
})

export type DeliveryTripResponse = z.infer<typeof deliveryTripSchema>

const helpTripLineSchema = z.strictObject({
  side: z.literal('help'),
  resource_id: z.string(),
  quantity: z.int().positive(),
})

/** It brings a help crate to the station of another player, flies home empty and pays no credits. */
export const helpTripSchema = z.strictObject({
  id: entityIdSchema,
  destination: z.literal('station'),
  help_request_id: entityIdSchema,
  phase: tradeTripPhaseSchema,
  launched_at: isoDateTimeSchema,
  /** The crate reaches the other station. */
  arrive_at: isoDateTimeSchema,
  /** The freighter is free. */
  return_at: isoDateTimeSchema,
  /** Where the other station was at the launch. */
  meeting_point: mapPointSchema,
  /** Always zero. */
  transit_credits: creditsSchema,
  lines: z.array(helpTripLineSchema),
})

export type HelpTripResponse = z.infer<typeof helpTripSchema>

export const freighterTripSchema = z.discriminatedUnion('destination', [
  tradeTripSchema,
  deliveryTripSchema,
  helpTripSchema,
])

export type FreighterTripResponse = z.infer<typeof freighterTripSchema>

/** The balances are those after the commit. */
const tradeTripCommitResponseSchema = z.strictObject({
  trip: freighterTripSchema,
  wallet: walletResponseSchema,
})

export type TradeTripCommitResponse = z.infer<typeof tradeTripCommitResponseSchema>

/** The active trips and the most recent completed ones, newest launch first. */
const tradeTripsResponseSchema = z.strictObject({
  trips: z.array(freighterTripSchema),
})

export type TradeTripsResponse = z.infer<typeof tradeTripsResponseSchema>

/** `["lines", index]`: the refused line of the request. */
const linePathSchema = z.tuple([z.literal('lines'), z.int().nonnegative()])

/** `max_quantity` is the largest quantity that the limit allows. A line is refused as a whole. */
const quantityLimitDetailSchema = z.strictObject({
  message: z.string(),
  path: linePathSchema,
  resource_id: z.string(),
  side: tradeSideSchema,
  quantity: z.int().positive(),
  max_quantity: countSchema,
})

export type QuantityLimitDetail = z.infer<typeof quantityLimitDetailSchema>

/** The line would take the hub's stock above `max_stock` or below zero. */
const hubStockLimitDetailSchema = quantityLimitDetailSchema

/** The proceeds after commission would be zero credits (ADR-0013). */
const zeroProceedsDetailSchema = z.strictObject({
  message: z.string(),
  path: linePathSchema,
  resource_id: z.string(),
  quantity: z.int().positive(),
})

export type ZeroProceedsDetail = z.infer<typeof zeroProceedsDetailSchema>

/** One entry for every line of the trip. `moved` marks a line that is worse than its limit. */
const priceMovedDetailSchema = z.strictObject({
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

export const hubStockLimitErrorSchema = apiErrorWithDetailsSchema(
  'hub_stock_limit',
  hubStockLimitDetailSchema,
)

export const zeroProceedsErrorSchema = apiErrorWithDetailsSchema(
  'zero_proceeds',
  zeroProceedsDetailSchema,
)

/** The `409` refusals shared by the quote and the commit. */
export const hubLimitErrorSchemas = [hubStockLimitErrorSchema, zeroProceedsErrorSchema] as const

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
