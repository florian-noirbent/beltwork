import { z } from 'zod'
import { countSchema, isoDateTimeSchema } from './common.js'
import { unauthorizedErrorSchema } from './errors.js'
import type { RouteContract } from './route.js'

/** The most rows of `entries` in a `GET /v1/leaderboard` body: the top of the board. */
export const NET_WORTH_LEADERBOARD_TOP_SIZE = 50

/**
 * One row of the net worth leaderboard (ADR-0012). Players with the same net worth share a rank,
 * and the next rank skips as many places ("1, 2, 2, 4"). The board shows display names only.
 */
export const netWorthLeaderboardEntrySchema = z.strictObject({
  /** From 1. */
  rank: z.int().positive(),
  display_name: z.string(),
  /** Whole credits: the sum of the four parts of `netWorthBreakdownSchema`. */
  net_worth_credits: countSchema,
  /** Whether the row is the caller's. */
  is_own: z.boolean(),
})

export type NetWorthLeaderboardEntry = z.infer<typeof netWorthLeaderboardEntrySchema>

/**
 * The caller's row with the parts of their net worth, in whole credits (ADR-0012, section 2):
 * `credits` (the wallet and the credits in transit), `inventory_credits` and
 * `freighter_cargo_credits` (the inventory, and the goods bought at a hub that are on a freighter,
 * at the `base_value_credits` of each resource) and `buildings_credits` (the construction cost of
 * every level of every building, at the same values).
 */
export const ownNetWorthEntrySchema = z.strictObject({
  ...netWorthLeaderboardEntrySchema.omit({ is_own: true }).shape,
  credits: countSchema,
  inventory_credits: countSchema,
  freighter_cargo_credits: countSchema,
  buildings_credits: countSchema,
})

export type OwnNetWorthEntry = z.infer<typeof ownNetWorthEntrySchema>

/**
 * `GET /v1/leaderboard` body. The board is computed for every player with a station at
 * `computed_at` and kept for `LEADERBOARD_CACHE_SECONDS`, so every reader in that time gets the
 * same board. Each station is counted as stored at its last settlement (ADR-0012, section 4).
 */
export const netWorthLeaderboardResponseSchema = z.strictObject({
  /** When the board was computed. */
  computed_at: isoDateTimeSchema,
  /** Players on the board. */
  player_count: countSchema,
  /** The top of the board, in rank order: at most `NET_WORTH_LEADERBOARD_TOP_SIZE` rows. */
  entries: z.array(netWorthLeaderboardEntrySchema).max(NET_WORTH_LEADERBOARD_TOP_SIZE),
  /**
   * The caller's row, also when it is not in `entries`, or `null` when the caller was not on the
   * board when it was computed (a player who joined after `computed_at`).
   */
  own: ownNetWorthEntrySchema.nullable(),
})

export type NetWorthLeaderboardResponse = z.infer<typeof netWorthLeaderboardResponseSchema>

export const leaderboardRoutes = {
  getLeaderboard: {
    method: 'GET',
    path: '/v1/leaderboard',
    summary: "Rank every player by net worth, with the caller's own row.",
    responses: {
      200: netWorthLeaderboardResponseSchema,
      401: unauthorizedErrorSchema,
    },
  },
} as const satisfies Record<string, RouteContract>
