import type { AuthProfile } from '@beltwork/contracts'
import { and, eq } from 'drizzle-orm'
import { playerIdentities, players } from '../db/schema.js'
import { ApiError } from '../errors/api-error.js'
import { recordPlayerConnection } from '../infra/player-connections.js'
import { commanderPortrait } from '../profile/portrait.js'
import type { AppServices, GoogleIdentityClaims, ResolvedAuthSession } from '../types/api.js'
import { parseCookies, decodeAndVerifySignedSessionCookieValue } from '../utils/cookies.js'
import { isUniqueViolation, throwOnUniqueViolation } from '../utils/postgres-errors.js'
import { findActiveSessionByToken, touchSessionLastSeen } from './session.service.js'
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

/**
 * Picks one value of a list.
 *
 * @param values The list, not empty.
 * @param random Source of numbers in [0, 1).
 * @returns The value.
 */
function pickOne<T>(values: readonly T[], random: () => number): T {
  const index = Math.min(values.length - 1, Math.max(0, Math.floor(random() * values.length)))
  return values[index]
}

/**
 * The name of a new guest, such as "Keen Surveyor 4821": an adjective, a noun and a four-digit
 * number. The player can change it on the account page.
 *
 * @param random Source of numbers in [0, 1); `Math.random` by default.
 * @returns The name.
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
export type AuthRequest = {
  headers: {
    cookie?: string
  }
}

/**
 * Reads the session token of a request: the value of the session cookie, if its signature is
 * valid. The token is not looked up: it may be unknown, revoked or expired.
 *
 * @param services App services, for the cookie's name and secret.
 * @param request The request's headers.
 * @returns The token, or `null`.
 */
export function sessionTokenOfRequest(services: AppServices, request: AuthRequest): string | null {
  const cookies = parseCookies(request.headers.cookie)
  return decodeAndVerifySignedSessionCookieValue(
    cookies[services.env.SESSION_COOKIE_NAME],
    services.env.SESSION_COOKIE_SECRET,
  )
}

/**
 * Finds the active session of a request's signed cookie, and writes nothing: the check of a
 * session outside a request of the browser. The heartbeat of a live update stream uses it
 * (ADR-0014), since a heartbeat is the server's own timer and not a connection of the player
 * (ADR-0011, section 4). A route authenticates with `resolveAuth`.
 *
 * @param services App services.
 * @param request The request's headers.
 * @returns The session and its player, or `null` when the cookie is missing or forged, or its
 *   session is unknown, revoked or expired.
 */
export async function findRequestSession(
  services: AppServices,
  request: AuthRequest,
): Promise<ResolvedAuthSession | null> {
  const sessionToken = sessionTokenOfRequest(services, request)
  if (!sessionToken) {
    return null
  }
  return findActiveSessionByToken(services, sessionToken)
}

/**
 * The authentication step of every route that reads a session: finds the active session of the
 * request's signed cookie (`findRequestSession`), and records the request as a connection of its
 * player. Every
 * authenticated route runs it before its own work (`requireSession`), so the writes below happen
 * in statements of their own, before the request's transaction, while no lock is held (ADR-0011,
 * section 10):
 *
 * - the session's `last_seen_at` becomes the clock's time;
 * - the player's connection is recorded (`recordPlayerConnection`): `players.last_seen_at`, at most
 *   once per `LAST_SEEN_THROTTLE_SECONDS` unless the UTC day changed, and the connection-day row of
 *   the day when the day is new. Guests are recorded too. A request that comes more than
 *   `AWAY_SUMMARY_MIN_ABSENCE_SECONDS` after the stored `last_seen_at` is a return after an
 *   absence, and sets `players.away_since` for the "While you were away" summary. When the absence
 *   was long enough to hide the player's station, the station returns to the map in the same
 *   transaction (`returnHiddenStation`), so the request already sees it there.
 *
 * A request without a valid session writes nothing.
 *
 * @param services App services.
 * @param request The request's headers.
 * @returns The session and its player, or `null`.
 */
export async function resolveAuth(
  services: AppServices,
  request: AuthRequest,
): Promise<ResolvedAuthSession | null> {
  const sessionRow = await findRequestSession(services, request)
  if (!sessionRow) {
    return null
  }

  await touchSessionLastSeen(services, sessionRow.sessionId)
  const connection = {
    playerId: sessionRow.playerId,
    at: services.clock.now(),
    throttleSeconds: services.env.LAST_SEEN_THROTTLE_SECONDS,
    minAbsenceSeconds: services.env.AWAY_SUMMARY_MIN_ABSENCE_SECONDS,
  }
  if (!(await returnHiddenStation(services, connection))) {
    await recordPlayerConnection(services.db, connection)
  }
  return sessionRow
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

export async function resolvePlayerForGoogleSignIn(
  services: AppServices,
  claims: GoogleIdentityClaims,
): Promise<{ playerId: string; isNewPlayer: boolean }> {
  const [existingIdentity] = await services.db
    .select({
      playerId: playerIdentities.playerId,
    })
    .from(playerIdentities)
    .where(
      and(
        eq(playerIdentities.provider, GOOGLE_PROVIDER),
        eq(playerIdentities.providerUserId, claims.sub),
      ),
    )
    .limit(1)

  let playerId = existingIdentity?.playerId
  let isNewPlayer = false

  if (!playerId) {
    const [emailPlayer] = await services.db
      .select({
        id: players.id,
      })
      .from(players)
      .where(eq(players.email, claims.email))
      .limit(1)

    if (emailPlayer) {
      playerId = emailPlayer.id
    } else {
      const [createdPlayer] = await services.db
        .insert(players)
        .values({
          displayName: claims.name,
          email: claims.email,
          authType: 'google',
        })
        .returning({
          id: players.id,
        })

      playerId = createdPlayer.id
      isNewPlayer = true
    }

    try {
      await services.db.insert(playerIdentities).values({
        playerId,
        provider: GOOGLE_PROVIDER,
        providerUserId: claims.sub,
        email: claims.email,
      })
    } catch (error) {
      if (isUniqueViolation(error)) {
        const [linkedIdentity] = await services.db
          .select({
            playerId: playerIdentities.playerId,
          })
          .from(playerIdentities)
          .where(
            and(
              eq(playerIdentities.provider, GOOGLE_PROVIDER),
              eq(playerIdentities.providerUserId, claims.sub),
            ),
          )
          .limit(1)

        if (!linkedIdentity) {
          throw error
        }

        playerId = linkedIdentity.playerId
        isNewPlayer = false
      } else {
        throw error
      }
    }
  }

  return { playerId, isNewPlayer }
}

/**
 * Links a Google identity to a player.
 *
 * @param services App services.
 * @param playerId Player to link.
 * @param claims Verified claims of the Google ID token.
 * @returns `linked`, or `already_linked` when the identity was already the player's.
 * @throws ApiError `google_identity_in_use` when another player has the identity.
 */
export async function linkGoogleIdentityToPlayer(
  services: AppServices,
  playerId: string,
  claims: GoogleIdentityClaims,
): Promise<'linked' | 'already_linked'> {
  const [existingIdentity] = await services.db
    .select({
      playerId: playerIdentities.playerId,
    })
    .from(playerIdentities)
    .where(
      and(
        eq(playerIdentities.provider, GOOGLE_PROVIDER),
        eq(playerIdentities.providerUserId, claims.sub),
      ),
    )
    .limit(1)

  if (existingIdentity && existingIdentity.playerId !== playerId) {
    throw new ApiError('google_identity_in_use')
  }

  if (existingIdentity) {
    return 'already_linked'
  }

  await throwOnUniqueViolation(
    'google_identity_in_use',
    services.db.insert(playerIdentities).values({
      playerId,
      provider: GOOGLE_PROVIDER,
      providerUserId: claims.sub,
      email: claims.email,
    }),
  )

  return 'linked'
}
