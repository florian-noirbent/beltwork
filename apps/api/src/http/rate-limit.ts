import {
  listApiRoutes,
  RATE_LIMIT_BUDGETS,
  RATE_LIMITED_ERROR_CODE,
  type RateLimitBudget,
  type RouteContract,
} from '@beltwork/contracts'
import rateLimit from '@fastify/rate-limit'
import type { FastifyPluginAsync, FastifyRequest } from 'fastify'
import fastifyPlugin from 'fastify-plugin'
import { sendErrorCode } from './error-handler.js'

/** The size of one rate-limit budget, per client. */
export type RateLimitBudgetSettings = {
  /** Requests one client (IP address) may send to the routes of the budget per window. */
  max: number
  /** Length of the window, in milliseconds. */
  timeWindowMs: number
}

/** The budgets of the rate limit, and the routes that draw on each. */
export type RateLimitSettings = {
  /** The size of every budget of `RATE_LIMIT_BUDGETS`. */
  budgets: Readonly<Record<RateLimitBudget, RateLimitBudgetSettings>>
  /** The budget of each limited route, by route key. Defaults to `rateLimitedRoutes()`. */
  routes?: ReadonlyMap<string, RateLimitBudget>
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
 * Lists the routes that are rate-limited, with their budget: those whose contract names a
 * `rateLimit` budget, which are the routes that declare `429 rate_limited`.
 *
 * @param routes Route contracts. Defaults to every route of `apiRoutes`.
 * @returns The budget of each rate-limited route, by its `"<METHOD> <path>"` key.
 */
export function rateLimitedRoutes(
  routes: readonly RouteContract[] = listApiRoutes().map(({ route }) => route),
): ReadonlyMap<string, RateLimitBudget> {
  return new Map(
    routes.flatMap((route) =>
      route.rateLimit === undefined
        ? []
        : [[routeKey(route.method, route.path), route.rateLimit] as const],
    ),
  )
}

const rateLimitPluginBody: FastifyPluginAsync<RateLimitSettings> = async (app, settings) => {
  const routes = settings.routes ?? rateLimitedRoutes()
  await app.register(rateLimit, { global: false })
  // One limiter per budget: each has a store of its own, so the budgets never count each other.
  const limiters = new Map(
    RATE_LIMIT_BUDGETS.map((budget) => {
      const { max, timeWindowMs } = settings.budgets[budget]
      return [budget, app.createRateLimit({ max, timeWindow: timeWindowMs })] as const
    }),
  )

  const limiterOf = (request: FastifyRequest) => {
    const { method, url } = request.routeOptions
    const budget = url === undefined ? undefined : routes.get(routeKey(method.toString(), url))
    return budget === undefined ? undefined : limiters.get(budget)
  }

  app.addHook('onRequest', async (request, reply) => {
    const checkRateLimit = limiterOf(request)
    if (checkRateLimit === undefined) {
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
 * Rate-limits the routes whose contract names a budget (`rateLimit`, and so declares `429
 * rate_limited`). There are three budgets (`RATE_LIMIT_BUDGETS`): `auth`, for sign-in, guest
 * creation and credential changes, which create rows or check secrets; `trade`, for the hub and
 * delivery quotes and the trip commit, which a script could call in a loop to watch or race the
 * hubs (ADR-0013); and `write`, for every other state-changing route.
 *
 * Each budget is counted per client IP address, kept in memory by this process
 * (`@fastify/rate-limit`), and the budgets are counted apart: a client that used up its trade
 * budget can still sign in. A request over its budget answers `429 { "error": "rate_limited" }`
 * with a `retry-after` header, before its input is read and before its session is checked, so
 * invalid and unauthenticated requests count too. The hook sends that envelope itself with
 * `sendErrorCode`, the error handler's send path, so it needs no error handler and no handler ever
 * throws `rate_limited`. Every response of a rate-limited route carries the `x-ratelimit-*`
 * headers of its budget.
 *
 * The client is `request.ip`. Behind a reverse proxy that address is the proxy's, so all clients
 * would share one budget: such a deployment must set Fastify's `trustProxy`. Players behind one
 * address (a shared network) share its budgets, which is why the trade budget is larger than one
 * player needs.
 *
 * Registered with `app.register(rateLimitPlugin, settings)`. It is not encapsulated: its hook
 * applies to every route of the instance it is registered on.
 */
export const rateLimitPlugin = fastifyPlugin(rateLimitPluginBody, {
  name: 'beltwork-rate-limit',
})
