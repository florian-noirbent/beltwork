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
import { requestRouteKey, routeKey } from './route-keys.js'

type RateLimitBudgetSettings = {
  /** Per client (IP address) and window. */
  max: number
  timeWindowMs: number
}

type RateLimitSettings = {
  budgets: Readonly<Record<RateLimitBudget, RateLimitBudgetSettings>>
  /** By route key. `rateLimitedRoutes` by default. */
  routes?: ReadonlyMap<string, RateLimitBudget>
}

/** The routes whose contract names a `rateLimit` budget. */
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
    const key = requestRouteKey(request)
    const budget = key === undefined ? undefined : routes.get(key)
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
 * Rate-limits the routes whose contract names a budget, per client IP address, in the memory of
 * this process. It runs before the input is read and the session is checked, so invalid requests
 * count too.
 *
 * The client is `request.ip`: behind a reverse proxy, `TRUST_PROXY` must be set. Players behind one
 * address share its budgets. The plugin is not encapsulated: its hook applies to the whole
 * instance.
 */
export const rateLimitPlugin = fastifyPlugin(rateLimitPluginBody, {
  name: 'beltwork-rate-limit',
})
