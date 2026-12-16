import { ORIGIN_NOT_ALLOWED_ERROR_CODE } from '@beltwork/contracts'
import type { FastifyPluginCallback } from 'fastify'
import fastifyPlugin from 'fastify-plugin'
import type { Env } from '../env-schema.js'
import { sendErrorCode } from './error-handler.js'
import { requestRouteKey, streamRouteKeys } from './route-keys.js'

/** The settings of `securityPlugin`. */
export type SecuritySettings = {
  /** Selects the headers of `securityHeaders`. */
  nodeEnv: Env['NODE_ENV']
  /**
   * The origin a state-changing request may come from, or `true` for any and `false` for none:
   * the `origin` option of CORS (`corsOrigin`), so the two never disagree.
   */
  allowedOrigin: string | boolean
  /**
   * The routes that answer a Server-Sent Events stream, by `"<METHOD> <path>"` key, whose `Origin`
   * is checked like that of a state-changing request. Defaults to `streamRouteKeys()`, the routes
   * whose contract is `stream`.
   */
  streamRoutes?: ReadonlySet<string>
}

/** HTTP methods that change state. Only these are subject to the origin check. */
export const STATE_CHANGING_METHODS: ReadonlySet<string> = new Set([
  'POST',
  'PUT',
  'PATCH',
  'DELETE',
])

/** `Strict-Transport-Security` of production: one year, for the API's own host only. */
export const STRICT_TRANSPORT_SECURITY = 'max-age=31536000'

/**
 * The headers every response of the API carries. The API answers JSON and the metrics text only,
 * never a page, so the policy is the strictest one: nothing may be loaded or framed, and a browser
 * must not guess another content type.
 *
 * - `Content-Security-Policy: default-src 'none'; frame-ancestors 'none'`: a response opened as a
 *   page runs nothing and cannot be framed.
 * - `X-Content-Type-Options: nosniff`: a JSON body is never read as a script or a page.
 * - `X-Frame-Options: DENY`: the same as `frame-ancestors 'none'`, for older browsers.
 * - `Referrer-Policy: no-referrer`: a link followed from a response sends no URL.
 * - `Cross-Origin-Resource-Policy: same-site`: a page of another site cannot embed a response
 *   with `<img>` or `<script>`. It does not apply to `fetch` with CORS, so the web app, on its
 *   own origin, is not affected.
 * - `Strict-Transport-Security` (`STRICT_TRANSPORT_SECURITY`), in production only: browsers reach
 *   the API over HTTPS only. Development serves plain HTTP on localhost, where the header would be
 *   wrong.
 *
 * @param nodeEnv `NODE_ENV` of the process.
 * @returns Header name to value.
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
 * Decides whether a request may change state, or open a stream, from its method and its `Origin`
 * header. It is the defence against cross-site request forgery that does not rely on the browser
 * alone: the session cookie is `SameSite=Lax`, which a page of a sibling subdomain (the same site)
 * does not stop.
 *
 * - `GET`, `HEAD` and `OPTIONS` are allowed: they change nothing (a CORS preflight is an
 *   `OPTIONS`). The exception is a `GET` that opens a Server-Sent Events stream (`opensStream`):
 *   it authenticates the session, holds a connection and one of the player's stream slots, and a
 *   page of another origin could open it with the player's cookie even though CORS keeps the
 *   events from that page. It is checked like a state-changing request.
 * - A request without `Origin` is allowed. Browsers send it with every `POST`, `PUT`, `PATCH` and
 *   `DELETE`, and with every cross-origin `EventSource` request, so such a request does not come
 *   from a page of another origin in a browser.
 * - Otherwise the origin must be the allowed one, which is the origin CORS allows (`corsOrigin`):
 *   in production exactly `WEB_APP_URL`, outside production any origin. `Origin: null` (a
 *   sandboxed frame, a `file:` page) is then refused in production.
 *
 * @param method HTTP method of the request.
 * @param origin `Origin` header of the request, if any.
 * @param allowedOrigin The allowed origin, or `true` for any and `false` for none.
 * @param opensStream Whether the request opens a Server-Sent Events stream (a `stream` route).
 * @returns `true` when the request may go on.
 */
export function isAllowedRequestOrigin(
  method: string,
  origin: string | undefined,
  allowedOrigin: string | boolean,
  opensStream = false,
): boolean {
  const isChecked = opensStream || STATE_CHANGING_METHODS.has(method.toUpperCase())
  if (!isChecked || origin === undefined) {
    return true
  }
  return typeof allowedOrigin === 'boolean' ? allowedOrigin : origin === allowedOrigin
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
        settings.allowedOrigin,
        opensStream,
      )
    ) {
      return sendErrorCode(request, reply, ORIGIN_NOT_ALLOWED_ERROR_CODE)
    }
  })
  done()
}

/**
 * Adds the security headers (`securityHeaders`) to every response that passes through routing,
 * error responses included, and refuses a state-changing request, or the opening of a stream, from
 * an origin the API does not serve (`isAllowedRequestOrigin`) with
 * `403 { "error": "origin_not_allowed" }`, before its input is read, its session checked or its
 * rate limit counted.
 *
 * Registered with `app.register(securityPlugin, settings)` before the rate limit. It is not
 * encapsulated: its hook applies to every route of the instance it is registered on.
 */
export const securityPlugin = fastifyPlugin(securityPluginBody, {
  name: 'beltwork-security',
})
