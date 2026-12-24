import { randomUUID } from 'node:crypto'
import type { IncomingMessage } from 'node:http'
import type { FastifyInstance, FastifyReply, FastifyRequest, FastifyServerOptions } from 'fastify'
import type { AppMetrics } from '../observability/app-metrics.js'

/** Optional in the request, sent in every response. */
export const REQUEST_ID_HEADER = 'x-request-id'

/** Keeps out anything that could forge a log line or flood the logs. */
const ACCEPTED_REQUEST_ID = /^[A-Za-z0-9._:-]{1,128}$/

/** Unknown paths must not each make a series. */
const UNMATCHED_ROUTE_LABEL = 'unmatched'

/** The values of the `method` label. */
const LABELLED_METHODS: ReadonlySet<string> = new Set([
  'GET',
  'HEAD',
  'POST',
  'PUT',
  'PATCH',
  'DELETE',
  'OPTIONS',
])

/** Any other method, so the label has a fixed set. */
const OTHER_METHOD_LABEL = 'other'

/**
 * The `X-Request-Id` of the client or a proxy when it is acceptable, otherwise a new UUID. A client
 * can choose the id, so it proves nothing.
 */
function requestIdOf(request: IncomingMessage): string {
  const sent = request.headers[REQUEST_ID_HEADER]
  return typeof sent === 'string' && ACCEPTED_REQUEST_ID.test(sent) ? sent : randomUUID()
}

/** Fastify's own reading of the header is off, since it accepts any value. */
export function requestIdOptions(): FastifyServerOptions {
  return { requestIdHeader: false, genReqId: requestIdOf }
}

/**
 * No label holds what the client chose freely: `route` is the template of the matched route, never
 * the raw path.
 */
function countRequest(metrics: AppMetrics, request: FastifyRequest, reply: FastifyReply): void {
  const method = LABELLED_METHODS.has(request.method) ? request.method : OTHER_METHOD_LABEL
  const route = request.routeOptions.url ?? UNMATCHED_ROUTE_LABEL
  metrics.httpRequests.inc({ method, route, status_code: String(reply.statusCode) })
  metrics.httpRequestDuration.observe({ method, route }, reply.elapsedTime / 1000)
}

/**
 * Fastify answers a URL it cannot decode (`/%zz`) before routing, so no hook runs. This sends the
 * request id and counts the request there too.
 */
export function observedFrameworkErrors(
  metrics: () => AppMetrics,
  answer: (error: unknown, request: FastifyRequest, reply: FastifyReply) => void,
): NonNullable<FastifyServerOptions['frameworkErrors']> {
  return (error, request, reply) => {
    void reply.header(REQUEST_ID_HEADER, request.id)
    answer(error, request, reply)
    countRequest(metrics(), request, reply)
  }
}

/** Sends the request id back and counts every request. */
export function registerRequestObservability(app: FastifyInstance, metrics: AppMetrics): void {
  app.addHook('onRequest', (request, reply, done) => {
    void reply.header(REQUEST_ID_HEADER, request.id)
    done()
  })

  app.addHook('onResponse', (request, reply, done) => {
    countRequest(metrics, request, reply)
    done()
  })
}
