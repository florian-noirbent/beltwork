import { isAppOrigin, PLAYER_IDLE_HEADER, type AuthProfile } from '@beltwork/contracts'
import { and, eq, isNotNull, isNull, ne, or } from 'drizzle-orm'
import type { Tx } from '../db/client.js'
import { lockPlayerRowByEmail } from '../db/row-locks.js'
import { playerIdentities, players } from '../db/schema.js'
import { ApiError } from '../errors/api-error.js'
import { isActivityRecorded, recordPlayerActivity } from '../infra/analytics-activity.js'
import { platformOfRequest } from '../http/platform.js'
import { isConnectionRecorded, recordPlayerConnection } from '../infra/player-connections.js'
import { commanderPortrait, randomCommanderPortrait } from '../utils/commander-portrait.js'
import type { AppServices, ResolvedAuthSession } from '../types/api.js'
import { parseCookies, decodeAndVerifySignedSessionCookieValue } from '../utils/cookies.js'
import { verifySignInPassword } from '../utils/passwords.js'
import { isUniqueViolation, throwOnUniqueViolation } from '../utils/postgres-errors.js'
import { deletePasswordResetTokens } from './password-reset.service.js'
import { findActiveSessionByToken, revokeSessionsOfPlayer } from './session.service.js'
import { returnHiddenStation } from './station-placement.js'

/** An account of Google or Apple that its owner just signed in to. */
export type Identity = {
  provider: 'google' | 'apple'
  /** Its id there. */
  sub: string
  /** `null` unless the provider proves it. */
  email: string | null
}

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
  method?: string
  headers: {
    cookie?: string
    origin?: string
    authorization?: string
    'user-agent'?: string
    [PLAYER_IDLE_HEADER]?: string | string[]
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
 * the map (`returnHiddenStation`), so the request already sees it there. A read by a page that
 * nobody uses (`PLAYER_IDLE_HEADER`) is no connection, like a poll. A command always is one.
 */
export async function resolveAuth(
  services: AppServices,
  request: AuthRequest,
): Promise<ResolvedAuthSession | null> {
  const isRead = request.method === 'GET' || request.method === 'HEAD'
  if (isRead && request.headers[PLAYER_IDLE_HEADER] === '1') {
    return resolveAuthOfPoll(services, request)
  }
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
  await recordActivityOfRequest(services, request, {
    playerId: sessionRow.playerId,
    at: connection.at,
    lastActivityAt: sessionRow.analyticsLastActivityAt,
  })
  if (isConnectionRecorded(sessionRow.playerLastSeenAt, connection)) {
    return session
  }
  if (!(await returnHiddenStation(services, connection))) {
    await recordPlayerConnection(services.db, connection)
  }
  return session
}

/** A statistic never fails the request of a player. */
async function recordActivityOfRequest(
  services: AppServices,
  request: AuthRequest,
  activity: { playerId: string; at: Date; lastActivityAt: Date | null },
): Promise<void> {
  const { playerId, at, lastActivityAt } = activity
  if (isActivityRecorded(lastActivityAt, at)) {
    return
  }
  try {
    await recordPlayerActivity(services.db, {
      playerId,
      at,
      platform: platformOfRequest(request.headers),
    })
  } catch (error) {
    services.logger.warn({ err: error }, 'analytics_activity_not_recorded')
  }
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

  const identities = await services.db
    .select({ provider: playerIdentities.provider, email: playerIdentities.email })
    .from(playerIdentities)
    .where(eq(playerIdentities.playerId, playerId))
    .orderBy(playerIdentities.createdAt)
  const google = identities.find(({ provider }) => provider === 'google')
  const apple = identities.find(({ provider }) => provider === 'apple')

  return {
    ...player,
    email: player.email ?? '',
    google_linked: google !== undefined,
    google_linked_email: google?.email ?? '',
    apple_linked: apple !== undefined,
    apple_linked_email: apple?.email ?? '',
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

async function findLinkedPlayerId(
  services: Pick<AppServices, 'db'>,
  { provider, sub }: Identity,
): Promise<string | null> {
  const [identity] = await services.db
    .select({ playerId: playerIdentities.playerId })
    .from(playerIdentities)
    .where(and(eq(playerIdentities.provider, provider), eq(playerIdentities.providerUserId, sub)))
    .limit(1)
  return identity?.playerId ?? null
}

/** The player linked to the identity, else the one with its email, else a new one. */
export async function resolvePlayerForIdentity(
  services: AppServices,
  identity: Identity,
): Promise<{ playerId: string; isNewPlayer: boolean }> {
  try {
    return await findOrCreatePlayer(services, identity)
  } catch (error) {
    if (!isUniqueViolation(error)) {
      throw error
    }
    // Another first sign-in with the same account or the same email came first, so it is found now.
    return findOrCreatePlayer(services, identity)
  }
}

async function findOrCreatePlayer(
  services: AppServices,
  identity: Identity,
): Promise<{ playerId: string; isNewPlayer: boolean }> {
  const linkedPlayerId = await findLinkedPlayerId(services, identity)
  if (linkedPlayerId !== null) {
    await refreshIdentityEmail(services, identity)
    return { playerId: linkedPlayerId, isNewPlayer: false }
  }
  return services.db.transaction(async (tx) => {
    const emailPlayerId =
      identity.email === null ? null : await lockPlayerRowByEmail(tx, identity.email)
    if (emailPlayerId !== null) {
      if (!(await hasProvenEmail(tx, emailPlayerId, identity))) {
        await handOver(services, tx, emailPlayerId, identity)
      }
      await insertIdentity(tx, emailPlayerId, identity)
      return { playerId: emailPlayerId, isNewPlayer: false }
    }
    const [{ playerId }] = await tx
      .insert(players)
      .values({
        displayName: buildGuestDisplayName(),
        email: identity.email,
        authType: identity.provider,
        portrait: randomCommanderPortrait(),
      })
      .returning({ playerId: players.id })
    await insertIdentity(tx, playerId, identity)
    return { playerId, isNewPlayer: true }
  })
}

/** The owner of an account can change its email. */
async function refreshIdentityEmail(
  services: Pick<AppServices, 'db' | 'clock'>,
  { provider, sub, email }: Identity,
): Promise<void> {
  if (email === null) {
    return
  }
  await services.db
    .update(playerIdentities)
    .set({ email, updatedAt: services.clock.now() })
    .where(
      and(
        eq(playerIdentities.provider, provider),
        eq(playerIdentities.providerUserId, sub),
        or(isNull(playerIdentities.email), ne(playerIdentities.email, email)),
      ),
    )
}

/** Whether the other provider proved the same email for this player, so both are the same person. */
async function hasProvenEmail(
  tx: Tx,
  playerId: string,
  { provider, email }: Identity,
): Promise<boolean> {
  if (email === null) {
    return false
  }
  const [proof] = await tx
    .select({ id: playerIdentities.id })
    .from(playerIdentities)
    .where(
      and(
        eq(playerIdentities.playerId, playerId),
        ne(playerIdentities.provider, provider),
        eq(playerIdentities.email, email),
      ),
    )
    .limit(1)
  return proof !== undefined
}

/**
 * Emails are saved without a proof, while Google and Apple prove theirs. So the player's other ways
 * to sign in end: someone else may have saved the email to share the account with its owner.
 */
async function handOver(
  services: Pick<AppServices, 'clock'>,
  tx: Tx,
  playerId: string,
  { provider }: Identity,
): Promise<void> {
  const now = services.clock.now()
  await tx
    .update(players)
    .set({ passwordHash: null, authType: provider, updatedAt: now })
    .where(eq(players.id, playerId))
  await tx.delete(playerIdentities).where(eq(playerIdentities.playerId, playerId))
  await deletePasswordResetTokens(tx, playerId)
  await revokeSessionsOfPlayer(tx, playerId, now)
}

async function insertIdentity(
  db: AppServices['db'] | Tx,
  playerId: string,
  { provider, sub, email }: Identity,
): Promise<void> {
  await db.insert(playerIdentities).values({ playerId, provider, providerUserId: sub, email })
}

export async function linkIdentityToPlayer(
  services: AppServices,
  playerId: string,
  identity: Identity,
): Promise<'linked' | 'already_linked'> {
  const inUse = `${identity.provider}_identity_in_use` as const
  const linkedPlayerId = await findLinkedPlayerId(services, identity)
  if (linkedPlayerId === playerId) {
    return 'already_linked'
  }
  if (linkedPlayerId !== null) {
    throw new ApiError(inUse)
  }

  await throwOnUniqueViolation(inUse, insertIdentity(services.db, playerId, identity))

  return 'linked'
}

/** The ids of the player's Apple accounts. */
export async function readAppleIdentities(
  services: Pick<AppServices, 'db'>,
  playerId: string,
): Promise<string[]> {
  const identities = await services.db
    .select({ sub: playerIdentities.providerUserId })
    .from(playerIdentities)
    .where(and(eq(playerIdentities.playerId, playerId), eq(playerIdentities.provider, 'apple')))
  return identities.map(({ sub }) => sub)
}
