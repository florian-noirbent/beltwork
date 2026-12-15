import { randomUUID } from 'node:crypto'
import type { IncomingMessage } from 'node:http'
import type { FastifyInstance, FastifyServerOptions } from 'fastify'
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
 * Adds the hooks that observe every request: an `onRequest` hook that sends the request id back
 * as `X-Request-Id`, so a player or a test can quote it, and an `onResponse` hook that counts the
 * request in `beltwork_http_requests_total` and its duration in
 * `beltwork_http_request_duration_seconds`, labelled with the route template (`/v1/station/
 * buildings/:buildingId`), never the raw path.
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
    const route = request.routeOptions.url ?? UNMATCHED_ROUTE_LABEL
    metrics.httpRequests.inc({
      method: request.method,
      route,
      status_code: String(reply.statusCode),
    })
    metrics.httpRequestDuration.observe({ method: request.method, route }, reply.elapsedTime / 1000)
    done()
  })
}
