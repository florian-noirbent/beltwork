import { apiRoutes, isAppOrigin, type AuthenticatedSessionResponse } from '@beltwork/contracts'
import { eq } from 'drizzle-orm'
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import { players } from '../db/schema.js'
import { ApiError } from '../errors/api-error.js'
import { registerContractRoute, type ContractRouteHandler } from '../http/contract-route.js'
import { requireSession } from '../http/session.js'
import { sendSessionEnd, sendSessionToken } from '../http/session-token.js'
import { requestLanguage } from '../i18n/request-language.js'
import { deleteAccount } from '../services/account-deletion.service.js'
import {
  assertCurrentPassword,
  createGuestPlayer,
  findPlayerByEmail,
  linkIdentityToPlayer,
  loadAuthProfile,
  normalizeEmail,
  resolveAuth,
  resolvePlayerForIdentity,
  sessionTokenOfRequest,
  type Identity,
} from '../services/auth.service.js'
import {
  deletePasswordResetTokens,
  resetPassword,
  startPasswordReset,
} from '../services/password-reset.service.js'
import {
  createSessionForPlayer,
  extendSession,
  replaceSession,
  revokeSessionAndDeleteEphemeralGuestIfNeeded,
  revokeSessionByToken,
  type SessionReplacement,
} from '../services/session.service.js'
import { createStationForPlayer } from '../services/station.service.js'
import type { AppServices, ResolvedAuthSession } from '../types/api.js'
import { googleTokenErrorCode } from '../utils/google.js'
import { hashPassword, verifySignInPassword } from '../utils/passwords.js'
import { throwOnUniqueViolation } from '../utils/postgres-errors.js'

const routes = apiRoutes.auth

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

async function verifyGoogleToken(services: AppServices, idToken: string): Promise<Identity> {
  try {
    const { sub, email } = await services.verifyGoogleIdToken(idToken)
    return { provider: 'google', sub, email }
  } catch (error) {
    throw new ApiError(googleTokenErrorCode(error))
  }
}

async function verifyAppleToken(services: AppServices, idToken: string): Promise<Identity> {
  if (services.appleSignIn === null) {
    throw new ApiError('invalid_apple_token')
  }
  try {
    return { provider: 'apple', ...(await services.appleSignIn.verifyIdentityToken(idToken)) }
  } catch (error) {
    // Also when Apple's keys cannot be read.
    services.logger.warn({ err: error }, 'apple_token_refused')
    throw new ApiError('invalid_apple_token')
  }
}

export function registerAuthRoutes(app: FastifyInstance, services: AppServices): void {
  /**
   * Also revokes the session the client held before, so a token planted or seen earlier cannot ride
   * on the new sign-in. A guest left this way can never sign in again, and the guest cleanup
   * deletes them.
   */
  async function startSession(request: FastifyRequest, reply: FastifyReply, playerId: string) {
    const previousToken = sessionTokenOfRequest(services, request)
    if (previousToken) {
      await revokeSessionByToken(services, previousToken)
    }
    const sessionToken = await createSessionForPlayer(services, playerId)
    sendSessionToken(request, reply, services.env, sessionToken)
  }

  async function rotateSession(
    request: FastifyRequest,
    reply: FastifyReply,
    auth: ResolvedAuthSession,
    revoke: SessionReplacement,
  ) {
    const sessionToken = await replaceSession(services, auth, revoke)
    sendSessionToken(request, reply, services.env, sessionToken)
  }

  /** Its session is optional, so it does not use `requireSession`. */
  const handleSessionBootstrap: ContractRouteHandler<typeof routes.sessionBootstrap> = async (
    request,
    reply,
  ) => {
    const auth = await resolveAuth(services, request)
    const sessionToken = sessionTokenOfRequest(services, request)
    if (auth && sessionToken && (await extendSession(services, auth.sessionId))) {
      sendSessionToken(request, reply, services.env, sessionToken)
    }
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

  async function signInWithIdentity(
    request: FastifyRequest,
    reply: FastifyReply,
    identity: Identity,
  ): Promise<AuthenticatedSessionResponse> {
    const { playerId, isNewPlayer } = await resolvePlayerForIdentity(services, identity)
    if (isNewPlayer) {
      await createStationForPlayer(services, playerId)
    }

    await startSession(request, reply, playerId)

    return loadAuthenticatedSession(services, playerId)
  }

  const handleGoogleSignIn: ContractRouteHandler<typeof routes.googleSignIn> = async (
    request,
    reply,
    { body },
  ) => signInWithIdentity(request, reply, await verifyGoogleToken(services, body.id_token))

  const handleAppleSignIn: ContractRouteHandler<typeof routes.appleSignIn> = async (
    request,
    reply,
    { body },
  ) => signInWithIdentity(request, reply, await verifyAppleToken(services, body.id_token))

  async function linkIdentity(
    request: FastifyRequest,
    reply: FastifyReply,
    auth: ResolvedAuthSession,
    identity: Identity,
  ): Promise<AuthenticatedSessionResponse> {
    const link = await linkIdentityToPlayer(services, auth.playerId, identity)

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
            authType: identity.provider,
            email: currentPlayer.email ?? identity.email,
            updatedAt: services.clock.now(),
          })
          .where(eq(players.id, auth.playerId)),
      )
    }

    if (link === 'linked') {
      await rotateSession(request, reply, auth, 'current')
    }

    return loadAuthenticatedSession(services, auth.playerId)
  }

  const handleGoogleLink: ContractRouteHandler<
    typeof routes.googleLink,
    ResolvedAuthSession
  > = async (request, reply, { auth, body }) =>
    linkIdentity(request, reply, auth, await verifyGoogleToken(services, body.id_token))

  const handleAppleLink: ContractRouteHandler<
    typeof routes.appleLink,
    ResolvedAuthSession
  > = async (request, reply, { auth, body }) =>
    linkIdentity(request, reply, auth, await verifyAppleToken(services, body.id_token))

  const handleSaveSettings: ContractRouteHandler<
    typeof routes.accountSettings,
    ResolvedAuthSession
  > = async (request, reply, { auth, body }) => {
    const { display_name, email, password, current_password, portrait } = body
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
      authType?: 'local'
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
      await assertCurrentPassword(services, auth.playerId, current_password)
      nextValues.email = normalizeEmail(email)
      nextValues.passwordHash = await hashPassword(password)
      nextValues.authType = 'local'
    }

    await throwOnUniqueViolation(
      'email_already_used',
      services.db.transaction(async (tx) => {
        await tx.update(players).set(nextValues).where(eq(players.id, auth.playerId))
        if (nextValues.passwordHash !== undefined) {
          await deletePasswordResetTokens(tx, auth.playerId)
        }
      }),
    )

    if (nextValues.passwordHash !== undefined) {
      await rotateSession(request, reply, auth, 'all')
    }

    return loadAuthenticatedSession(services, auth.playerId)
  }

  const handleRequestPasswordReset: ContractRouteHandler<typeof routes.requestPasswordReset> = (
    request,
    _reply,
    { body },
  ) => {
    startPasswordReset(services, normalizeEmail(body.email), requestLanguage(request))
    return { ok: true }
  }

  const handleResetPassword: ContractRouteHandler<typeof routes.resetPassword> = async (
    request,
    reply,
    { body },
  ) => {
    const playerId = await resetPassword(services, body.token, body.password)
    await startSession(request, reply, playerId)
    return loadAuthenticatedSession(services, playerId)
  }

  const handleDeleteAccount: ContractRouteHandler<
    typeof routes.deleteAccount,
    ResolvedAuthSession
  > = async (request, reply, { auth, body }) => {
    const { password, apple_authorization_code: authorizationCode } = body
    await deleteAccount(services, auth.playerId, {
      password,
      apple:
        authorizationCode === undefined
          ? undefined
          : { authorizationCode, client: isAppOrigin(request.headers.origin) ? 'app' : 'web' },
    })
    sendSessionEnd(request, reply, services.env)
    return { ok: true }
  }

  const handleLogout: ContractRouteHandler<typeof routes.logout> = async (request, reply) => {
    const sessionToken = sessionTokenOfRequest(services, request)
    if (sessionToken) {
      await revokeSessionAndDeleteEphemeralGuestIfNeeded(services, sessionToken)
    }

    sendSessionEnd(request, reply, services.env)
    return { ok: true }
  }

  const session = requireSession(services)
  registerContractRoute(app, routes.sessionBootstrap, handleSessionBootstrap)
  registerContractRoute(app, routes.startNow, handleStartNow)
  registerContractRoute(app, routes.login, handleLogin)
  registerContractRoute(app, routes.loginAlias, handleLogin)
  registerContractRoute(app, routes.googleSignIn, handleGoogleSignIn)
  registerContractRoute(app, routes.googleLink, handleGoogleLink, session)
  registerContractRoute(app, routes.appleSignIn, handleAppleSignIn)
  registerContractRoute(app, routes.appleLink, handleAppleLink, session)
  registerContractRoute(app, routes.accountSettings, handleSaveSettings, session)
  registerContractRoute(app, routes.requestPasswordReset, handleRequestPasswordReset)
  registerContractRoute(app, routes.resetPassword, handleResetPassword)
  registerContractRoute(app, routes.deleteAccount, handleDeleteAccount, session)
  registerContractRoute(app, routes.logout, handleLogout)
}
