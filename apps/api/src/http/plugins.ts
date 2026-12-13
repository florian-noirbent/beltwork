import cors from '@fastify/cors'
import type { FastifyInstance } from 'fastify'
import type { Env } from '../env-schema.js'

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
 * Registers the HTTP plugins that every route shares: CORS (`corsOrigin`). Called before the
 * routes are registered.
 *
 * @param app Fastify instance.
 * @param env Parsed environment.
 */
export function registerHttpPlugins(app: FastifyInstance, env: Env): void {
  void app.register(cors, {
    origin: corsOrigin(env),
    credentials: true,
    methods: ['GET', 'HEAD', 'POST', 'PATCH', 'PUT', 'DELETE', 'OPTIONS'],
  })
}
