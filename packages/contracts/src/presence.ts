import { z } from 'zod'
import { rateLimitedErrorSchema, unauthorizedErrorSchema } from './errors.js'
import type { RouteContract } from './route.js'

/**
 * Sent with the value `1` by a page that nobody uses, whose requests come from timers and live
 * updates. Such a `GET` is no connection of the player (ADR-0014, Consequences). In lower case, as
 * Node reports header names.
 */
export const PLAYER_IDLE_HEADER = 'x-player-idle'

/** Sent by an open page once in this time while somebody uses it. */
export const PRESENCE_INTERVAL_MS = 60_000

const presenceResponseSchema = z.strictObject({})

export const presenceRoutes = {
  record: {
    method: 'POST',
    path: '/v1/presence',
    summary: 'Tell that the player is using the page, so that a play session has its true length.',
    rateLimit: 'write',
    responses: {
      200: presenceResponseSchema,
      401: unauthorizedErrorSchema,
      429: rateLimitedErrorSchema,
    },
  },
} as const satisfies Record<string, RouteContract>
