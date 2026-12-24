import { gt, and, eq, exists, inArray, isNull, ne, not, sql, type SQL } from 'drizzle-orm'
import { randomBytes } from 'node:crypto'
import { playerIdentities, sessions, players } from '../db/schema.js'
import { lockStationRowForDeletion } from '../db/row-locks.js'
import type { AppServices } from '../types/api.js'

const SESSION_DURATION_MS = 30 * 24 * 60 * 60 * 1000

/**
 * Creates a session of a player that lasts `SESSION_DURATION_MS` from the clock's time.
 *
 * @param services App services.
 * @param playerId Player the session signs in.
 * @returns The new session's token, to sign into the cookie.
 */
export async function createSessionForPlayer(
  services: AppServices,
  playerId: string,
): Promise<string> {
  const sessionToken = randomBytes(32).toString('base64url')
  const expiresAt = new Date(services.clock.now().getTime() + SESSION_DURATION_MS)

  await services.db.insert(sessions).values({
    playerId,
    sessionToken,
    expiresAt,
  })

  return sessionToken
}

/** The condition of a session that is neither revoked nor expired at the clock's time. */
function isActiveSession(services: Pick<AppServices, 'clock'>): SQL | undefined {
  return and(isNull(sessions.revokedAt), gt(sessions.expiresAt, services.clock.now()))
}

export async function findActiveSessionByToken(services: AppServices, sessionToken: string) {
  const [sessionRow] = await services.db
    .select({
      sessionId: sessions.id,
      playerId: sessions.playerId,
    })
    .from(sessions)
    .where(and(eq(sessions.sessionToken, sessionToken), isActiveSession(services)))
    .limit(1)

  return sessionRow ?? null
}

/**
 * Finds which of the given sessions are still active, in one query that writes nothing: the
 * heartbeat of the live update streams is not a connection of the player (ADR-0014).
 *
 * @param services The database and the clock.
 * @param sessionIds Sessions to check.
 * @returns The ids of those neither revoked, expired nor deleted.
 */
export async function findActiveSessionIds(
  services: Pick<AppServices, 'db' | 'clock'>,
  sessionIds: string[],
): Promise<ReadonlySet<string>> {
  const rows = await services.db
    .select({ id: sessions.id })
    .from(sessions)
    .where(and(inArray(sessions.id, sessionIds), isActiveSession(services)))
  return new Set(rows.map((row) => row.id))
}

/**
 * Revokes the session of a token, if it exists and is not revoked yet. Its player is kept.
 *
 * @param services App services.
 * @param sessionToken Token of the session.
 */
export async function revokeSessionByToken(
  services: AppServices,
  sessionToken: string,
): Promise<void> {
  await services.db
    .update(sessions)
    .set({ revokedAt: services.clock.now() })
    .where(and(eq(sessions.sessionToken, sessionToken), isNull(sessions.revokedAt)))
}

/** Which sessions of the player `replaceSession` revokes. */
export type SessionReplacement = 'current' | 'all'

/**
 * Gives a player a new session in place of the current one, so that a session token seen before a
 * change of the account's credentials is worth nothing after it (session rotation). The new
 * session is created first, then the old ones are revoked:
 *
 * - `current`: only the request's session, when Google is linked;
 * - `all`: every other session of the player, on every device, when an email and a password are
 *   saved, so that whoever knew the old password or held another session loses it.
 *
 * @param services App services.
 * @param session The request's session.
 * @param revoke Which sessions to revoke.
 * @returns The new session's token, to sign into the cookie.
 */
export async function replaceSession(
  services: AppServices,
  session: { sessionId: string; playerId: string },
  revoke: SessionReplacement,
): Promise<string> {
  const sessionToken = await createSessionForPlayer(services, session.playerId)
  const revoked =
    revoke === 'current'
      ? eq(sessions.id, session.sessionId)
      : and(eq(sessions.playerId, session.playerId), ne(sessions.sessionToken, sessionToken))
  await services.db
    .update(sessions)
    .set({ revokedAt: services.clock.now() })
    .where(and(revoked, isNull(sessions.revokedAt)))
  return sessionToken
}

export async function touchSessionLastSeen(
  services: AppServices,
  sessionId: string,
): Promise<void> {
  await services.db
    .update(sessions)
    .set({
      lastSeenAt: services.clock.now(),
    })
    .where(eq(sessions.id, sessionId))
}

/**
 * The condition that makes a player a guest without credentials: no sign-in route leads to them,
 * so only a live session reaches what they own. They are a guest (`auth_type = 'guest'`) with no
 * email, no password and no linked identity. A guest keeps `auth_type` `guest` with a linked
 * Google identity when the link stopped at `409 email_already_used` (`docs/security.md`); Google
 * sign-in still leads to that player, so they are not one of these.
 *
 * @returns A condition on `players`.
 */
export function guestWithoutCredentialsCondition(): SQL {
  const condition = and(
    eq(players.authType, 'guest'),
    isNull(players.email),
    isNull(players.passwordHash),
    not(
      exists(
        sql`(select 1 from ${playerIdentities} where ${playerIdentities.playerId} = ${players.id})`,
      ),
    ),
  )
  // `and` of defined conditions is always defined; the check satisfies its type.
  if (condition === undefined) {
    throw new Error('guestWithoutCredentialsCondition: empty condition')
  }
  return condition
}

/**
 * Revokes a session, and deletes its player when they are a guest without credentials
 * (`guestWithoutCredentialsCondition`), who could never sign in again.
 *
 * The deletion cascades to the player's station and to every row of it, and sets `player_id` to
 * `null` on their wallet and transit accounts (ADR-0008). It runs in a transaction that first
 * takes the station lock (ADR-0003, sections 4 and 5), so it waits for a settle of that station
 * in progress and never deadlocks with one: without it, the `DELETE` would lock the player's row
 * and then wait for the station row, while a settle holding the station lock waits for the
 * player's row to insert a journal entry that references it. The condition is checked again under
 * the lock, so a guest who saved credentials in between is kept.
 *
 * @param services Application services.
 * @param sessionToken Token of the session to revoke.
 */
export async function revokeSessionAndDeleteEphemeralGuestIfNeeded(
  services: AppServices,
  sessionToken: string,
): Promise<void> {
  const [sessionRow] = await services.db
    .select({
      id: sessions.id,
      playerId: sessions.playerId,
    })
    .from(sessions)
    .where(eq(sessions.sessionToken, sessionToken))
    .limit(1)

  if (!sessionRow) {
    return
  }

  await services.db
    .update(sessions)
    .set({
      revokedAt: services.clock.now(),
    })
    .where(eq(sessions.id, sessionRow.id))

  const isGuestWithoutCredentials = and(
    eq(players.id, sessionRow.playerId),
    guestWithoutCredentialsCondition(),
  )
  const [guest] = await services.db
    .select({ id: players.id })
    .from(players)
    .where(isGuestWithoutCredentials)
    .limit(1)
  if (guest) {
    await deletePlayerUnderStationLock(services, guest.id, guestWithoutCredentialsCondition())
  }
}

/**
 * Deletes a player in a transaction that holds their station's lock first, if they have a
 * station, so that the cascade to the station's rows follows the lock order of ADR-0003. It then
 * takes the station row for deletion (`lockStationRowForDeletion`) before it deletes anything, so
 * that it queues behind a net worth recount of the world bootstrap that holds the station, instead
 * of deadlocking with it in the cascade (ADR-0012, section 6).
 *
 * @param services The station ports.
 * @param playerId Player to delete.
 * @param onlyIf A condition on `players` the row must still meet under the lock, if any.
 * @returns Whether the player was deleted.
 */
export async function deletePlayerUnderStationLock(
  services: Pick<AppServices, 'stationTransactions' | 'stationRepository'>,
  playerId: string,
  onlyIf?: SQL,
): Promise<boolean> {
  return services.stationTransactions.run(async (tx) => {
    const stationId = await services.stationRepository.findStationIdOfPlayer(tx, playerId)
    if (stationId !== null) {
      await services.stationTransactions.lockStation(tx, stationId)
      await lockStationRowForDeletion(tx, stationId)
    }
    const deleted = await tx
      .delete(players)
      .where(and(eq(players.id, playerId), onlyIf))
      .returning({ id: players.id })
    return deleted.length > 0
  })
}
