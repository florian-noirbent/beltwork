import {
  APP_BUILD_HEADER,
  APP_OUTDATED_ERROR_CODE,
  isAppOrigin,
  ORIGIN_NOT_ALLOWED_ERROR_CODE,
} from '@beltwork/contracts'
import type { FastifyPluginCallback, FastifyRequest } from 'fastify'
import fastifyPlugin from 'fastify-plugin'
import type { Env } from '../env-schema.js'
import { sendErrorCode } from './error-handler.js'
import { requestRouteKey, streamRouteKeys } from './route-keys.js'

/** `true` allows every origin. */
export type AllowedOrigins = readonly string[] | true

type SecuritySettings = {
  nodeEnv: Env['NODE_ENV']
  /** The `origin` option of CORS (`corsOrigin`), so the two never disagree. */
  allowedOrigins: AllowedOrigins
  /** `MIN_APP_BUILD`. */
  minAppBuild: number
  /** By `"<METHOD> <path>"` key. `streamRouteKeys` by default. */
  streamRoutes?: ReadonlySet<string>
}

/** Only these are subject to the origin check. */
const STATE_CHANGING_METHODS: ReadonlySet<string> = new Set(['POST', 'PUT', 'PATCH', 'DELETE'])

/** One year, for the API's own host only. */
export const STRICT_TRANSPORT_SECURITY = 'max-age=31536000'

/**
 * The API never answers a page, so the policy is the strictest: nothing may be loaded, framed or
 * read as another content type. `Cross-Origin-Resource-Policy` does not apply to `fetch` with CORS,
 * so the web app is not affected. HSTS is sent in production only, since development serves plain
 * HTTP.
 */
export function securityHeaders(nodeEnv: Env['NODE_ENV']): Readonly<Record<string, string>> {
  return {
    'content-security-policy': "default-src 'none'; frame-ancestors 'none'",
    'x-content-type-options': 'nosniff',
    'x-frame-options': 'DENY',
    'referrer-policy': 'no-referrer',
    'cross-origin-resource-policy': 'same-site',
    ...(nodeEnv === 'production' ? { 'strict-transport-security': STRICT_TRANSPORT_SECURITY } : {}),
  }
}

/**
 * Decides from the `Origin` header whether a request may change state or open a stream. The session
 * cookie is `SameSite=Lax`, which does not stop a page of a sibling subdomain.
 *
 * - `GET`, `HEAD` and `OPTIONS` pass, except a `GET` that opens a stream: it uses the player's
 *   session and holds a connection.
 * - A request without `Origin` passes: browsers send it with every state-changing request and every
 *   cross-origin `EventSource`.
 * - Otherwise the origin must be one that CORS allows.
 */
export function isAllowedRequestOrigin(
  method: string,
  origin: string | undefined,
  allowedOrigins: AllowedOrigins,
  opensStream = false,
): boolean {
  const isChecked = opensStream || STATE_CHANGING_METHODS.has(method.toUpperCase())
  if (!isChecked || origin === undefined) {
    return true
  }
  return allowedOrigins === true || allowedOrigins.includes(origin)
}

/** A request without a build number passes, since it says nothing of an old app. */
function isOutdatedApp(request: FastifyRequest, minAppBuild: number): boolean {
  const build = request.headers[APP_BUILD_HEADER]
  if (!isAppOrigin(request.headers.origin) || build === undefined) {
    return false
  }
  return !/^\d+$/.test(String(build)) || Number(build) < minAppBuild
}

const securityPluginBody: FastifyPluginCallback<SecuritySettings> = (app, settings, done) => {
  const headers = securityHeaders(settings.nodeEnv)
  const streamRoutes = settings.streamRoutes ?? streamRouteKeys()

  app.addHook('onRequest', async (request, reply) => {
    reply.headers(headers)
    const key = requestRouteKey(request)
    const opensStream = key !== undefined && streamRoutes.has(key)
    if (
      !isAllowedRequestOrigin(
        request.method,
        request.headers.origin,
        settings.allowedOrigins,
        opensStream,
      )
    ) {
      return sendErrorCode(request, reply, ORIGIN_NOT_ALLOWED_ERROR_CODE)
    }
    if (isOutdatedApp(request, settings.minAppBuild)) {
      return sendErrorCode(request, reply, APP_OUTDATED_ERROR_CODE)
    }
  })
  done()
}

/**
 * Adds the security headers to every response and refuses a forbidden origin or an outdated app before the input is
 * read, the session checked or the rate limit counted. Register it before the rate limit. It is not
 * encapsulated: its hook applies to the whole instance.
 */
export const securityPlugin = fastifyPlugin(securityPluginBody, {
  name: 'beltwork-security',
})
