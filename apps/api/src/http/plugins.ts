import cors from '@fastify/cors'
import type { FastifyInstance, FastifyServerOptions } from 'fastify'
import type { Env } from '../env-schema.js'
import { rateLimitPlugin } from './rate-limit.js'
import { securityPlugin } from './security.js'

/**
 * The `origin` option of `@fastify/cors`: which browser origins may call the API with the
 * session cookie.
 *
 * - Production: only `WEB_APP_URL`. `config.ts` refuses to start production without it; were it
 *   missing anyway, `false` would refuse every cross-origin request rather than allow them all.
 * - Development and test: `true`, which reflects any origin, so the Vite dev server, a preview
 *   build or a LAN address work without configuration.
 *
 * @param env Parsed environment.
 * @returns The allowed origin, or `true` for any origin.
 */
export function corsOrigin(env: Pick<Env, 'NODE_ENV' | 'WEB_APP_URL'>): string | boolean {
  if (env.NODE_ENV === 'production') {
    return env.WEB_APP_URL ?? false
  }
  return true
}

/**
 * Options of the Fastify factory that come from the environment: `trustProxy` (`TRUST_PROXY`),
 * which decides whether `request.ip`, the key of the rate limit, is read from `X-Forwarded-For`.
 * Behind a reverse proxy that is not trusted, every client shares the proxy's budget; a proxy
 * that is trusted but not in front of the API lets any client choose its own address.
 *
 * @param env Parsed environment.
 * @returns Options to spread into `Fastify({ ... })`.
 */
export function httpServerOptions(env: Pick<Env, 'TRUST_PROXY'>): FastifyServerOptions {
  return { trustProxy: env.TRUST_PROXY }
}

/**
 * Registers the HTTP plugins that every route shares, in this order: CORS (`corsOrigin`); the
 * security headers and the origin check of state-changing requests (`securityPlugin`), which
 * allows the same origin as CORS; and the rate limit of the routes whose contract declares
 * `429 rate_limited` (`rateLimitPlugin`), with its budgets from the environment. Called before the
 * routes are registered.
 *
 * @param app Fastify instance.
 * @param env Parsed environment.
 */
export function registerHttpPlugins(app: FastifyInstance, env: Env): void {
  const allowedOrigin = corsOrigin(env)
  void app.register(cors, {
    origin: allowedOrigin,
    credentials: true,
    methods: ['GET', 'HEAD', 'POST', 'PATCH', 'PUT', 'DELETE', 'OPTIONS'],
  })
  void app.register(securityPlugin, { nodeEnv: env.NODE_ENV, allowedOrigin })
  void app.register(rateLimitPlugin, {
    budgets: {
      auth: { max: env.AUTH_RATE_LIMIT_MAX, timeWindowMs: env.AUTH_RATE_LIMIT_WINDOW_MS },
      trade: { max: env.TRADE_RATE_LIMIT_MAX, timeWindowMs: env.TRADE_RATE_LIMIT_WINDOW_MS },
      write: { max: env.WRITE_RATE_LIMIT_MAX, timeWindowMs: env.WRITE_RATE_LIMIT_WINDOW_MS },
      stream: { max: env.STREAM_RATE_LIMIT_MAX, timeWindowMs: env.STREAM_RATE_LIMIT_WINDOW_MS },
    },
  })
}
