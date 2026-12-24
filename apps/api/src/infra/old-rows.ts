import { and, asc, eq, exists, inArray, isNotNull, isNull, lt, not, or, sql } from 'drizzle-orm'
import type { JournalEntryMatch } from '../application/ports/objective-journal.js'
import type { Tx } from '../db/client.js'
import { deleteUnlockedRows } from '../db/row-locks.js'
import {
  asteroid,
  miningOperations,
  playerJournalEntries,
  scannedAsteroids,
  sessions,
} from '../db/schema.js'
import { journalMatchCondition } from './objective-journal.js'

/**
 * Deletes sessions that expired or were revoked before an instant.
 *
 * @param tx Transaction of the caller.
 * @param endedBefore Sessions that ended before it are deleted.
 * @param limit Most sessions to delete.
 * @returns How many were deleted.
 */
export function deleteEndedSessions(tx: Tx, endedBefore: Date, limit: number): Promise<number> {
  return deleteUnlockedRows(tx, sessions, {
    where: or(lt(sessions.expiresAt, endedBefore), lt(sessions.revokedAt, endedBefore)),
    limit,
  })
}

/**
 * Deletes the oldest journal entries dated before an instant. Of each player, it keeps the first
 * entry of every match of `keepFirstOf`: an objective is done from that entry, at its date
 * (`DrizzleObjectiveJournal`), so it must never go.
 *
 * @param tx Transaction of the caller.
 * @param options The instant, the matches whose first entry is kept, and the most entries to delete.
 * @returns How many were deleted.
 */
export async function deleteOldJournalEntries(
  tx: Tx,
  options: {
    readonly before: Date
    readonly keepFirstOf: readonly JournalEntryMatch[]
    readonly limit: number
  },
): Promise<number> {
  // One subquery per match makes the estimate high enough for JIT, which takes longer than the delete.
  await tx.execute(sql`set local jit = off`)

  const entry = playerJournalEntries
  const row = { eventType: entry.eventType, metadata: entry.metadataJson }
  const earlier = {
    eventType: sql.raw('earlier.event_type'),
    metadata: sql.raw('earlier.metadata_json'),
  }
  const isFirstOf = (match: JournalEntryMatch) =>
    and(
      journalMatchCondition(row, match),
      not(
        exists(sql`(
          select 1 from ${entry} as earlier
          where earlier.player_id = ${entry.playerId}
            and earlier.occurred_at < ${entry.occurredAt}
            and ${journalMatchCondition(earlier, match)}
        )`),
      ),
    )
  return deleteUnlockedRows(tx, entry, {
    where: and(
      lt(entry.occurredAt, options.before),
      ...options.keepFirstOf.map((match) => sql`(${isFirstOf(match)}) is not true`),
    ),
    orderBy: asc(entry.occurredAt),
    limit: options.limit,
  })
}

/**
 * Deletes the asteroids depleted before an instant that no active operation targets, with their
 * finished operations and their scans. Such an asteroid is off the map for good (`isOnMap`), and
 * only the active operations are ever read. The children go first, in statements that skip locked
 * rows: the cascade of the foreign key would wait for the deletion of a player. An asteroid that
 * keeps a child stays for the next run.
 *
 * @param tx Transaction of the caller.
 * @param depletedBefore Asteroids whose units last changed before it are deleted.
 * @param limit Most asteroids to delete.
 * @returns How many asteroids and operations were deleted.
 */
export async function deleteDepletedAsteroids(
  tx: Tx,
  depletedBefore: Date,
  limit: number,
): Promise<{ asteroids: number; miningOperations: number }> {
  const operationsOfAsteroid = tx
    .select({ id: miningOperations.id })
    .from(miningOperations)
    .where(eq(miningOperations.asteroidId, asteroid.id))
  const scansOfAsteroid = tx
    .select({ id: scannedAsteroids.id })
    .from(scannedAsteroids)
    .where(eq(scannedAsteroids.asteroidId, asteroid.id))
  const activeOperationsOfAsteroid = tx
    .select({ id: miningOperations.id })
    .from(miningOperations)
    .where(and(eq(miningOperations.asteroidId, asteroid.id), isNull(miningOperations.completedAt)))

  const rows = await tx
    .select({ id: asteroid.id })
    .from(asteroid)
    .where(
      and(
        sql`${asteroid.isDepleted}`,
        lt(asteroid.updatedAt, depletedBefore),
        not(exists(activeOperationsOfAsteroid)),
      ),
    )
    .orderBy(asc(asteroid.updatedAt))
    .limit(limit)
  if (rows.length === 0) {
    return { asteroids: 0, miningOperations: 0 }
  }
  const ids = rows.map((row) => row.id)

  const deletedOperations = await deleteUnlockedRows(tx, miningOperations, {
    where: and(inArray(miningOperations.asteroidId, ids), isNotNull(miningOperations.completedAt)),
  })
  await deleteUnlockedRows(tx, scannedAsteroids, {
    where: inArray(scannedAsteroids.asteroidId, ids),
  })
  const deletedAsteroids = await deleteUnlockedRows(tx, asteroid, {
    where: and(
      inArray(asteroid.id, ids),
      not(exists(operationsOfAsteroid)),
      not(exists(scansOfAsteroid)),
    ),
  })
  return { asteroids: deletedAsteroids, miningOperations: deletedOperations }
}
