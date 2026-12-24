import type { StreamEventData, StreamEventName } from '@beltwork/contracts'
import type { FastifyReply } from 'fastify'
import type { Readable } from 'node:stream'

export const EVENT_STREAM_HEADERS: Readonly<Record<string, string>> = {
  'content-type': 'text/event-stream; charset=utf-8',
  // No cache keeps a copy, and no proxy rewrites or compresses the stream.
  'cache-control': 'no-cache, no-transform',
  // nginx buffers a proxied response unless told not to, which would hold the events back.
  'x-accel-buffering': 'no',
}

/** The data is one line: `JSON.stringify` escapes every line break. */
export function formatStreamEvent<Name extends StreamEventName>(
  name: Name,
  data: StreamEventData<Name>,
): string {
  return `event: ${name}\ndata: ${JSON.stringify(data)}\n\n`
}

/** The browser ignores a comment: it serves as a heartbeat. */
export function formatStreamComment(text: string): string {
  return `: ${text}\n\n`
}

/** How long the browser's `EventSource` waits before it connects again. */
export function formatStreamRetry(delayMs: number): string {
  return `retry: ${delayMs}\n\n`
}

/** The hooks of the request (security headers, CORS, request id) apply as to any reply. */
export function sendEventStream(reply: FastifyReply, body: Readable): FastifyReply {
  return reply.code(200).headers(EVENT_STREAM_HEADERS).send(body)
}
