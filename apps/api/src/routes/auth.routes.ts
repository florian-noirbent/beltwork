import { apiRoutes, type AuthenticatedSessionResponse } from '@beltwork/contracts'
import { eq } from 'drizzle-orm'
import type { FastifyInstance } from 'fastify'
import { players } from '../db/schema.js'
import { ApiError } from '../errors/api-error.js'
import { registerContractRoute, type ContractRouteHandler } from '../http/contract-route.js'
import { requireSession } from '../http/session.js'
import {
  createGuestPlayer,
  findPlayerByEmail,
  linkGoogleIdentityToPlayer,
  loadAuthProfile,
  normalizeEmail,
  resolveAuth,
  resolvePlayerForGoogleSignIn,
} from '../services/auth.service.js'
import {
  createSessionForPlayer,
  revokeSessionAndDeleteEphemeralGuestIfNeeded,
} from '../services/session.service.js'
import { createStationForPlayer } from '../services/station.service.js'
import type { AppServices, GoogleIdentityClaims, ResolvedAuthSession } from '../types/api.js'
import {
  parseCookies,
  serializeExpiredSessionCookie,
  serializeSessionCookie,
  decodeAndVerifySignedSessionCookieValue,
} from '../utils/cookies.js'
import { googleTokenErrorCode } from '../utils/google.js'
import { hashPassword, verifyPassword } from '../utils/passwords.js'
import { throwOnUniqueViolation } from '../utils/postgres-errors.js'

const routes = apiRoutes.auth

/**
 * Loads the profile of a player as the body of a successful sign-in or account response.
 *
 * @param services App services.
 * @param playerId Player to load.
 * @returns The authenticated session body.
 * @throws ApiError `player_not_found` when the player does not exist.
 */
async function loadAuthenticatedSession(
  services: AppServices,
  playerId: string,
): Promise<AuthenticatedSessionResponse> {
  const profile = await loadAuthProfile(services, playerId)
  if (!profile) {
    throw new ApiError('player_not_found')
  }

  return { authenticated: true, profile }
}

/**
 * Verifies a Google ID token.
 *
 * @param services App services.
 * @param idToken Token sent by the client.
 * @returns The claims of the token.
 * @throws ApiError `invalid_google_token` or `google_email_not_verified` when the token is
 * rejected.
 */
async function verifyGoogleToken(
  services: AppServices,
  idToken: string,
): Promise<GoogleIdentityClaims> {
  try {
    return await services.verifyGoogleIdToken(idToken)
  } catch (error) {
    throw new ApiError(googleTokenErrorCode(error))
  }
}

export function registerAuthRoutes(app: FastifyInstance, services: AppServices): void {
  /**
   * Bootstrap is the one route that reads an optional session: it reports whether there is one,
   * so it resolves the cookie itself instead of using `requireSession`.
   */
  const handleSessionBootstrap: ContractRouteHandler<typeof routes.sessionBootstrap> = async (
    request,
  ) => {
    const auth = await resolveAuth(services, request)
    const profile = auth ? await loadAuthProfile(services, auth.playerId) : null
    return profile ? { authenticated: true, profile } : { authenticated: false }
  }

  const handleStartNow: ContractRouteHandler<typeof routes.startNow> = async (_request, reply) => {
    const player = await createGuestPlayer(services)
    await createStationForPlayer(services, player.id)

    const sessionToken = await createSessionForPlayer(services, player.id)
    reply.header('Set-Cookie', serializeSessionCookie(sessionToken, services.env))

    return loadAuthenticatedSession(services, player.id)
  }

  const handleLogin: ContractRouteHandler<typeof routes.login> = async (
    _request,
    reply,
    { body },
  ) => {
    const player = await findPlayerByEmail(services, normalizeEmail(body.email))
    const passwordHash = player?.password_hash
    if (!player || !passwordHash || !(await verifyPassword(body.password, passwordHash))) {
      throw new ApiError('invalid_credentials')
    }

    const sessionToken = await createSessionForPlayer(services, player.id)
    reply.header('Set-Cookie', serializeSessionCookie(sessionToken, services.env))

    return loadAuthenticatedSession(services, player.id)
  }

  const handleGoogleSignIn: ContractRouteHandler<typeof routes.googleSignIn> = async (
    _request,
    reply,
    { body },
  ) => {
    const claims = await verifyGoogleToken(services, body.id_token)
    const { playerId, isNewPlayer } = await resolvePlayerForGoogleSignIn(services, claims)
    if (isNewPlayer) {
      await createStationForPlayer(services, playerId)
    }

    const sessionToken = await createSessionForPlayer(services, playerId)
    reply.header('Set-Cookie', serializeSessionCookie(sessionToken, services.env))

    return loadAuthenticatedSession(services, playerId)
  }

  const handleGoogleLink: ContractRouteHandler<
    typeof routes.googleLink,
    ResolvedAuthSession
  > = async (_request, _reply, { auth, body }) => {
    const claims = await verifyGoogleToken(services, body.id_token)
    await linkGoogleIdentityToPlayer(services, auth.playerId, claims)

    const [currentPlayer] = await services.db
      .select({
        authType: players.authType,
        email: players.email,
      })
      .from(players)
      .where(eq(players.id, auth.playerId))
      .limit(1)

    if (!currentPlayer) {
      throw new ApiError('player_not_found')
    }

    if (currentPlayer.authType === 'guest') {
      await throwOnUniqueViolation(
        'email_already_used',
        services.db
          .update(players)
          .set({
            authType: 'google',
            email: currentPlayer.email ?? claims.email,
            updatedAt: services.clock.now(),
          })
          .where(eq(players.id, auth.playerId)),
      )
    }

    return loadAuthenticatedSession(services, auth.playerId)
  }

  const handleSaveSettings: ContractRouteHandler<
    typeof routes.accountSettings,
    ResolvedAuthSession
  > = async (_request, _reply, { auth, body }) => {
    const { display_name, email, password } = body
    if ((email && !password) || (!email && password)) {
      throw new ApiError('invalid_payload', [
        { message: 'email and password must be provided together' },
      ])
    }

    const nextValues: {
      displayName?: string
      updatedAt: Date
      email?: string
      passwordHash?: string
      authType?: 'guest' | 'local' | 'google'
    } = {
      updatedAt: services.clock.now(),
    }

    if (display_name) {
      nextValues.displayName = display_name
    }

    if (email && password) {
      nextValues.email = normalizeEmail(email)
      nextValues.passwordHash = await hashPassword(password)
      nextValues.authType = 'local'
    }

    await throwOnUniqueViolation(
      'email_already_used',
      services.db.update(players).set(nextValues).where(eq(players.id, auth.playerId)),
    )

    return loadAuthenticatedSession(services, auth.playerId)
  }

  const handleLogout: ContractRouteHandler<typeof routes.logout> = async (request, reply) => {
    const cookies = parseCookies(request.headers.cookie)
    const signedCookieValue = cookies[services.env.SESSION_COOKIE_NAME]
    const sessionToken = decodeAndVerifySignedSessionCookieValue(
      signedCookieValue,
      services.env.SESSION_COOKIE_SECRET,
    )

    if (sessionToken) {
      await revokeSessionAndDeleteEphemeralGuestIfNeeded(services, sessionToken)
    }

    reply.header('Set-Cookie', serializeExpiredSessionCookie(services.env))
    return { ok: true }
  }

  const session = requireSession(services)
  registerContractRoute(app, routes.sessionBootstrap, handleSessionBootstrap)
  registerContractRoute(app, routes.startNow, handleStartNow)
  registerContractRoute(app, routes.login, handleLogin)
  registerContractRoute(app, routes.loginAlias, handleLogin)
  registerContractRoute(app, routes.googleSignIn, handleGoogleSignIn)
  registerContractRoute(app, routes.googleLink, handleGoogleLink, session)
  registerContractRoute(app, routes.accountSettings, handleSaveSettings, session)
  registerContractRoute(app, routes.logout, handleLogout)
}
