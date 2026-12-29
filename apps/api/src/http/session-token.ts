import { isAppOrigin, SESSION_ENDED, SESSION_TOKEN_HEADER } from '@beltwork/contracts'
import type { FastifyReply, FastifyRequest } from 'fastify'
import type { Env } from '../env-schema.js'
import {
  encodeSignedSessionCookieValue,
  serializeExpiredSessionCookie,
  serializeSessionCookie,
} from '../utils/cookies.js'

/**
 * Hands the client its session: a cookie for a browser, a header for a phone app. A script of the web
 * app cannot ask for the header, since the browser sets `Origin` itself, so the token stays out of
 * its reach.
 */
export function sendSessionToken(
  request: FastifyRequest,
  reply: FastifyReply,
  env: Env,
  token: string,
): void {
  if (isAppOrigin(request.headers.origin)) {
    reply.header(
      SESSION_TOKEN_HEADER,
      encodeSignedSessionCookieValue(token, env.SESSION_COOKIE_SECRET),
    )
  } else {
    reply.header('Set-Cookie', serializeSessionCookie(token, env))
  }
}

/** Makes the client forget its session. */
export function sendSessionEnd(request: FastifyRequest, reply: FastifyReply, env: Env): void {
  if (isAppOrigin(request.headers.origin)) {
    reply.header(SESSION_TOKEN_HEADER, SESSION_ENDED)
  } else {
    reply.header('Set-Cookie', serializeExpiredSessionCookie(env))
  }
}
