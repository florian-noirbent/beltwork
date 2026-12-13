import { listApiRoutes, RATE_LIMITED_ERROR_CODE, type RouteContract } from '@beltwork/contracts'
import rateLimit from '@fastify/rate-limit'
import type { FastifyPluginAsync, FastifyRequest } from 'fastify'
import fastifyPlugin from 'fastify-plugin'
import { sendErrorCode } from './error-handler.js'

/** Budget of each client on the rate-limited routes. */
export type RateLimitSettings = {
  /** Requests one client (IP address) may send to the rate-limited routes per window. */
  max: number
  /** Length of the window, in milliseconds. */
  timeWindowMs: number
  /** Routes to limit. Defaults to `rateLimitedRouteKeys()`. */
  routeKeys?: ReadonlySet<string>
}

/**
 * Key of a route as Fastify reports it on a request: the method and the path pattern.
 *
 * @param method HTTP method.
 * @param path Path pattern, with `:name` parameters.
 * @returns `"<METHOD> <path>"`.
 */
function routeKey(method: string, path: string): string {
  return `${method} ${path}`
}

/**
 * Lists the routes that are rate-limited: those whose contract declares `429 rate_limited`.
 *
 * @param routes Route contracts. Defaults to every route of `apiRoutes`.
 * @returns The `"<METHOD> <path>"` key of each rate-limited route.
 */
export function rateLimitedRouteKeys(
  routes: readonly RouteContract[] = listApiRoutes().map(({ route }) => route),
): ReadonlySet<string> {
  return new Set(
    routes
      .filter((route) => route.responses[429] !== undefined)
      .map((route) => routeKey(route.method, route.path)),
  )
}

const rateLimitPluginBody: FastifyPluginAsync<RateLimitSettings> = async (app, settings) => {
  const routeKeys = settings.routeKeys ?? rateLimitedRouteKeys()
  await app.register(rateLimit, {
    global: false,
    max: settings.max,
    timeWindow: settings.timeWindowMs,
  })
  const checkRateLimit = app.createRateLimit()

  const isRateLimited = (request: FastifyRequest) => {
    const { method, url } = request.routeOptions
    return url !== undefined && routeKeys.has(routeKey(method.toString(), url))
  }

  app.addHook('onRequest', async (request, reply) => {
    if (!isRateLimited(request)) {
      return
    }

    const limit = await checkRateLimit(request)
    if (limit.isAllowed) {
      return
    }

    reply.header('x-ratelimit-limit', limit.max)
    reply.header('x-ratelimit-reset', limit.ttlInSeconds)
    if (!limit.isExceeded) {
      reply.header('x-ratelimit-remaining', limit.remaining)
      return
    }

    reply.header('x-ratelimit-remaining', 0)
    reply.header('retry-after', limit.ttlInSeconds)
    return sendErrorCode(request, reply, RATE_LIMITED_ERROR_CODE)
  })
}

/**
 * Rate-limits the routes whose contract declares `429 rate_limited`: sign-in, guest creation and
 * credential changes, which create rows or check secrets and so are what a script would abuse.
 *
 * Every rate-limited route draws on one budget per client IP address, kept in memory by this
 * process (`@fastify/rate-limit`). A request over the budget answers `429 { "error":
 * "rate_limited" }` with a `retry-after` header, before its input is read, so invalid requests
 * count too. The hook sends that envelope itself with `sendErrorCode`, the error handler's send
 * path, so it needs no error handler and no handler ever throws `rate_limited`. Every response of a rate-limited route carries the `x-ratelimit-*` headers.
 *
 * The client is `request.ip`. Behind a reverse proxy that address is the proxy's, so all clients
 * would share one budget: such a deployment must set Fastify's `trustProxy`.
 *
 * Registered with `app.register(rateLimitPlugin, settings)`. It is not encapsulated: its hook
 * applies to every route of the instance it is registered on.
 */
export const rateLimitPlugin = fastifyPlugin(rateLimitPluginBody, {
  name: 'beltwork-rate-limit',
})
