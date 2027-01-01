import { gt, and, eq, exists, inArray, isNull, lt, ne, not, sql, type SQL } from 'drizzle-orm'
import { randomBytes } from 'node:crypto'
import {
  analyticsPlayers,
  helpRequests,
  playerIdentities,
  sessions,
  players,
} from '../db/schema.js'
import type { Tx } from '../db/client.js'
import { lockStationNetWorthRowsOfPlayers, lockStationRowForDeletion } from '../db/row-locks.js'
import type { AppServices } from '../types/api.js'
import { captureDeletedPlayer } from './analytics.service.js'

const DAY_MS = 24 * 60 * 60 * 1000

const SESSION_DURATION_MS = 30 * DAY_MS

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

/**
 * Lets an active session last its full time again, at most once a day. `true` when it did: the
 * cookie of the browser must then be sent again, as it expires at the same time.
 */
export async function extendSession(
  services: Pick<AppServices, 'db' | 'clock'>,
  sessionId: string,
): Promise<boolean> {
  const expiresAt = new Date(services.clock.now().getTime() + SESSION_DURATION_MS)
  const extended = await services.db
    .update(sessions)
    .set({ expiresAt })
    .where(
      and(
        eq(sessions.id, sessionId),
        isActiveSession(services),
        lt(sessions.expiresAt, new Date(expiresAt.getTime() - DAY_MS)),
      ),
    )
    .returning({ id: sessions.id })
  return extended.length > 0
}

/** The condition of a session that is neither revoked nor expired at the clock's time. */
function isActiveSession(services: Pick<AppServices, 'clock'>): SQL | undefined {
  return and(isNull(sessions.revokedAt), gt(sessions.expiresAt, services.clock.now()))
}

/** Finds an active session by its token, with its player's last connection. */
export async function findActiveSessionByToken(services: AppServices, sessionToken: string) {
  const [sessionRow] = await services.db
    .select({
      sessionId: sessions.id,
      playerId: sessions.playerId,
      playerLastSeenAt: players.lastSeenAt,
      analyticsLastActivityAt: analyticsPlayers.lastActivityAt,
    })
    .from(sessions)
    .innerJoin(players, eq(players.id, sessions.playerId))
    .leftJoin(analyticsPlayers, eq(analyticsPlayers.playerId, sessions.playerId))
    .where(and(eq(sessions.sessionToken, sessionToken), isActiveSession(services)))
    .limit(1)

  return sessionRow ?? null
}

/** Those of the given sessions that are neither revoked, expired nor deleted. */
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

/** Its player is kept. */
export async function revokeSessionByToken(
  services: AppServices,
  sessionToken: string,
): Promise<void> {
  await services.db
    .update(sessions)
    .set({ revokedAt: services.clock.now() })
    .where(and(eq(sessions.sessionToken, sessionToken), isNull(sessions.revokedAt)))
}

export async function revokeSessionsOfPlayer(tx: Tx, playerId: string, at: Date): Promise<void> {
  await tx
    .update(sessions)
    .set({ revokedAt: at })
    .where(and(eq(sessions.playerId, playerId), isNull(sessions.revokedAt)))
}

/** Which sessions of the player `replaceSession` revokes. */
export type SessionReplacement = 'current' | 'all'

/**
 * Rotates the session after a change of credentials, so that a token seen before it is worth
 * nothing after it.
 *
 * - `current` revokes only the request's session, when Google is linked.
 * - `all` revokes every other session, when an email and a password are saved, so that whoever knew
 *   the old password loses it.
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

/**
 * No sign-in route leads to such a guest. A guest with a linked Google or Apple identity (after
 * `409 email_already_used`) is not one: that sign-in still leads to them.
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
 * Deletes the player when they are a guest without credentials, who could never sign in again. The
 * transaction takes the station lock first: without it, the `DELETE` could deadlock with a settle
 * that inserts a journal entry. The condition is checked again under the lock.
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
    await deletePlayerUnderStationLock(services, guest.id, {
      onlyIf: guestWithoutCredentialsCondition(),
    })
  }
}

export type PlayerDeletionServices = Pick<
  AppServices,
  'stationTransactions' | 'stationRepository' | 'catalog' | 'clock' | 'logger'
>

/**
 * Takes the station lock, then the station row for deletion, so that the cascade follows the lock
 * order of ADR-0003 and queues behind a net worth recount instead of deadlocking with it (ADR-0012,
 * section 6). The analytics keep what they need of the player first, without the link to them.
 */
export async function deletePlayerUnderStationLock(
  services: PlayerDeletionServices,
  playerId: string,
  options: {
    onlyIf?: SQL
    /** Under the station lock, in the same transaction. An error keeps the player. */
    beforeDelete?: (tx: Tx) => Promise<void>
  } = {},
): Promise<boolean> {
  return services.stationTransactions.run(async (tx) => {
    const stationId = await services.stationRepository.findStationIdOfPlayer(tx, playerId)
    if (stationId !== null) {
      await services.stationTransactions.lockStation(tx, stationId)
      await lockStationRowForDeletion(tx, stationId)
      // The bonus of a contract week locks it before the contributions, which the cascade changes.
      await lockStationNetWorthRowsOfPlayers(tx, [playerId])
    }
    await options.beforeDelete?.(tx)
    const isDeleted = and(eq(players.id, playerId), options.onlyIf)
    const [found] = await tx.select({ id: players.id }).from(players).where(isDeleted)
    if (found === undefined) {
      return false
    }
    await captureDeletedPlayer(services, tx, playerId)
    // The sent ones stay without the player, for the reputation and the trips of the others.
    await tx
      .delete(helpRequests)
      .where(and(eq(helpRequests.playerId, playerId), isNull(helpRequests.sentAt)))
    const deleted = await tx.delete(players).where(isDeleted).returning({ id: players.id })
    return deleted.length > 0
  })
}
