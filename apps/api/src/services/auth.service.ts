import { isAppOrigin, type AuthProfile } from '@beltwork/contracts'
import { and, eq, isNotNull } from 'drizzle-orm'
import type { Tx } from '../db/client.js'
import { lockPlayerRowByEmail } from '../db/row-locks.js'
import { playerIdentities, players } from '../db/schema.js'
import { ApiError } from '../errors/api-error.js'
import { isConnectionRecorded, recordPlayerConnection } from '../infra/player-connections.js'
import { commanderPortrait, randomCommanderPortrait } from '../utils/commander-portrait.js'
import type { AppServices, GoogleIdentityClaims, ResolvedAuthSession } from '../types/api.js'
import { parseCookies, decodeAndVerifySignedSessionCookieValue } from '../utils/cookies.js'
import { verifySignInPassword } from '../utils/passwords.js'
import { isUniqueViolation, throwOnUniqueViolation } from '../utils/postgres-errors.js'
import { deletePasswordResetTokens } from './password-reset.service.js'
import { findActiveSessionByToken, revokeSessionsOfPlayer } from './session.service.js'
import { returnHiddenStation } from './station-placement.js'

const GOOGLE_PROVIDER = 'google'

export function normalizeEmail(value: string): string {
  return value.trim().toLowerCase()
}

const GUEST_NAME_ADJECTIVES = [
  'Calm',
  'Quiet',
  'Steady',
  'Bright',
  'Stellar',
  'Bold',
  'Keen',
  'Drifting',
  'Patient',
  'Clever',
] as const

const GUEST_NAME_NOUNS = [
  'Prospector',
  'Navigator',
  'Tinkerer',
  'Surveyor',
  'Dockhand',
  'Miner',
  'Operator',
  'Wayfarer',
  'Mechanist',
  'Warden',
] as const

/** `values` is not empty, and `random` gives numbers in [0, 1). */
function pickOne<T>(values: readonly T[], random: () => number): T {
  const index = Math.min(values.length - 1, Math.max(0, Math.floor(random() * values.length)))
  return values[index]
}

/**
 * The name of a new guest, such as "Keen Surveyor 4821": an adjective, a noun and a four-digit
 * number. The player can change it on the account page.
 */
export function buildGuestDisplayName(random: () => number = Math.random): string {
  const adjective = pickOne(GUEST_NAME_ADJECTIVES, random)
  const noun = pickOne(GUEST_NAME_NOUNS, random)
  const suffix = 1000 + Math.min(8999, Math.floor(random() * 9000))
  return `${adjective} ${noun} ${suffix}`
}

/**
 * Request fields needed to resolve the session. Kept structural so services do not depend on
 * Fastify types.
 */
type AuthRequest = {
  headers: {
    cookie?: string
    origin?: string
    authorization?: string
  }
}

/**
 * Reads the session token of a request, if its signature is valid. The token is not looked up: it may
 * be unknown, revoked or expired.
 *
 * A phone app sends it as a bearer token (`APP_ORIGINS` of the contracts), everyone else in the
 * session cookie. Each is read from its own kind of client only, so a page that passes for an app
 * cannot use the cookie of a browser.
 */
export function sessionTokenOfRequest(services: AppServices, request: AuthRequest): string | null {
  const { cookie, origin, authorization } = request.headers
  return decodeAndVerifySignedSessionCookieValue(
    isAppOrigin(origin)
      ? bearerToken(authorization)
      : parseCookies(cookie)[services.env.SESSION_COOKIE_NAME],
    services.env.SESSION_COOKIE_SECRET,
  )
}

function bearerToken(authorization: string | undefined): string | undefined {
  return authorization?.match(/^Bearer (\S+)$/i)?.[1]
}

/** Finds the active session of the request and writes nothing. */
async function findSessionOfRequest(services: AppServices, request: AuthRequest) {
  const sessionToken = sessionTokenOfRequest(services, request)
  return sessionToken === null ? undefined : findActiveSessionByToken(services, sessionToken)
}

/**
 * The authentication step of a route that an open page calls on a timer. It does not record a
 * connection: a tab left open would otherwise count as an active player every day (ADR-0014,
 * Consequences).
 */
export async function resolveAuthOfPoll(
  services: AppServices,
  request: AuthRequest,
): Promise<ResolvedAuthSession | null> {
  const sessionRow = await findSessionOfRequest(services, request)
  return sessionRow ? { sessionId: sessionRow.sessionId, playerId: sessionRow.playerId } : null
}

/**
 * The authentication step of every other route that reads a session: finds the active session of the
 * request, and records the request as a connection of its player, before the
 * request's own transaction, while no lock is held (ADR-0011, section 10). Most requests come within
 * `LAST_SEEN_THROTTLE_SECONDS` of the last recorded connection and run only the session query. The
 * others record the connection (`recordPlayerConnection`), which first returns a hidden station to
 * the map (`returnHiddenStation`), so the request already sees it there.
 */
export async function resolveAuth(
  services: AppServices,
  request: AuthRequest,
): Promise<ResolvedAuthSession | null> {
  const sessionRow = await findSessionOfRequest(services, request)
  if (!sessionRow) {
    return null
  }

  const connection = {
    playerId: sessionRow.playerId,
    at: services.clock.now(),
    throttleSeconds: services.env.LAST_SEEN_THROTTLE_SECONDS,
    minAbsenceSeconds: services.env.AWAY_SUMMARY_MIN_ABSENCE_SECONDS,
  }
  const session = { sessionId: sessionRow.sessionId, playerId: sessionRow.playerId }
  if (isConnectionRecorded(sessionRow.playerLastSeenAt, connection)) {
    return session
  }
  if (!(await returnHiddenStation(services, connection))) {
    await recordPlayerConnection(services.db, connection)
  }
  return session
}

export async function loadAuthProfile(
  services: AppServices,
  playerId: string,
): Promise<AuthProfile | null> {
  const [player] = await services.db
    .select({
      id: players.id,
      display_name: players.displayName,
      auth_type: players.authType,
      email: players.email,
      has_password: isNotNull(players.passwordHash).mapWith(Boolean),
      portrait: players.portrait,
    })
    .from(players)
    .where(eq(players.id, playerId))
    .limit(1)

  if (!player) {
    return null
  }

  const [googleIdentity] = await services.db
    .select({
      providerUserId: playerIdentities.providerUserId,
      email: playerIdentities.email,
    })
    .from(playerIdentities)
    .where(
      and(eq(playerIdentities.playerId, playerId), eq(playerIdentities.provider, GOOGLE_PROVIDER)),
    )
    .limit(1)

  return {
    ...player,
    email: player.email ?? '',
    google_linked: Boolean(googleIdentity?.providerUserId),
    google_linked_email: googleIdentity?.email ?? '',
    portrait: commanderPortrait(player.id, player.portrait),
  }
}

export async function createGuestPlayer(services: AppServices) {
  const [player] = await services.db
    .insert(players)
    .values({
      displayName: buildGuestDisplayName(),
      authType: 'guest',
      portrait: randomCommanderPortrait(),
    })
    .returning({
      id: players.id,
      display_name: players.displayName,
      auth_type: players.authType,
      email: players.email,
    })

  return player
}

export async function findPlayerByEmail(services: AppServices, email: string) {
  const [player] = await services.db
    .select({
      id: players.id,
      display_name: players.displayName,
      auth_type: players.authType,
      email: players.email,
      password_hash: players.passwordHash,
    })
    .from(players)
    .where(eq(players.email, email))
    .limit(1)

  return player ?? null
}

/** The current one, asked again before a change that a stolen session must not make. */
export async function assertCurrentPassword(
  services: Pick<AppServices, 'db'>,
  playerId: string,
  password: string | undefined,
): Promise<void> {
  const [player] = await services.db
    .select({ passwordHash: players.passwordHash })
    .from(players)
    .where(eq(players.id, playerId))
  if (player === undefined || player.passwordHash === null) {
    return
  }
  if (password === undefined || !(await verifySignInPassword(password, player.passwordHash))) {
    throw new ApiError('invalid_credentials')
  }
}

async function findGooglePlayerId(
  services: Pick<AppServices, 'db'>,
  { sub }: GoogleIdentityClaims,
): Promise<string | null> {
  const [identity] = await services.db
    .select({ playerId: playerIdentities.playerId })
    .from(playerIdentities)
    .where(
      and(eq(playerIdentities.provider, GOOGLE_PROVIDER), eq(playerIdentities.providerUserId, sub)),
    )
    .limit(1)
  return identity?.playerId ?? null
}

/** The player of the Google account, else the one with its email, else a new one. */
export async function resolvePlayerForGoogleSignIn(
  services: AppServices,
  claims: GoogleIdentityClaims,
): Promise<{ playerId: string; isNewPlayer: boolean }> {
  const linkedPlayerId = await findGooglePlayerId(services, claims)
  if (linkedPlayerId !== null) {
    return { playerId: linkedPlayerId, isNewPlayer: false }
  }
  try {
    return await services.db.transaction(async (tx) => {
      const emailPlayerId = await lockPlayerRowByEmail(tx, claims.email)
      if (emailPlayerId !== null) {
        await handOverToGoogle(services, tx, emailPlayerId)
        await insertGoogleIdentity(tx, emailPlayerId, claims)
        return { playerId: emailPlayerId, isNewPlayer: false }
      }
      const [{ playerId }] = await tx
        .insert(players)
        .values({
          displayName: buildGuestDisplayName(),
          email: claims.email,
          authType: 'google',
          portrait: randomCommanderPortrait(),
        })
        .returning({ playerId: players.id })
      await insertGoogleIdentity(tx, playerId, claims)
      return { playerId, isNewPlayer: true }
    })
  } catch (error) {
    // Another sign-in with the same Google account came first.
    const playerId = isUniqueViolation(error) ? await findGooglePlayerId(services, claims) : null
    if (playerId === null) {
      throw error
    }
    return { playerId, isNewPlayer: false }
  }
}

/**
 * Emails are saved without a proof, while Google proves its own. So the player's other ways to sign
 * in end: someone else may have saved the email to share the account with its owner.
 */
async function handOverToGoogle(
  services: Pick<AppServices, 'clock'>,
  tx: Tx,
  playerId: string,
): Promise<void> {
  const now = services.clock.now()
  await tx
    .update(players)
    .set({ passwordHash: null, authType: 'google', updatedAt: now })
    .where(eq(players.id, playerId))
  await tx.delete(playerIdentities).where(eq(playerIdentities.playerId, playerId))
  await deletePasswordResetTokens(tx, playerId)
  await revokeSessionsOfPlayer(tx, playerId, now)
}

async function insertGoogleIdentity(
  db: AppServices['db'] | Tx,
  playerId: string,
  claims: GoogleIdentityClaims,
): Promise<void> {
  await db.insert(playerIdentities).values({
    playerId,
    provider: GOOGLE_PROVIDER,
    providerUserId: claims.sub,
    email: claims.email,
  })
}

/**
 * Links a Google identity to a player.
 */
export async function linkGoogleIdentityToPlayer(
  services: AppServices,
  playerId: string,
  claims: GoogleIdentityClaims,
): Promise<'linked' | 'already_linked'> {
  const linkedPlayerId = await findGooglePlayerId(services, claims)
  if (linkedPlayerId === playerId) {
    return 'already_linked'
  }
  if (linkedPlayerId !== null) {
    throw new ApiError('google_identity_in_use')
  }

  await throwOnUniqueViolation(
    'google_identity_in_use',
    insertGoogleIdentity(services.db, playerId, claims),
  )

  return 'linked'
}
