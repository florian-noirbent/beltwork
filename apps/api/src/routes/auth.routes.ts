import { apiRoutes, type AuthenticatedSessionResponse } from '@beltwork/contracts'
import { eq } from 'drizzle-orm'
import type { FastifyInstance } from 'fastify'
import { players } from '../db/schema.js'
import { registerContractRoute, type ContractRouteHandler } from '../http/contract-route.js'
import { requireSession } from '../http/session.js'
import { invalidPayload } from '../http/validation.js'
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
import type { AppServices, ResolvedAuthSession } from '../types/api.js'
import {
  parseCookies,
  serializeExpiredSessionCookie,
  serializeSessionCookie,
  decodeAndVerifySignedSessionCookieValue,
} from '../utils/cookies.js'
import { googleTokenErrorCode } from '../utils/google.js'
import { hashPassword, verifyPassword } from '../utils/passwords.js'
import { isUniqueViolation } from '../utils/postgres-errors.js'

const routes = apiRoutes.auth

const playerNotFound = { error: 'player_not_found' } as const

/**
 * Loads the profile of a player as the body of a successful sign-in or account response.
 *
 * @param services App services.
 * @param playerId Player to load.
 * @returns The authenticated session body, or `null` when the player does not exist.
 */
async function loadAuthenticatedSession(
  services: AppServices,
  playerId: string,
): Promise<AuthenticatedSessionResponse | null> {
  const profile = await loadAuthProfile(services, playerId)
  return profile ? { authenticated: true, profile } : null
}

export function registerAuthRoutes(app: FastifyInstance, services: AppServices): void {
  const handleSessionBootstrap: ContractRouteHandler<typeof routes.sessionBootstrap> = async (
    request,
  ) => {
    const auth = await resolveAuth(services, request)
    if (!auth) {
      return {
        authenticated: false,
      }
    }

    const profile = await loadAuthProfile(services, auth.playerId)
    if (!profile) {
      return {
        authenticated: false,
      }
    }

    return {
      authenticated: true,
      profile,
    }
  }

  const handleStartNow: ContractRouteHandler<typeof routes.startNow> = async (_request, reply) => {
    const player = await createGuestPlayer(services)
    await createStationForPlayer(services, player.id)

    const sessionToken = await createSessionForPlayer(services, player.id)
    reply.header('Set-Cookie', serializeSessionCookie(sessionToken, services.env))

    const session = await loadAuthenticatedSession(services, player.id)
    return session ?? reply.code(404).send(playerNotFound)
  }

  const handleLogin: ContractRouteHandler<typeof routes.login> = async (
    _request,
    reply,
    { body },
  ) => {
    const email = normalizeEmail(body.email)
    const player = await findPlayerByEmail(services, email)
    if (!player?.password_hash) {
      return reply.code(401).send({ error: 'invalid_credentials' })
    }

    const isValidPassword = await verifyPassword(body.password, player.password_hash)
    if (!isValidPassword) {
      return reply.code(401).send({ error: 'invalid_credentials' })
    }

    const sessionToken = await createSessionForPlayer(services, player.id)
    reply.header('Set-Cookie', serializeSessionCookie(sessionToken, services.env))

    const session = await loadAuthenticatedSession(services, player.id)
    return session ?? reply.code(404).send(playerNotFound)
  }

  const handleGoogleSignIn: ContractRouteHandler<typeof routes.googleSignIn> = async (
    _request,
    reply,
    { body },
  ) => {
    let claims
    try {
      claims = await services.verifyGoogleIdToken(body.id_token)
    } catch (error) {
      return reply.code(401).send({ error: googleTokenErrorCode(error) })
    }

    const { playerId, isNewPlayer } = await resolvePlayerForGoogleSignIn(services, claims)
    if (isNewPlayer) {
      await createStationForPlayer(services, playerId)
    }

    const sessionToken = await createSessionForPlayer(services, playerId)
    reply.header('Set-Cookie', serializeSessionCookie(sessionToken, services.env))

    const session = await loadAuthenticatedSession(services, playerId)
    return session ?? reply.code(404).send(playerNotFound)
  }

  const handleGoogleLink: ContractRouteHandler<
    typeof routes.googleLink,
    ResolvedAuthSession
  > = async (_request, reply, { auth, body }) => {
    let claims
    try {
      claims = await services.verifyGoogleIdToken(body.id_token)
    } catch (error) {
      return reply.code(401).send({ error: googleTokenErrorCode(error) })
    }

    const linkResult = await linkGoogleIdentityToPlayer(services, auth.playerId, claims)
    if (linkResult === 'in_use') {
      return reply.code(409).send({ error: 'google_identity_in_use' })
    }

    const [currentPlayer] = await services.db
      .select({
        authType: players.authType,
        email: players.email,
      })
      .from(players)
      .where(eq(players.id, auth.playerId))
      .limit(1)

    if (!currentPlayer) {
      return reply.code(404).send({ error: 'player_not_found' })
    }

    if (currentPlayer.authType === 'guest') {
      const nextEmail = currentPlayer.email ?? claims.email
      try {
        await services.db
          .update(players)
          .set({
            authType: 'google',
            email: nextEmail,
            updatedAt: new Date(),
          })
          .where(eq(players.id, auth.playerId))
      } catch (error) {
        if (isUniqueViolation(error)) {
          return reply.code(409).send({ error: 'email_already_used' })
        }
        throw error
      }
    }

    const session = await loadAuthenticatedSession(services, auth.playerId)
    return session ?? reply.code(404).send(playerNotFound)
  }

  const handleSaveSettings: ContractRouteHandler<
    typeof routes.accountSettings,
    ResolvedAuthSession
  > = async (_request, reply, { auth, body }) => {
    const { display_name, email, password } = body
    if ((email && !password) || (!email && password)) {
      return reply
        .code(400)
        .send(invalidPayload([{ message: 'email and password must be provided together' }]))
    }

    const nextValues: {
      displayName?: string
      updatedAt: Date
      email?: string
      passwordHash?: string
      authType?: 'guest' | 'local' | 'google'
    } = {
      updatedAt: new Date(),
    }

    if (display_name) {
      nextValues.displayName = display_name
    }

    if (email && password) {
      nextValues.email = normalizeEmail(email)
      nextValues.passwordHash = await hashPassword(password)
      nextValues.authType = 'local'
    }

    try {
      await services.db.update(players).set(nextValues).where(eq(players.id, auth.playerId))
    } catch (error) {
      if (isUniqueViolation(error)) {
        return reply.code(409).send({ error: 'email_already_used' })
      }
      throw error
    }

    const session = await loadAuthenticatedSession(services, auth.playerId)
    return session ?? reply.code(404).send(playerNotFound)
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
