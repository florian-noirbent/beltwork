import { z } from 'zod'
import { countSchema, isoDateTimeSchema } from './common.js'
import { unauthorizedErrorSchema } from './errors.js'
import type { RouteContract } from './route.js'

export const NET_WORTH_LEADERBOARD_TOP_SIZE = 50

/** Equal net worths share a rank ("1, 2, 2, 4", ADR-0012). */
const netWorthLeaderboardEntrySchema = z.strictObject({
  rank: z.int().positive(),
  display_name: z.string(),
  net_worth_credits: countSchema,
  is_own: z.boolean(),
})

/**
 * `credits` includes the credits in transit. The other parts are counted at the
 * `base_value_credits` of each resource (ADR-0012, section 2).
 */
const ownNetWorthEntrySchema = z.strictObject({
  ...netWorthLeaderboardEntrySchema.omit({ is_own: true }).shape,
  credits: countSchema,
  inventory_credits: countSchema,
  freighter_cargo_credits: countSchema,
  buildings_credits: countSchema,
})

export type OwnNetWorthEntry = z.infer<typeof ownNetWorthEntrySchema>

/** Each station counts as its last settlement stored it (ADR-0012, section 4). */
export const netWorthLeaderboardResponseSchema = z.strictObject({
  computed_at: isoDateTimeSchema,
  player_count: countSchema,
  /** In rank order. */
  entries: z.array(netWorthLeaderboardEntrySchema).max(NET_WORTH_LEADERBOARD_TOP_SIZE),
  /** Also when it is not in `entries`. `null` for a player who is not on the board. */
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
