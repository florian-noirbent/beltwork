import { and, eq } from 'drizzle-orm'
import type { Tx } from './client.js'
import { asteroid, miningOperations, stations } from './schema.js'

/**
 * Row locks of the simulation, in one place so the lock mode and the lock order of ADR-0003 are
 * written down once. Every explicit row lock in the API is taken through a function of this
 * module.
 *
 * Every lock here is `SELECT ... FOR NO KEY UPDATE`. It excludes a second holder of the same lock
 * and any `UPDATE` or `DELETE` of the row, but not the `FOR KEY SHARE` lock that PostgreSQL takes
 * on a row when another row that references it is inserted. An insert that references a locked
 * station, operation or asteroid therefore never waits for the lock.
 *
 * Lock order (ADR-0003, section 5). A transaction acquires its locks in this order and never goes
 * back up the list:
 *
 * 1. the station row (`withStationLock`), at most one per transaction;
 * 2. `domain_events` rows of that station;
 * 3. mining operation rows (`lockMiningOperationRow`);
 * 4. asteroid rows (`lockAsteroidRow`).
 *
 * The station lock covers every row the station owns: its buildings, inventory, mining
 * operations, events and journal entries. A transaction writes those rows only while it holds the
 * station lock, and may write them at any point once it does.
 */

/**
 * Takes the station lock: `SELECT ... FOR NO KEY UPDATE` on the station's row, held until the
 * transaction commits or rolls back. It is the only way to take the station lock, and it must be
 * the first lock of the transaction. Commands and event handlers that change a station call it,
 * so two transactions for one station run strictly one after the other, and transactions for
 * different stations run in parallel.
 *
 * @param tx Transaction that does the work.
 * @param stationId Station to lock.
 * @returns `true` when the station exists and is now locked, `false` when there is no such
 *   station.
 */
export async function withStationLock(tx: Tx, stationId: string): Promise<boolean> {
  const lockedRows = await tx
    .select({ id: stations.id })
    .from(stations)
    .where(eq(stations.id, stationId))
    .for('no key update')

  return lockedRows.length > 0
}

/**
 * Locks one mining operation row of a station. Call it only while holding that station's lock.
 *
 * @param tx Transaction that holds the station lock.
 * @param operationId Operation to lock.
 * @param stationId Station the operation must belong to.
 * @returns `true` when the operation exists on that station and is now locked.
 */
export async function lockMiningOperationRow(
  tx: Tx,
  operationId: string,
  stationId: string,
): Promise<boolean> {
  const lockedRows = await tx
    .select({ id: miningOperations.id })
    .from(miningOperations)
    .where(and(eq(miningOperations.id, operationId), eq(miningOperations.stationId, stationId)))
    .for('no key update')

  return lockedRows.length > 0
}

/**
 * Locks one asteroid row. An asteroid is shared by every station, so this lock comes after the
 * station lock and after any mining operation lock of the transaction.
 *
 * @param tx Transaction that does the work.
 * @param asteroidId Asteroid to lock.
 * @returns `true` when the asteroid exists and is now locked.
 */
export async function lockAsteroidRow(tx: Tx, asteroidId: string): Promise<boolean> {
  const lockedRows = await tx
    .select({ id: asteroid.id })
    .from(asteroid)
    .where(eq(asteroid.id, asteroidId))
    .for('no key update')

  return lockedRows.length > 0
}
