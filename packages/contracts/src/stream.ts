import { z } from 'zod'
import { postedChatMessageSchema } from './chat.js'
import {
  apiErrorSchema,
  RATE_LIMITED_ERROR_CODE,
  STREAM_LIMIT_REACHED_ERROR_CODE,
  unauthorizedErrorSchema,
} from './errors.js'
import type { RouteContract } from './route.js'

/** The live update stream (ADR-0014): one Server-Sent Events stream per browser tab. */

/**
 * Every change of the station writes a journal entry, so the client loads the journal, the trips
 * and the wallet again. The data is an empty object.
 */
const journalStreamEventSchema = z.strictObject({})

/** One event per message, in the order of their ids. */
const chatStreamEventSchema = postedChatMessageSchema

/** Messages were removed, so the client loads the chat again. The data is an empty object. */
const chatRemovedStreamEventSchema = z.strictObject({})

/** By event name. */
export const streamEventSchemas = {
  journal: journalStreamEventSchema,
  chat: chatStreamEventSchema,
  chat_removed: chatRemovedStreamEventSchema,
} as const

/** The `event:` field. */
export type StreamEventName = keyof typeof streamEventSchemas

export const STREAM_EVENT_NAMES = Object.keys(streamEventSchemas) as StreamEventName[]

export type StreamEventData<Name extends StreamEventName> = z.infer<
  (typeof streamEventSchemas)[Name]
>

/**
 * A `text/event-stream` that stays open: a `retry:` field, then the events of `streamEventSchemas`,
 * with a comment line as heartbeat.
 */
const streamResponseSchema = z.string()

/**
 * `stream_limit_reached` when the player or the API process has as many open streams as allowed.
 * The web app keeps polling in both cases.
 */
export const streamRefusedErrorSchema = apiErrorSchema([
  RATE_LIMITED_ERROR_CODE,
  STREAM_LIMIT_REACHED_ERROR_CODE,
])

export const streamRoutes = {
  open: {
    method: 'GET',
    path: '/v1/stream',
    summary:
      'Open the live update stream of the session (Server-Sent Events): journal and chat changes.',
    stream: true,
    rateLimit: 'stream',
    responses: {
      200: streamResponseSchema,
      401: unauthorizedErrorSchema,
      429: streamRefusedErrorSchema,
    },
  },
} as const satisfies Record<string, RouteContract>
