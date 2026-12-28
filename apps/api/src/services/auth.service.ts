import type { AuthProfile } from '@beltwork/contracts'
import { and, eq } from 'drizzle-orm'
import { playerIdentities, players } from '../db/schema.js'
import { ApiError } from '../errors/api-error.js'
import { isConnectionRecorded, recordPlayerConnection } from '../infra/player-connections.js'
import { commanderPortrait, randomCommanderPortrait } from '../profile/portrait.js'
import type { AppServices, GoogleIdentityClaims, ResolvedAuthSession } from '../types/api.js'
import { parseCookies, decodeAndVerifySignedSessionCookieValue } from '../utils/cookies.js'
import { isUniqueViolation, throwOnUniqueViolation } from '../utils/postgres-errors.js'
import { findActiveSessionByToken } from './session.service.js'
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
type AuthRequest = {
  headers: {
    cookie?: string
  }
}

/**
 * Reads the session token of a request: the value of the session cookie, if its signature is
 * valid. The token is not looked up: it may be unknown, revoked or expired.
 */
export function sessionTokenOfRequest(services: AppServices, request: AuthRequest): string | null {
  const cookies = parseCookies(request.headers.cookie)
  return decodeAndVerifySignedSessionCookieValue(
    cookies[services.env.SESSION_COOKIE_NAME],
    services.env.SESSION_COOKIE_SECRET,
  )
}

/**
 * The authentication step of every route that reads a session: finds the active session of the
 * request's signed cookie, and records the request as a connection of its player, before the
 * request's own transaction, while no lock is held (ADR-0011, section 10). Most requests come within
 * `LAST_SEEN_THROTTLE_SECONDS` of the last recorded connection and run only the session query. The
 * others record the connection (`recordPlayerConnection`), which first returns a hidden station to
 * the map (`returnHiddenStation`), so the request already sees it there.
 */
export async function resolveAuth(
  services: AppServices,
  request: AuthRequest,
): Promise<ResolvedAuthSession | null> {
  const sessionToken = sessionTokenOfRequest(services, request)
  const sessionRow = sessionToken && (await findActiveSessionByToken(services, sessionToken))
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
          portrait: randomCommanderPortrait(),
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
