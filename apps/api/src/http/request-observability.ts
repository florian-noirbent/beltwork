import { randomUUID } from 'node:crypto'
import type { IncomingMessage } from 'node:http'
import type { FastifyInstance, FastifyReply, FastifyRequest, FastifyServerOptions } from 'fastify'
import type { AppMetrics } from '../observability/app-metrics.js'

/** Header that carries the request id, in the request (optional) and in every response. */
export const REQUEST_ID_HEADER = 'x-request-id'

/**
 * A request id a client or a proxy may choose: 1 to 128 letters, digits, `-`, `_`, `.` or `:`.
 * That covers UUIDs and the ids of common proxies and tracing headers, and keeps anything that
 * could forge a log line or flood the logs out.
 */
const ACCEPTED_REQUEST_ID = /^[A-Za-z0-9._:-]{1,128}$/

/** `route` label of a request that matched no route, so unknown paths do not each make a series. */
export const UNMATCHED_ROUTE_LABEL = 'unmatched'

/** The methods the API serves or answers a preflight for: the values of the `method` label. */
const LABELLED_METHODS: ReadonlySet<string> = new Set([
  'GET',
  'HEAD',
  'POST',
  'PUT',
  'PATCH',
  'DELETE',
  'OPTIONS',
])

/** `method` label of any other method (`PROPFIND`, `TRACE`), so the label has a fixed set. */
export const OTHER_METHOD_LABEL = 'other'

/**
 * Gives a request its id: the `X-Request-Id` the client or a proxy sent when it is acceptable
 * (`ACCEPTED_REQUEST_ID`), so one id follows a request through the proxy's logs and the API's,
 * and a new UUID otherwise. Fastify logs it as `reqId` on every line of the request logger.
 *
 * A client can choose the id of its own request, so the id correlates logs; it proves nothing.
 *
 * @param request Raw request.
 * @returns The request id.
 */
export function requestIdOf(request: IncomingMessage): string {
  const sent = request.headers[REQUEST_ID_HEADER]
  return typeof sent === 'string' && ACCEPTED_REQUEST_ID.test(sent) ? sent : randomUUID()
}

/**
 * Options of the Fastify factory for request ids: `genReqId` is `requestIdOf`, and Fastify's own
 * reading of a request id header is off, since it accepts any value.
 *
 * @returns Options to spread into `Fastify({ ... })`.
 */
export function requestIdOptions(): FastifyServerOptions {
  return { requestIdHeader: false, genReqId: requestIdOf }
}

/**
 * Counts an answered request in `beltwork_http_requests_total` and its duration in
 * `beltwork_http_request_duration_seconds`. No label holds what the client chose freely: `method`
 * is one of `LABELLED_METHODS` or `other`, `route` is the template of the matched route
 * (`/v1/station/buildings/:buildingId`) or `unmatched`, never the raw path, and `status_code` is
 * the status the API set.
 *
 * @param metrics Metrics of the process.
 * @param request Request answered.
 * @param reply Its reply, once sent.
 */
function countRequest(metrics: AppMetrics, request: FastifyRequest, reply: FastifyReply): void {
  const method = LABELLED_METHODS.has(request.method) ? request.method : OTHER_METHOD_LABEL
  const route = request.routeOptions.url ?? UNMATCHED_ROUTE_LABEL
  metrics.httpRequests.inc({ method, route, status_code: String(reply.statusCode) })
  metrics.httpRequestDuration.observe({ method, route }, reply.elapsedTime / 1000)
}

/**
 * Wraps the `frameworkErrors` handler of the Fastify factory. Fastify answers a URL it cannot
 * decode (`/%zz`) through that handler before routing, so no hook runs: this sends the request id
 * back and counts the request (as `unmatched`) there too.
 *
 * @param metrics Reads the metrics of the process, which are created after the Fastify instance.
 * @param answer Sends the error response (`sendErrorResponse`).
 * @returns The `frameworkErrors` option.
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

/**
 * Adds the hooks that observe every request: an `onRequest` hook that sends the request id back
 * as `X-Request-Id`, so a player or a test can quote it, and an `onResponse` hook that counts the
 * request (`countRequest`).
 *
 * @param app Fastify instance.
 * @param metrics Metrics of the process.
 */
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
