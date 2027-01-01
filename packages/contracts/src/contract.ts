import { z } from 'zod'
import {
  countSchema,
  entityIdSchema,
  isoDateTimeSchema,
  requestUuidSchema,
  singleQueryValueSchema,
} from './common.js'
import {
  apiErrorSchema,
  apiErrorWithDetailsSchema,
  invalidPayloadErrorSchema,
  rateLimitedErrorSchema,
  unauthorizedErrorSchema,
} from './errors.js'
import type { RouteContract } from './route.js'

/**
 * Delivery contracts (ADR-0011). The delivery commit is `POST /v1/trade/trips` with the destination
 * `cycler` (`trade.ts`).
 */

const creditsSchema = countSchema

/** In map units, not rounded. */
export const mapPointSchema = z.strictObject({
  x: z.number(),
  y: z.number(),
})

/**
 * At `entry` at `opens_at` and at `exit` at `closes_at`, at constant speed in between (ADR-0011,
 * section 2). `cyclerPosition` of `@beltwork/domain` gives the position.
 */
export const cyclerPathSchema = z.strictObject({
  entry: mapPointSchema,
  exit: mapPointSchema,
})

const contractIdRequestSchema = requestUuidSchema

const quantityRequestSchema = z.int().positive()

const deliveryQuoteLineSchema = z.strictObject({
  contract_id: contractIdRequestSchema,
  quantity: quantityRequestSchema,
})

/** It has no limit, since the reward of a contract is fixed for its week. */
export const deliveryLineRequestSchema = deliveryQuoteLineSchema.extend({
  side: z.literal('deliver'),
})

/** Lines without a `contract_id` are skipped. */
export function refineOneLinePerContract(
  lines: readonly ({ readonly contract_id: string } | { readonly resource_id: string })[],
  context: z.RefinementCtx,
): void {
  const seen = new Set<string>()
  lines.forEach((line, index) => {
    if (!('contract_id' in line)) {
      return
    }
    if (seen.has(line.contract_id)) {
      context.addIssue({
        code: 'custom',
        path: [index, 'contract_id'],
        message: `contract ${line.contract_id} appears more than once`,
      })
    }
    seen.add(line.contract_id)
  })
}

/** The route refuses two contracts that ask for the same resource. */
export const deliveryQuoteRequestSchema = z.strictObject({
  lines: z.array(deliveryQuoteLineSchema).min(1).superRefine(refineOneLinePerContract),
})

export type DeliveryQuoteRequest = z.infer<typeof deliveryQuoteRequestSchema>

const deliveryQuoteLineResponseSchema = z.strictObject({
  contract_id: entityIdSchema,
  resource_id: z.string(),
  quantity: z.int().positive(),
  reward_per_unit_credits: creditsSchema,
  /** No commission is taken on a delivery. */
  reward_credits: creditsSchema,
  /** What the contract can still take before this line. */
  max_quantity: countSchema,
})

/**
 * An estimate for a commit now. It binds nobody: other players may take the demand first, and a
 * later commit meets the cycler elsewhere.
 */
export const deliveryQuoteResponseSchema = z.strictObject({
  contract_week_id: entityIdSchema,
  lines: z.array(deliveryQuoteLineResponseSchema),
  /** Paid into the wallet at `arrive_at`. */
  reward_credits: creditsSchema,
  /** The instant the quote was computed for. */
  departs_at: isoDateTimeSchema,
  /** The freighter meets the cycler. */
  arrive_at: isoDateTimeSchema,
  meeting_point: mapPointSchema,
  /** The freighter is home. It may lie after the week's `closes_at`. */
  return_at: isoDateTimeSchema,
})

export type DeliveryQuoteResponse = z.infer<typeof deliveryQuoteResponseSchema>

/**
 * Points. Mars and the Moon give one per credit that one of their contracts pays, and the belt gives
 * them for the help crates sent to other players.
 */
export const reputationSchema = z.strictObject({
  belt: countSchema,
  mars: countSchema,
  moon: countSchema,
})

export type Reputation = z.infer<typeof reputationSchema>

export const leaderboardEntrySchema = z.strictObject({
  /** From 1. */
  rank: z.int().positive(),
  /** `null` when the account was deleted. */
  player_id: entityIdSchema.nullable(),
  /** `null` when the account was deleted. */
  display_name: z.string().nullable(),
  units: z.int().positive(),
  /** The player's latest delivery to the contract. */
  reached_at: isoDateTimeSchema,
  /** Points on top of what the units earned, for a place at the top. Zero until the week closed. */
  reputation_bonus: countSchema,
  /** The row of the calling player. */
  is_own: z.boolean(),
})

export type LeaderboardEntry = z.infer<typeof leaderboardEntrySchema>

/** Of the calling player. */
const contractContributionSchema = z.strictObject({
  rank: z.int().positive(),
  units: z.int().positive(),
  reached_at: isoDateTimeSchema,
  reputation_bonus: countSchema,
})

export const contractSchema = z.strictObject({
  id: entityIdSchema,
  /** The issuing hub. */
  hub_id: z.string(),
  resource_id: z.string(),
  reward_per_unit_credits: creditsSchema,
  demand_units: z.int().positive(),
  /** Delivered by every player, counted at commit. */
  committed_units: countSchema,
  /** `null` while the demand is not reached. */
  filled_at: isoDateTimeSchema.nullable(),
  budget_credits: creditsSchema,
  /** `null` when the caller delivered nothing. */
  contribution: contractContributionSchema.nullable(),
  total_contributors: countSchema,
  /** How many places get the reputation bonus, with the contributors of now. */
  reputation_bonus_places: z.int().positive(),
  /** `CONTRACT_LEADERBOARD_TOP` rows at most. */
  leaderboard_top: z.array(leaderboardEntrySchema),
})

export type ContractResponse = z.infer<typeof contractSchema>

/** Rows of each leaderboard in `GET /v1/contracts`. */
export const CONTRACT_LEADERBOARD_TOP = 5

/** `week` is a UTC date of any day of the wanted week. The default is the current week. */
export const contractsQuerySchema = z.object({
  week: singleQueryValueSchema.pipe(z.iso.date()).optional(),
})

/** A week has one contract. One of before ADR-0022 has several, ordered by hub and resource. */
export const contractsResponseSchema = z.strictObject({
  week: z.strictObject({
    id: entityIdSchema,
    /** Monday at 00:00 UTC. */
    opens_at: isoDateTimeSchema,
    /** Seven days after `opens_at`. */
    closes_at: isoDateTimeSchema,
    /** The current week takes deliveries. */
    current: z.boolean(),
    cycler_path: cyclerPathSchema,
  }),
  /**
   * `null` for a past week and for a player without a station. It holds what a client needs to
   * compute a trip with `meetCycler` of `@beltwork/domain`.
   */
  station: z
    .strictObject({
      position: mapPointSchema,
      /** In map units per minute, the same at every level. */
      freighter_speed_units_per_min: z.number().positive(),
      /** The last commit instant that still meets the cycler, or `null` when there is none. */
      last_delivery_at: isoDateTimeSchema.nullable(),
      /** When the cycler passes nearest to the station. */
      closest_approach_at: isoDateTimeSchema,
    })
    .nullable(),
  /** The Trade Dock level from which a station may deliver. */
  delivery_gate: z.strictObject({
    min_trade_dock_level: z.int().positive(),
    /** Zero without a dock. */
    trade_dock_level: countSchema,
    /** It says nothing of the week, which may be closed. */
    station_may_deliver: z.boolean(),
  }),
  /** Of the calling player. */
  reputation: reputationSchema,
  /** What a rewarded place gets, in thousandths of the points of its units. */
  reputation_bonus_permille: z.int().positive(),
  contracts: z.array(contractSchema),
})

export type ContractsResponse = z.infer<typeof contractsResponseSchema>

const contractLeaderboardParamsSchema = z.object({
  contractId: contractIdRequestSchema,
})

/** `cursor` is the opaque `next_cursor` of a previous page. */
const contractLeaderboardQuerySchema = z.object({
  cursor: singleQueryValueSchema.optional(),
})

export const CONTRACT_LEADERBOARD_PAGE_SIZE = 50

/**
 * `next_cursor` is `null` on the last page. While a contract is open, a player who delivers can
 * move between two pages.
 */
export const contractLeaderboardResponseSchema = z.strictObject({
  contract_id: entityIdSchema,
  total_contributors: countSchema,
  entries: z.array(leaderboardEntrySchema),
  next_cursor: z.string().nullable(),
})

export type ContractLeaderboardResponse = z.infer<typeof contractLeaderboardResponseSchema>

/** `["lines", index]`: the refused line of the request. */
const linePathSchema = z.tuple([z.literal('lines'), z.int().nonnegative()])

/** The largest quantity that still fits. A line is refused as a whole and never cut. */
const contractDemandLimitDetailSchema = z.strictObject({
  message: z.string(),
  path: linePathSchema,
  contract_id: entityIdSchema,
  quantity: z.int().positive(),
  max_quantity: countSchema,
})

export type ContractDemandLimitDetail = z.infer<typeof contractDemandLimitDetailSchema>

/**
 * The freighter would meet the cycler at or after the week's end. Carries the last instant for a
 * delivery.
 */
const cyclerOutOfReachDetailSchema = z.strictObject({
  message: z.string(),
  last_delivery_at: isoDateTimeSchema.nullable(),
  closes_at: isoDateTimeSchema,
})

export type CyclerOutOfReachDetail = z.infer<typeof cyclerOutOfReachDetailSchema>

export const contractDemandLimitErrorSchema = apiErrorWithDetailsSchema(
  'contract_demand_limit',
  contractDemandLimitDetailSchema,
)

export const cyclerOutOfReachErrorSchema = apiErrorWithDetailsSchema(
  'cycler_out_of_reach',
  cyclerOutOfReachDetailSchema,
)

/** The `409` refusals shared by the quote and the commit of a delivery. */
export const deliveryConflictErrorSchemas = [
  apiErrorSchema(['contract_locked', 'contract_closed']),
  contractDemandLimitErrorSchema,
  cyclerOutOfReachErrorSchema,
] as const

export const contractRoutes = {
  listContracts: {
    method: 'GET',
    path: '/v1/contracts',
    summary:
      'Return a contract week with the path of its cycler and its contract, with its progress and leaderboard.',
    query: contractsQuerySchema,
    responses: {
      200: contractsResponseSchema,
      400: invalidPayloadErrorSchema,
      401: unauthorizedErrorSchema,
      404: apiErrorSchema(['contract_week_not_found']),
    },
  },
  getLeaderboard: {
    method: 'GET',
    path: '/v1/contracts/:contractId/leaderboard',
    summary: "Page through a contract's leaderboard.",
    params: contractLeaderboardParamsSchema,
    query: contractLeaderboardQuerySchema,
    responses: {
      200: contractLeaderboardResponseSchema,
      400: invalidPayloadErrorSchema,
      401: unauthorizedErrorSchema,
      404: apiErrorSchema(['contract_not_found']),
    },
  },
  createQuote: {
    method: 'POST',
    path: '/v1/contracts/quotes',
    summary:
      'Estimate a delivery trip to the cycler: the reward of each line and the meeting for a commit now.',
    body: deliveryQuoteRequestSchema,
    rateLimit: 'trade',
    responses: {
      200: deliveryQuoteResponseSchema,
      400: invalidPayloadErrorSchema,
      401: unauthorizedErrorSchema,
      404: apiErrorSchema(['station_not_found', 'contract_not_found']),
      409: z.union(deliveryConflictErrorSchemas),
      429: rateLimitedErrorSchema,
    },
  },
} as const satisfies Record<string, RouteContract>
