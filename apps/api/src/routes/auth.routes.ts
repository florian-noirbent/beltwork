import { apiRoutes, type AuthenticatedSessionResponse } from '@beltwork/contracts'
import { eq } from 'drizzle-orm'
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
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
  sessionTokenOfRequest,
} from '../services/auth.service.js'
import {
  createSessionForPlayer,
  replaceSession,
  revokeSessionAndDeleteEphemeralGuestIfNeeded,
  revokeSessionByToken,
  type SessionReplacement,
} from '../services/session.service.js'
import { createStationForPlayer } from '../services/station.service.js'
import type { AppServices, GoogleIdentityClaims, ResolvedAuthSession } from '../types/api.js'
import { serializeExpiredSessionCookie, serializeSessionCookie } from '../utils/cookies.js'
import { googleTokenErrorCode } from '../utils/google.js'
import { hashPassword, verifySignInPassword } from '../utils/passwords.js'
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
   * Signs the browser in as a player with a new session, and revokes the session its cookie held
   * before, if any, whoever's it was. A token the browser held before signing in is then worth
   * nothing after it, so a token planted or seen earlier cannot ride on the new sign-in. The
   * player of the revoked session is kept: a guest without credentials who is left this way can
   * never sign in again, and the guest cleanup deletes them (`deleteAbandonedGuests`).
   */
  async function startSession(request: FastifyRequest, reply: FastifyReply, playerId: string) {
    const previousToken = sessionTokenOfRequest(services, request)
    if (previousToken) {
      await revokeSessionByToken(services, previousToken)
    }
    const sessionToken = await createSessionForPlayer(services, playerId)
    reply.header('Set-Cookie', serializeSessionCookie(sessionToken, services.env))
  }

  /** Replaces the request's session after a change of credentials (`replaceSession`). */
  async function rotateSession(
    reply: FastifyReply,
    auth: ResolvedAuthSession,
    revoke: SessionReplacement,
  ) {
    const sessionToken = await replaceSession(services, auth, revoke)
    reply.header('Set-Cookie', serializeSessionCookie(sessionToken, services.env))
  }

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

  const handleStartNow: ContractRouteHandler<typeof routes.startNow> = async (request, reply) => {
    const player = await createGuestPlayer(services)
    await createStationForPlayer(services, player.id)

    await startSession(request, reply, player.id)

    return loadAuthenticatedSession(services, player.id)
  }

  const handleLogin: ContractRouteHandler<typeof routes.login> = async (
    request,
    reply,
    { body },
  ) => {
    const player = await findPlayerByEmail(services, normalizeEmail(body.email))
    // Hashes the password even when no player has the email, so the time does not tell.
    const verified = await verifySignInPassword(body.password, player?.password_hash)
    if (!player || !verified) {
      throw new ApiError('invalid_credentials')
    }

    await startSession(request, reply, player.id)

    return loadAuthenticatedSession(services, player.id)
  }

  const handleGoogleSignIn: ContractRouteHandler<typeof routes.googleSignIn> = async (
    request,
    reply,
    { body },
  ) => {
    const claims = await verifyGoogleToken(services, body.id_token)
    const { playerId, isNewPlayer } = await resolvePlayerForGoogleSignIn(services, claims)
    if (isNewPlayer) {
      await createStationForPlayer(services, playerId)
    }

    await startSession(request, reply, playerId)

    return loadAuthenticatedSession(services, playerId)
  }

  const handleGoogleLink: ContractRouteHandler<
    typeof routes.googleLink,
    ResolvedAuthSession
  > = async (_request, reply, { auth, body }) => {
    const claims = await verifyGoogleToken(services, body.id_token)
    const link = await linkGoogleIdentityToPlayer(services, auth.playerId, claims)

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

    if (link === 'linked') {
      await rotateSession(reply, auth, 'current')
    }

    return loadAuthenticatedSession(services, auth.playerId)
  }

  const handleSaveSettings: ContractRouteHandler<
    typeof routes.accountSettings,
    ResolvedAuthSession
  > = async (_request, reply, { auth, body }) => {
    const { display_name, email, password, portrait } = body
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
      portrait?: number
    } = {
      updatedAt: services.clock.now(),
    }

    if (display_name) {
      nextValues.displayName = display_name
    }

    if (portrait !== undefined) {
      nextValues.portrait = portrait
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

    if (nextValues.passwordHash !== undefined) {
      await rotateSession(reply, auth, 'all')
    }

    return loadAuthenticatedSession(services, auth.playerId)
  }

  const handleLogout: ContractRouteHandler<typeof routes.logout> = async (request, reply) => {
    const sessionToken = sessionTokenOfRequest(services, request)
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
