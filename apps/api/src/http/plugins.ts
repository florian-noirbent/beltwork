import cors from '@fastify/cors'
import type { FastifyInstance, FastifyServerOptions } from 'fastify'
import type { Env } from '../env-schema.js'
import { rateLimitPlugin } from './rate-limit.js'
import { securityPlugin } from './security.js'

/**
 * Production allows only `WEB_APP_URL`. Were it missing, `false` would refuse every cross-origin
 * request rather than allow them all. Elsewhere any origin is reflected.
 */
export function corsOrigin(env: Pick<Env, 'NODE_ENV' | 'WEB_APP_URL'>): string | boolean {
  if (env.NODE_ENV === 'production') {
    return env.WEB_APP_URL ?? false
  }
  return true
}

/**
 * Behind a proxy that is not trusted, every client shares the proxy's rate-limit budget. A trusted
 * proxy that is not in front of the API lets any client choose its own address.
 */
export function httpServerOptions(env: Pick<Env, 'TRUST_PROXY'>): FastifyServerOptions {
  return { trustProxy: env.TRUST_PROXY }
}

/** Call it before the routes are registered. */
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
      email: { max: env.EMAIL_RATE_LIMIT_MAX, timeWindowMs: env.EMAIL_RATE_LIMIT_WINDOW_MS },
      report: { max: env.REPORT_RATE_LIMIT_MAX, timeWindowMs: env.REPORT_RATE_LIMIT_WINDOW_MS },
      stream: { max: env.STREAM_RATE_LIMIT_MAX, timeWindowMs: env.STREAM_RATE_LIMIT_WINDOW_MS },
    },
  })
}
