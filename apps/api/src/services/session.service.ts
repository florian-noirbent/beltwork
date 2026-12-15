import { gt, and, eq, isNull } from 'drizzle-orm'
import { randomBytes } from 'node:crypto'
import { sessions, players } from '../db/schema.js'
import type { AppServices } from '../types/api.js'

const SESSION_DURATION_MS = 30 * 24 * 60 * 60 * 1000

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

export async function findActiveSessionByToken(services: AppServices, sessionToken: string) {
  const [sessionRow] = await services.db
    .select({
      sessionId: sessions.id,
      playerId: sessions.playerId,
    })
    .from(sessions)
    .where(
      and(
        eq(sessions.sessionToken, sessionToken),
        isNull(sessions.revokedAt),
        gt(sessions.expiresAt, services.clock.now()),
      ),
    )
    .limit(1)

  return sessionRow ?? null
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
 * Revokes a session, and deletes its player when they are a guest without an email or a
 * password, who could never sign in again.
 *
 * The deletion cascades to the player's station and to every row of it, and sets `player_id` to
 * `null` on their wallet and transit accounts (ADR-0008). It runs in a transaction that first
 * takes the station lock (ADR-0003, sections 4 and 5), so it waits for a settle of that station
 * in progress and never deadlocks with one: without it, the `DELETE` would lock the player's row
 * and then wait for the station row, while a settle holding the station lock waits for the
 * player's row to insert a journal entry that references it.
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

  const [player] = await services.db
    .select({
      id: players.id,
      authType: players.authType,
      email: players.email,
      passwordHash: players.passwordHash,
    })
    .from(players)
    .where(eq(players.id, sessionRow.playerId))
    .limit(1)

  const isGuestWithoutCredentials =
    player?.authType === 'guest' && !player.email && !player.passwordHash
  if (isGuestWithoutCredentials) {
    await deletePlayerUnderStationLock(services, player.id)
  }
}

/**
 * Deletes a player in a transaction that holds their station's lock first, if they have a
 * station, so that the cascade to the station's rows follows the lock order of ADR-0003.
 */
async function deletePlayerUnderStationLock(services: AppServices, playerId: string) {
  await services.stationTransactions.run(async (tx) => {
    const stationId = await services.stationRepository.findStationIdOfPlayer(tx, playerId)
    if (stationId !== null) {
      await services.stationTransactions.lockStation(tx, stationId)
    }
    await tx.delete(players).where(eq(players.id, playerId))
  })
}
