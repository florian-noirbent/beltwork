import { z } from 'zod'
import {
  apiErrorSchema,
  RATE_LIMITED_ERROR_CODE,
  STREAM_LIMIT_REACHED_ERROR_CODE,
  unauthorizedErrorSchema,
} from './errors.js'
import type { RouteContract } from './route.js'

/**
 * The live update stream (roadmap item `P8-10`, decision D12, ADR-0014): one Server-Sent Events
 * stream per signed-in browser tab that tells the web app when to load again what it would
 * otherwise poll. The events carry no game state, only what changed; the client reads the state
 * through the usual routes.
 */

/**
 * `journal`: rows were added to the player's journal. Every change of the player's station
 * (a construction, a mining phase, a factory batch, a trade trip) writes one, so the client loads
 * the journal, the trips and the wallet again. The data is an empty object.
 */
export const journalStreamEventSchema = z.strictObject({})

export type JournalStreamEvent = z.infer<typeof journalStreamEventSchema>

/**
 * `hub_prices`: the stock or the parameters of a commodity of one or more hubs changed, so their
 * prices moved. The data names the hubs. Changes that come close together are sent as one event,
 * at most one per `STREAM_HUB_PRICES_INTERVAL_MS`.
 */
export const hubPricesStreamEventSchema = z.strictObject({
  hub_ids: z.array(z.string().min(1)).min(1),
})

export type HubPricesStreamEvent = z.infer<typeof hubPricesStreamEventSchema>

/**
 * `chat`: a message was posted to the world chat. Every stream receives it. The data is an empty
 * object: the client reads the messages after the last one it has.
 */
export const chatStreamEventSchema = z.strictObject({})

export type ChatStreamEvent = z.infer<typeof chatStreamEventSchema>

/** The schema of the data of each event of the stream, by event name. */
export const streamEventSchemas = {
  journal: journalStreamEventSchema,
  hub_prices: hubPricesStreamEventSchema,
  chat: chatStreamEventSchema,
} as const

/** The name of an event of the stream (the `event:` field). */
export type StreamEventName = keyof typeof streamEventSchemas

/** Every event name of the stream. */
export const STREAM_EVENT_NAMES = Object.keys(streamEventSchemas) as StreamEventName[]

/** The data of an event, by event name. */
export type StreamEventData<Name extends StreamEventName> = z.infer<
  (typeof streamEventSchemas)[Name]
>

/**
 * `GET /v1/stream` body with status 200: a `text/event-stream` that stays open. It starts with a
 * `retry:` field, then sends the events of `streamEventSchemas`, each as `event:` and one `data:`
 * line of JSON, and a comment line (`:`) as a heartbeat. It is text, not JSON.
 */
export const streamResponseSchema = z.string()

/**
 * `GET /v1/stream` body with status 429: the client used up its `stream` rate-limit budget
 * (`rate_limited`, with a `retry-after` header), or the player, or the whole API process, already
 * has as many open streams as allowed (`stream_limit_reached`). The web app keeps polling in both
 * cases.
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
      'Open the live update stream of the session (Server-Sent Events): journal, hub price and chat changes.',
    stream: true,
    rateLimit: 'stream',
    responses: {
      200: streamResponseSchema,
      401: unauthorizedErrorSchema,
      429: streamRefusedErrorSchema,
    },
  },
} as const satisfies Record<string, RouteContract>
