import { z } from 'zod'
import { countSchema, entityIdSchema, isoDateTimeSchema, requestUuidSchema } from './common.js'
import { invalidPayloadErrorSchema, unauthorizedErrorSchema } from './errors.js'
import type { RouteContract } from './route.js'

export const NET_WORTH_LEADERBOARD_TOP_SIZE = 50

/** `station` asks for the row of one station as `focus`. */
export const netWorthLeaderboardQuerySchema = z.object({
  station: requestUuidSchema.optional(),
})

/**
 * Equal net worths share a rank ("1, 2, 2, 4", ADR-0012). `station_id` is `null` while the station
 * is hidden from the map.
 */
const netWorthLeaderboardEntrySchema = z.strictObject({
  rank: z.int().positive(),
  station_id: entityIdSchema.nullable(),
  display_name: z.string(),
  net_worth_credits: countSchema,
  is_own: z.boolean(),
})

export type NetWorthLeaderboardEntry = z.infer<typeof netWorthLeaderboardEntrySchema>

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
  /**
   * The row of the query's `station`, also when it is not in `entries`. `null` without that query,
   * and for a station that is not on the map or not on the board.
   */
  focus: netWorthLeaderboardEntrySchema.nullable(),
})

export type NetWorthLeaderboardResponse = z.infer<typeof netWorthLeaderboardResponseSchema>

export const leaderboardRoutes = {
  getLeaderboard: {
    method: 'GET',
    path: '/v1/leaderboard',
    summary: "Rank every player by net worth, with the caller's own row.",
    query: netWorthLeaderboardQuerySchema,
    responses: {
      200: netWorthLeaderboardResponseSchema,
      400: invalidPayloadErrorSchema,
      401: unauthorizedErrorSchema,
    },
  },
} as const satisfies Record<string, RouteContract>
