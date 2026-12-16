import type { StreamEventData, StreamEventName } from '@beltwork/contracts'
import type { FastifyReply } from 'fastify'
import type { Readable } from 'node:stream'

/**
 * The wire format of a Server-Sent Events stream (`text/event-stream`, HTML Living Standard,
 * section 9.2). Each message ends with a blank line. The data of an event is one line of JSON:
 * `JSON.stringify` escapes every line break inside a string, so the line never breaks.
 */

/** The headers of an event stream response, beside those every response carries. */
export const EVENT_STREAM_HEADERS: Readonly<Record<string, string>> = {
  'content-type': 'text/event-stream; charset=utf-8',
  // No cache keeps a copy, and no proxy rewrites or compresses the stream.
  'cache-control': 'no-cache, no-transform',
  // nginx buffers a proxied response unless told not to, which would hold the events back.
  'x-accel-buffering': 'no',
}

/**
 * Formats one event of the live update stream.
 *
 * @param name The event name (`event:` field), from `streamEventSchemas`.
 * @param data The event data, typed by its schema.
 * @returns The message.
 */
export function formatStreamEvent<Name extends StreamEventName>(
  name: Name,
  data: StreamEventData<Name>,
): string {
  return `event: ${name}\ndata: ${JSON.stringify(data)}\n\n`
}

/**
 * Formats a comment, which the browser ignores: a heartbeat that keeps the connection busy.
 *
 * @param text One line of text.
 * @returns The message.
 */
export function formatStreamComment(text: string): string {
  return `: ${text}\n\n`
}

/**
 * Formats the `retry:` field, which sets how long the browser's `EventSource` waits before it
 * connects again after the stream ended or the connection broke.
 *
 * @param delayMs Milliseconds to wait.
 * @returns The message.
 */
export function formatStreamRetry(delayMs: number): string {
  return `retry: ${delayMs}\n\n`
}

/**
 * Answers a request with an event stream: status 200, `EVENT_STREAM_HEADERS`, and the body read
 * from `body` until it ends. Fastify writes the headers at once, and the hooks of the request
 * (security headers, CORS, request id) apply as to any reply.
 *
 * @param reply The reply of the request.
 * @param body The stream of formatted messages.
 * @returns The reply, sent.
 */
export function sendEventStream(reply: FastifyReply, body: Readable): FastifyReply {
  return reply.code(200).headers(EVENT_STREAM_HEADERS).send(body)
}
