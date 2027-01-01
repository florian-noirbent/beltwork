import { z } from 'zod'
import { countSchema, entityIdSchema, isoDateTimeSchema, requestUuidSchema } from './common.js'
import {
  apiErrorSchema,
  idempotencyKeyReusedErrorSchema,
  invalidPayloadErrorSchema,
  rateLimitedErrorSchema,
  unauthorizedErrorSchema,
} from './errors.js'
import type { RouteContract } from './route.js'
import { resourceAmountSchema } from './station.js'
import { helpTripSchema } from './trade.js'

/** The help crates that players send each other (ADR-0023). */

/** A crate travels whole. `reputation` is what its sender gets, in points of belt reputation. */
const helpCrateShape = {
  resources: z.array(resourceAmountSchema).min(1),
  reputation: countSchema,
} as const

/** The id names the contents, so a player never asks for another crate than the one they saw. */
const helpOptionSchema = z.strictObject({ id: z.string(), ...helpCrateShape })

export type HelpOption = z.infer<typeof helpOptionSchema>

/** What the map shows of a player who waits for help. */
export const openHelpRequestSchema = z.strictObject({
  id: entityIdSchema,
  ...helpCrateShape,
  /** From then on nobody can send the crate. */
  expires_at: isoDateTimeSchema,
})

export type OpenHelpRequest = z.infer<typeof openHelpRequestSchema>

const incomingHelpSchema = z.strictObject({
  id: entityIdSchema,
  ...helpCrateShape,
  /** `null` when the sender has deleted their account. */
  sender_name: z.string().nullable(),
  arrive_at: isoDateTimeSchema,
})

export type IncomingHelp = z.infer<typeof incomingHelpSchema>

/**
 * At most one of the three states: `options` to pick from, an open `request`, or a wait until
 * `next_request_at`, when the next day starts. `options` is empty in the other two.
 */
const helpResponseSchema = z.strictObject({
  belt_reputation: countSchema,
  options: z.array(helpOptionSchema),
  request: openHelpRequestSchema.nullable(),
  next_request_at: isoDateTimeSchema.nullable(),
  /** That the player may still make today. */
  requests_left: countSchema,
  /** On its way to the player, the next to arrive first. */
  incoming: z.array(incomingHelpSchema),
})

export type HelpResponse = z.infer<typeof helpResponseSchema>

const createHelpRequestSchema = z.strictObject({ option_id: z.string().min(1).max(64) })

const helpRequestParamsSchema = z.object({ id: requestUuidSchema })

const sendHelpResponseSchema = z.strictObject({
  trip: helpTripSchema,
  /** For this crate. */
  reputation: countSchema,
  /** After it. */
  belt_reputation: countSchema,
})

export type SendHelpResponse = z.infer<typeof sendHelpResponseSchema>

export const helpRoutes = {
  getHelp: {
    method: 'GET',
    path: '/v1/help',
    summary:
      "Show the help crates the player may ask for, or their open request, and the player's belt reputation.",
    responses: {
      200: helpResponseSchema,
      401: unauthorizedErrorSchema,
      404: apiErrorSchema(['station_not_found']),
    },
  },
  createRequest: {
    method: 'POST',
    path: '/v1/help/request',
    summary: 'Ask the other players for one of the offered help crates.',
    body: createHelpRequestSchema,
    rateLimit: 'write',
    responses: {
      200: helpResponseSchema,
      400: invalidPayloadErrorSchema,
      401: unauthorizedErrorSchema,
      404: apiErrorSchema(['station_not_found']),
      409: apiErrorSchema(['help_already_requested', 'help_not_ready', 'help_option_not_offered']),
      429: rateLimitedErrorSchema,
    },
  },
  withdrawRequest: {
    method: 'DELETE',
    path: '/v1/help/request',
    summary: 'Withdraw the open help request. The same crates are offered again.',
    rateLimit: 'write',
    responses: {
      200: helpResponseSchema,
      401: unauthorizedErrorSchema,
      404: apiErrorSchema(['station_not_found', 'help_request_not_found']),
      429: rateLimitedErrorSchema,
    },
  },
  sendHelp: {
    method: 'POST',
    path: '/v1/help/requests/:id/send',
    summary: "Send the whole crate that another player asks for, with a freighter of the caller's.",
    params: helpRequestParamsSchema,
    idempotent: true,
    rateLimit: 'trade',
    responses: {
      200: sendHelpResponseSchema,
      400: invalidPayloadErrorSchema,
      401: unauthorizedErrorSchema,
      404: apiErrorSchema(['station_not_found', 'help_request_not_found']),
      409: apiErrorSchema([
        'own_help_request',
        'trade_dock_required',
        'no_free_freighter',
        'cargo_capacity_exceeded',
        'insufficient_inventory',
      ]),
      422: idempotencyKeyReusedErrorSchema,
      429: rateLimitedErrorSchema,
    },
  },
} as const satisfies Record<string, RouteContract>
