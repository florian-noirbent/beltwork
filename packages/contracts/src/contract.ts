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
 * Delivery contracts (ADR-0011): the contract weeks with the path of their Aldrin Cycler, the
 * contracts of each week with their progress and leaderboard, and the quote of a delivery trip.
 * The delivery commit itself is `POST /v1/trade/trips` with the destination `cycler`
 * (`trade.ts`), since a delivery is a freighter trip like a trade.
 */

/** Whole credits, at least zero, within the safe integer range. */
const creditsSchema = countSchema

/** A point on the map, in map units: a double-precision number, not rounded. */
export const mapPointSchema = z.strictObject({
  x: z.number(),
  y: z.number(),
})

export type MapPoint = z.infer<typeof mapPointSchema>

/**
 * The straight path of a week's cycler, fixed when the week was created: it is at `entry` at
 * `opens_at` and at `exit` at `closes_at`, and moves at constant speed in between (ADR-0011,
 * section 2). Its position at any instant is `cyclerPosition` of `@beltwork/domain`.
 */
export const cyclerPathSchema = z.strictObject({
  entry: mapPointSchema,
  exit: mapPointSchema,
})

export type CyclerPathResponse = z.infer<typeof cyclerPathSchema>

/** A contract id, as a client sends it in a path or a body. */
export const contractIdRequestSchema = requestUuidSchema

/** A quantity of units in a request: a whole number of at least 1. */
const quantityRequestSchema = z.int().positive()

/**
 * One delivery line of a quote request: a contract of the current week and the units to deliver.
 * The resource is the contract's.
 */
export const deliveryQuoteLineSchema = z.strictObject({
  contract_id: contractIdRequestSchema,
  quantity: quantityRequestSchema,
})

export type DeliveryQuoteLine = z.infer<typeof deliveryQuoteLineSchema>

/**
 * One delivery line of a trip commit (`POST /v1/trade/trips` with the destination `cycler`): a
 * quote line with the side `deliver`. It has no limit: the reward per unit of a contract is fixed
 * for its week (ADR-0011, section 7).
 */
export const deliveryLineRequestSchema = deliveryQuoteLineSchema.extend({
  side: z.literal('deliver'),
})

export type DeliveryLineRequest = z.infer<typeof deliveryLineRequestSchema>

/**
 * Adds an issue for every line whose `contract_id` an earlier line already named: a trip delivers
 * to a contract at most once. Lines without a `contract_id` (trade lines) are skipped.
 */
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

/**
 * `POST /v1/contracts/quotes` body: at least one line, each contract at most once. Two contracts
 * that ask for the same resource are refused by the route with `400 invalid_payload`, after it has
 * read them: a trip carries a resource at most once.
 */
export const deliveryQuoteRequestSchema = z.strictObject({
  lines: z.array(deliveryQuoteLineSchema).min(1).superRefine(refineOneLinePerContract),
})

export type DeliveryQuoteRequest = z.infer<typeof deliveryQuoteRequestSchema>

/** One priced line of a delivery quote. */
export const deliveryQuoteLineResponseSchema = z.strictObject({
  contract_id: entityIdSchema,
  /** The resource the contract asks for. */
  resource_id: z.string(),
  quantity: z.int().positive(),
  /** The contract's reward per unit, fixed for its week. */
  reward_per_unit_credits: creditsSchema,
  /** `quantity * reward_per_unit_credits`, exact. No commission is taken on a delivery. */
  reward_credits: creditsSchema,
  /** The units the contract can still take before this line: its demand less its progress. */
  max_quantity: countSchema,
})

export type DeliveryQuoteLineResponse = z.infer<typeof deliveryQuoteLineResponseSchema>

/**
 * `POST /v1/contracts/quotes` body: the reward of each line and the trip to the cycler for a
 * commit now (ADR-0011, section 7). It binds nobody: other players may take the demand left first,
 * and a later commit meets the cycler elsewhere.
 */
export const deliveryQuoteResponseSchema = z.strictObject({
  contract_week_id: entityIdSchema,
  lines: z.array(deliveryQuoteLineResponseSchema),
  /** Sum of the line rewards, paid into the wallet at `arrive_at`. */
  reward_credits: creditsSchema,
  /** The instant the quote was computed for: the freighter would leave then. */
  departs_at: isoDateTimeSchema,
  /** The freighter meets the cycler, before the week's `closes_at`. */
  arrive_at: isoDateTimeSchema,
  /** Where the freighter meets the cycler. */
  meeting_point: mapPointSchema,
  /** The freighter is home and free again. It may lie after the week's `closes_at`. */
  return_at: isoDateTimeSchema,
})

export type DeliveryQuoteResponse = z.infer<typeof deliveryQuoteResponseSchema>

/** One row of a contract's leaderboard (ADR-0011, section 9). */
export const leaderboardEntrySchema = z.strictObject({
  /** 1 for the first row of the board. */
  rank: z.int().positive(),
  /** The contributor, or `null` when the player's account was deleted. */
  player_id: entityIdSchema.nullable(),
  /** The contributor's display name, or `null` when the player's account was deleted. */
  display_name: z.string().nullable(),
  units: z.int().positive(),
  /** Commit time of the player's latest delivery to the contract. */
  reached_at: isoDateTimeSchema,
  /** `true` for the row of the calling player, so a client can mark it. */
  is_own: z.boolean(),
})

export type LeaderboardEntry = z.infer<typeof leaderboardEntrySchema>

/** What the calling player has delivered to a contract, and where that ranks them. */
export const contractContributionSchema = z.strictObject({
  rank: z.int().positive(),
  units: z.int().positive(),
  reached_at: isoDateTimeSchema,
})

export type ContractContribution = z.infer<typeof contractContributionSchema>

/** One contract of a week, with its progress and the top of its leaderboard. */
export const contractSchema = z.strictObject({
  id: entityIdSchema,
  /** The issuing hub, whose contract account pays the reward. */
  hub_id: z.string(),
  /** The resource requested. */
  resource_id: z.string(),
  /** Whole credits paid per unit delivered, fixed for the week. */
  reward_per_unit_credits: creditsSchema,
  /** Whole units requested, fixed for the week. */
  demand_units: z.int().positive(),
  /** Units delivered so far, by every player, counted at commit. */
  committed_units: countSchema,
  /** Commit time of the delivery that reached the demand, or `null` while it is not full. */
  filled_at: isoDateTimeSchema.nullable(),
  /** What the contract can pay in all: the budget it was sized from. */
  budget_credits: creditsSchema,
  /** The caller's contribution, or `null` when the caller has delivered nothing to it. */
  contribution: contractContributionSchema.nullable(),
  /** Number of players on the contract's leaderboard. */
  total_contributors: countSchema,
  /** The first rows of the leaderboard (`CONTRACT_LEADERBOARD_TOP` at most), in its order. */
  leaderboard_top: z.array(leaderboardEntrySchema),
  /**
   * The reward and the demand of the contract of the same template in the latest earlier week,
   * which this one was sized from, so a client can show how the contract changed. `null` for a
   * past week, and for the first contract of a template.
   */
  previous: z
    .strictObject({
      reward_per_unit_credits: creditsSchema,
      demand_units: z.int().positive(),
    })
    .nullable(),
})

export type ContractResponse = z.infer<typeof contractSchema>

/** How many rows of each leaderboard `GET /v1/contracts` sends. */
export const CONTRACT_LEADERBOARD_TOP = 5

/**
 * `GET /v1/contracts` query string. `week` is a UTC date (`YYYY-MM-DD`) of any day of the wanted
 * week, given at most once; without it the route answers the week of the current time.
 */
export const contractsQuerySchema = z.object({
  week: singleQueryValueSchema.pipe(z.iso.date()).optional(),
})

export type ContractsQuery = z.infer<typeof contractsQuerySchema>

/**
 * `GET /v1/contracts` body: a contract week, the caller's station facts for a delivery and the
 * week's contracts, ordered by hub and resource (ADR-0011, sections 2, 7, 9 and 12).
 */
export const contractsResponseSchema = z.strictObject({
  week: z.strictObject({
    id: entityIdSchema,
    /** Monday at 00:00 UTC. */
    opens_at: isoDateTimeSchema,
    /** `opens_at` plus seven days. Deliveries are accepted before it. */
    closes_at: isoDateTimeSchema,
    /** Whether this is the week of the current time, which takes deliveries. */
    current: z.boolean(),
    cycler_path: cyclerPathSchema,
  }),
  /**
   * The caller's station and the week's cycler, for the current week; `null` for a past week and
   * for a player without a station. `position` and `freighter_speed_units_per_min` are what a
   * client needs to compute a delivery trip from the station at any instant of the week with
   * `meetCycler` of `@beltwork/domain`, as the quote route does, without a request.
   */
  station: z
    .strictObject({
      /** Where the station is on the map. */
      position: mapPointSchema,
      /** The speed of the Trade Dock's freighter, in map units per minute, at every level. */
      freighter_speed_units_per_min: z.number().positive(),
      /**
       * The latest commit instant at which a delivery from the station still meets the cycler
       * before `closes_at`, or `null` when no instant of the week is early enough.
       */
      last_delivery_at: isoDateTimeSchema.nullable(),
      /** The instant of the week at which the cycler passes nearest to the station. */
      closest_approach_at: isoDateTimeSchema,
    })
    .nullable(),
  /** The gate of contracts (D30): from which Trade Dock level a station may deliver. */
  delivery_gate: z.strictObject({
    min_trade_dock_level: z.int().positive(),
    /** The caller's Trade Dock level as stored, zero without one or without a station. */
    trade_dock_level: countSchema,
    /** Whether that level reaches the gate. It says nothing of the week, which may be closed. */
    station_may_deliver: z.boolean(),
  }),
  contracts: z.array(contractSchema),
})

export type ContractsResponse = z.infer<typeof contractsResponseSchema>

/** `GET /v1/contracts/:contractId/leaderboard` path parameters. */
export const contractLeaderboardParamsSchema = z.object({
  contractId: contractIdRequestSchema,
})

/**
 * `GET /v1/contracts/:contractId/leaderboard` query string. `cursor` is the opaque `next_cursor`
 * of a previous page, given at most once; the route answers `400 invalid_payload` when it cannot
 * be decoded.
 */
export const contractLeaderboardQuerySchema = z.object({
  cursor: singleQueryValueSchema.optional(),
})

export type ContractLeaderboardQuery = z.infer<typeof contractLeaderboardQuerySchema>

/** How many rows one page of `GET /v1/contracts/:contractId/leaderboard` holds at most. */
export const CONTRACT_LEADERBOARD_PAGE_SIZE = 50

/**
 * `GET /v1/contracts/:contractId/leaderboard` body: one page of the board, in its order, with the
 * cursor of the next page or `null`. The board of a closed contract never changes. While a
 * contract is open, a player who delivers between two pages can move from one page to another.
 */
export const contractLeaderboardResponseSchema = z.strictObject({
  contract_id: entityIdSchema,
  total_contributors: countSchema,
  entries: z.array(leaderboardEntrySchema),
  next_cursor: z.string().nullable(),
})

export type ContractLeaderboardResponse = z.infer<typeof contractLeaderboardResponseSchema>

/** The path of a line in the request, `["lines", index]`, in `details` of a delivery refusal. */
const linePathSchema = z.tuple([z.literal('lines'), z.int().nonnegative()])

/**
 * One entry of `details` of `409 contract_demand_limit`: a line for more units than its contract
 * can still take, with the largest quantity that fits. The line is refused as a whole and never cut.
 */
export const contractDemandLimitDetailSchema = z.strictObject({
  message: z.string(),
  path: linePathSchema,
  contract_id: entityIdSchema,
  quantity: z.int().positive(),
  max_quantity: countSchema,
})

export type ContractDemandLimitDetail = z.infer<typeof contractDemandLimitDetailSchema>

/**
 * The one entry of `details` of `409 cycler_out_of_reach`: the freighter would meet the cycler at
 * or after the week's end, when the cycler has left the map. It carries the station's last instant
 * for a delivery, as `GET /v1/contracts` shows it.
 */
export const cyclerOutOfReachDetailSchema = z.strictObject({
  message: z.string(),
  last_delivery_at: isoDateTimeSchema.nullable(),
  closes_at: isoDateTimeSchema,
})

export type CyclerOutOfReachDetail = z.infer<typeof cyclerOutOfReachDetailSchema>

/** `409 contract_demand_limit`, with the largest quantity of every refused line. */
export const contractDemandLimitErrorSchema = apiErrorWithDetailsSchema(
  'contract_demand_limit',
  contractDemandLimitDetailSchema,
)

/** `409 cycler_out_of_reach`, with the station's last instant for a delivery. */
export const cyclerOutOfReachErrorSchema = apiErrorWithDetailsSchema(
  'cycler_out_of_reach',
  cyclerOutOfReachDetailSchema,
)

/**
 * The `409` refusals of a delivery, for the quote and the commit: the station is below the gate,
 * the week is over, a line asks for more than its contract can take, or the freighter would come
 * too late.
 */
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
      'Return a contract week with the path of its cycler and its contracts, with their progress and leaderboards.',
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
