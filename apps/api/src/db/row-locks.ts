import { and, asc, eq, gt, inArray, sql, type SQL } from 'drizzle-orm'
import type { PgColumn, PgTable } from 'drizzle-orm/pg-core'
import type { Tx } from './client.js'
import {
  accounts,
  asteroid,
  chatStandings,
  contractWeeks,
  domainEvents,
  hubs,
  players,
  stationNetWorth,
  stations,
} from './schema.js'

/**
 * Row locks of the simulation, in one place so the lock mode and the lock order of ADR-0003 are
 * written down once. Every explicit row lock in the API is taken through a function of this
 * module.
 *
 * Every lock of the lock order below is `SELECT ... FOR NO KEY UPDATE`. It excludes a second
 * holder of the same lock and any `UPDATE` or `DELETE` of the row, but not the `FOR KEY SHARE` lock
 * that PostgreSQL takes on a row when another row that references it is inserted. An insert that
 * references a locked station, operation, asteroid, hub or contract week therefore never waits for
 * the lock. Five functions take another mode, and say why: `claimDomainEventRow` and
 * `deleteUnlockedRows` (`FOR UPDATE SKIP LOCKED`), `lockStationRowForDeletion` (`FOR UPDATE`),
 * `keyShareStationBatch` and `keySharePlayer` (`FOR KEY SHARE`).
 *
 * Lock order (ADR-0003, section 5). A transaction acquires its locks in this order and never goes
 * back up the list:
 *
 * 1. the station row (`withStationLock`), at most one per transaction;
 * 2. `domain_events` rows of that station (`claimDomainEventRow`);
 * 3. mining operation rows. No code locks one on its own since roadmap item `P5-09`: the operations
 *    of a station are part of its aggregate, which the station lock covers;
 * 4. asteroid rows (`lockAsteroidRow`);
 * 5. the row of a trading hub (`withHubLock`) or of a contract week (`withCyclerLock`): a
 *    transaction that holds a station lock takes at most one of them. The creation of a contract
 *    week, which holds no station lock and no hub lock, is the one transaction that locks two
 *    contract week rows, in the order of their `opens_at`;
 * 6. ledger account rows (`lockLedgerAccountRows`), in ascending id.
 *
 * The standing of a player in the chat (`lockChatStanding`) is outside this order: a transaction that
 * locks it takes no other lock, but for the player's row when it creates the standing
 * (`keySharePlayer`).
 *
 * The station lock covers every row the station owns: its buildings, inventory, mining
 * operations, events and journal entries, its stored net worth, and its player's wallet and
 * transit accounts. A transaction writes those rows only while it holds the station lock, and may
 * write them at any point once it does.
 *
 * One transaction writes a station's stored net worth without the station lock: the recount of
 * the world bootstrap (ADR-0012, section 6). It holds no other lock, takes a key share lock on a
 * batch of station rows (`keyShareStationBatch`), which conflicts with no station lock, and then
 * locks their rows of `station_net_worth` (`lockStationNetWorthRows`). A settle writes that row
 * last, so it may wait for the recount, which waits for no other lock that a settle holds. The
 * deletion of a player conflicts with both of the recount's locks, so it takes the station row
 * `FOR UPDATE` first (`lockStationRowForDeletion`) and queues behind the recount's key share lock
 * before it holds anything else the recount waits for.
 *
 * The cleanup of old rows (`world.old_rows.cleanup.v1`) also deletes rows of stations without the
 * station lock: journal entries and finished operations that no settle writes any more. It deletes
 * through `deleteUnlockedRows`, which never waits, so it cannot deadlock with the deletion of a
 * player.
 */

/**
 * Transactions that claimed a world-scoped event. Their first lock is an event row, so a station
 * lock taken afterwards would go back up the lock order, and `withStationLock` refuses it.
 */
const worldEventTransactions = new WeakSet<Tx>()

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
 * @throws Error when `tx` has claimed a world-scoped event (`claimDomainEventRow` with no
 *   station): the handler of such an event must not lock a station.
 */
export async function withStationLock(tx: Tx, stationId: string): Promise<boolean> {
  if (worldEventTransactions.has(tx)) {
    throw new Error(
      'withStationLock was called in the transaction of a world-scoped event, which must not lock a station (ADR-0003, section 5)',
    )
  }

  const lockedRows = await tx
    .select({ id: stations.id })
    .from(stations)
    .where(eq(stations.id, stationId))
    .for('no key update')

  return lockedRows.length > 0
}

/**
 * Takes the row of a station that the transaction is about to delete with `SELECT ... FOR UPDATE`,
 * after its station lock (`withStationLock`). The deletion of a player is the one caller.
 *
 * The delete itself would take the same lock, but only when the cascade from `players` reaches
 * `stations`, and PostgreSQL runs the cascades of the tables that reference `players` in the order
 * of their trigger names, which depends on the object ids of the database. Where the cascade to
 * `station_net_worth` runs first, the deletion would hold the station's stored net worth while it
 * waits for the key share lock of the net worth recount (`keyShareStationBatch`), and the recount
 * would hold that lock while it waits for the stored net worth: a deadlock. With this lock first,
 * the deletion waits for the recount while it holds only the station lock, which the recount never
 * waits for, and a recount that comes later waits for the deletion and then skips the station.
 *
 * @param tx Transaction that holds the station lock of `stationId` and deletes the station.
 * @param stationId Station to delete.
 * @returns `true` when the station exists and is now locked.
 */
export async function lockStationRowForDeletion(tx: Tx, stationId: string): Promise<boolean> {
  const lockedRows = await tx
    .select({ id: stations.id })
    .from(stations)
    .where(eq(stations.id, stationId))
    .for('update')

  return lockedRows.length > 0
}

/** The columns of a claimed `domain_events` row that the event processor needs. */
export type ClaimedDomainEventRow = {
  id: string
  eventType: string
  payloadJson: unknown
  dueAt: Date
  nextAttemptAt: Date | null
  attempts: number
  failedAt: Date | null
}

/**
 * Claims one event row: `SELECT ... FOR UPDATE SKIP LOCKED`, held until the transaction ends.
 * `FOR UPDATE` because the processor then deletes or rewrites the row.
 *
 * For a station-scoped event, call it only while holding that station's lock (`withStationLock`):
 * the event rows of a station come after the station row in the lock order, and every other
 * transaction writes them only under the same station lock. For a world-scoped event, pass `null`
 * as the station; the claim is then the first lock of the transaction, and the transaction must
 * not take a station lock afterwards: from this call on, `withStationLock` throws for `tx`. The
 * guard knows this transaction object only. It does not see a savepoint opened from it with
 * `tx.transaction`, nor an `UPDATE` of a `stations` row, which locks that row as well.
 *
 * `SKIP LOCKED` returns no row instead of waiting when another transaction holds the row: for a
 * world-scoped event, another worker that claimed it first; for a station-scoped event, only code
 * that broke the lock order. Both cases are treated like a row that is gone.
 *
 * @param tx Transaction that does the work.
 * @param eventId Event to claim.
 * @param stationId Station the event must belong to, or `null` for a world-scoped event.
 * @returns The claimed row, or `undefined` when it is gone, belongs to another scope or is held.
 */
export async function claimDomainEventRow(
  tx: Tx,
  eventId: string,
  stationId: string | null,
): Promise<ClaimedDomainEventRow | undefined> {
  if (stationId === null) {
    worldEventTransactions.add(tx)
  }

  const [claimedRow] = await tx
    .select({
      id: domainEvents.id,
      eventType: domainEvents.eventType,
      payloadJson: domainEvents.payloadJson,
      dueAt: domainEvents.dueAt,
      nextAttemptAt: domainEvents.nextAttemptAt,
      attempts: domainEvents.attempts,
      failedAt: domainEvents.failedAt,
    })
    .from(domainEvents)
    .where(
      and(
        eq(domainEvents.id, eventId),
        stationId === null
          ? eq(domainEvents.scopeType, 'world')
          : and(eq(domainEvents.scopeType, 'station'), eq(domainEvents.stationId, stationId)),
      ),
    )
    .for('update', { skipLocked: true })

  return claimedRow
}

/**
 * Locks one asteroid row. An asteroid is shared by every station, so this lock comes after the
 * station lock.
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

/**
 * Takes the hub lock: `SELECT ... FOR NO KEY UPDATE` on the hub's row in `hubs`, held until the
 * transaction ends (ADR-0009, section 8). It is the only way to lock a hub. The lock covers the
 * hub's `hub_commodities` rows, its `hub_trades` rows and its ledger account: a transaction writes
 * them only while it holds this lock. Two transactions on one hub therefore run one after the
 * other, and transactions on different hubs run in parallel.
 *
 * It stands at step 5 of the lock order: a trade commit takes it after its station lock, and the
 * world bootstrap, which stores changed parameters, takes it as the first lock of its transaction.
 * A transaction locks at most one hub, and never a hub and a contract week together. No read of a
 * hub takes it.
 *
 * @param tx Transaction that does the work.
 * @param hubId Hub to lock, its config id.
 * @returns `true` when the hub exists and is now locked, `false` when there is no such hub row.
 */
export async function withHubLock(tx: Tx, hubId: string): Promise<boolean> {
  const lockedRows = await tx
    .select({ id: hubs.id })
    .from(hubs)
    .where(eq(hubs.id, hubId))
    .for('no key update')

  return lockedRows.length > 0
}

/**
 * Takes the cycler lock of a contract week: `SELECT ... FOR NO KEY UPDATE` on the week's row in
 * `contract_weeks`, held until the transaction ends (ADR-0011, section 10). It is the only way to
 * lock a contract week. The lock covers the week's `contracts` rows and their
 * `contract_contributions` rows: a transaction changes them only while it holds this lock, so the
 * deliveries of one week run one after the other.
 *
 * It stands at step 5 of the lock order, where the hub lock stands: a delivery commit takes it after
 * its station lock, and a transaction that holds a station lock never takes it together with a hub
 * lock. The creation of a week (`ensureContractWeek`) takes it on the predecessor week as the first
 * lock of its transaction, or right after the claim of the world-scoped event that opens a week, and
 * then inserts the new week's row. The path on the row never changes, so no read takes the lock.
 *
 * @param tx Transaction that does the work.
 * @param contractWeekId Week to lock.
 * @returns `true` when the week exists and is now locked, `false` when there is no such row.
 */
export async function withCyclerLock(tx: Tx, contractWeekId: string): Promise<boolean> {
  const lockedRows = await tx
    .select({ id: contractWeeks.id })
    .from(contractWeeks)
    .where(eq(contractWeeks.id, contractWeekId))
    .for('no key update')

  return lockedRows.length > 0
}

/** The columns of a locked `accounts` row that the ledger needs. */
type LockedLedgerAccountRow = {
  id: string
  kind: (typeof accounts.$inferSelect)['kind']
  playerId: string | null
  balance: number
}

/**
 * Locks ledger account rows, one statement per account, in ascending id (ADR-0003, section 5, step
 * 6), and reads them. Two transactions that post to the same system accounts therefore take them in
 * the same order and cannot deadlock on them.
 *
 * Only the `contract` accounts and the treasury can be contended. A player's wallet and transit
 * accounts are covered by the lock of the player's station, and a `hub` account by its hub lock
 * (`withHubLock`), so locking them here never waits; the ledger locks them anyway, with the rest, so
 * that it reads their balance under a lock.
 * Call it after every other lock of the transaction.
 *
 * @param tx Transaction that posts to the accounts.
 * @param accountIds Accounts to lock, in any order, without duplicates.
 * @returns The locked rows, in ascending id. An id with no row is left out.
 */
export async function lockLedgerAccountRows(
  tx: Tx,
  accountIds: readonly string[],
): Promise<LockedLedgerAccountRow[]> {
  const lockedRows: LockedLedgerAccountRow[] = []
  for (const accountId of [...accountIds].sort()) {
    const [row] = await tx
      .select({
        id: accounts.id,
        kind: accounts.kind,
        playerId: accounts.playerId,
        balance: accounts.balance,
      })
      .from(accounts)
      .where(eq(accounts.id, accountId))
      .for('no key update')
    if (row) {
      lockedRows.push(row)
    }
  }
  return lockedRows
}

/** A station of a batch of the net worth recount. */
type KeySharedStation = {
  readonly stationId: string
  readonly playerId: string
  readonly lastSimulatedAt: Date
}

/**
 * Takes the next batch of stations in ascending id with `SELECT ... FOR KEY SHARE`, so that none
 * of them is deleted until the transaction ends and a row that references them can be inserted. A
 * station deleted while the select waited for it is skipped, so a batch may be shorter than
 * `limit` before the end. The lock does not conflict with the station lock (`FOR NO KEY
 * UPDATE`): a settle runs beside it. It does conflict with the deletion of a station, which
 * queues behind it or ahead of it on the station row (`lockStationRowForDeletion`). Used by the
 * net worth recount of the world bootstrap only, in a transaction that holds no other lock.
 *
 * @param tx Transaction of the recount.
 * @param afterStationId The last station of the previous batch, or `null` for the first.
 * @param limit Most stations in the batch.
 * @returns The stations, in ascending id.
 */
export async function keyShareStationBatch(
  tx: Tx,
  afterStationId: string | null,
  limit: number,
): Promise<KeySharedStation[]> {
  return tx
    .select({
      stationId: stations.id,
      playerId: stations.playerId,
      lastSimulatedAt: stations.lastSimulatedAt,
    })
    .from(stations)
    .where(afterStationId === null ? undefined : gt(stations.id, afterStationId))
    .orderBy(asc(stations.id))
    .limit(limit)
    .for('key share')
}

/**
 * Locks the rows of `station_net_worth` of some stations, `SELECT ... FOR NO KEY UPDATE` in
 * ascending station id, without their station locks: the net worth recount of the world bootstrap
 * (ADR-0012, section 6). A settle that wrote one of the rows holds it until it commits, so the
 * recount reads that station after the settle. A settle that comes later waits to write its row
 * until the recount commits.
 *
 * @param tx Transaction of the recount, holding only the key share locks of
 *   `keyShareStationBatch`.
 * @param stationIds The stations.
 * @returns The stations whose rows are now locked, in ascending id.
 */
export async function lockStationNetWorthRows(
  tx: Tx,
  stationIds: readonly string[],
): Promise<string[]> {
  if (stationIds.length === 0) {
    return []
  }
  const rows = await tx
    .select({ stationId: stationNetWorth.stationId })
    .from(stationNetWorth)
    .where(inArray(stationNetWorth.stationId, [...stationIds]))
    .orderBy(asc(stationNetWorth.stationId))
    .for('no key update')
  return rows.map((row) => row.stationId)
}

/**
 * Deletes the rows that meet a condition and that no other transaction has locked. It waits for no
 * lock (`FOR UPDATE SKIP LOCKED`), so it has no place in the lock order; a skipped row is left for
 * a later run. The ids are read into an array first, so PostgreSQL applies the limit once.
 *
 * @param tx Transaction that does the work.
 * @param table Table with an `id` primary key.
 * @param options The condition, and the order and the number of the rows to delete.
 * @returns How many rows were deleted.
 */
export async function deleteUnlockedRows(
  tx: Tx,
  table: PgTable & { id: PgColumn },
  options: { where: SQL | undefined; orderBy?: SQL; limit?: number },
): Promise<number> {
  const query = tx.select({ id: table.id }).from(table).where(options.where).$dynamic()
  if (options.orderBy !== undefined) {
    query.orderBy(options.orderBy)
  }
  if (options.limit !== undefined) {
    query.limit(options.limit)
  }
  const ids = query.for('update', { skipLocked: true })
  const deleted = await tx.delete(table).where(sql`${table.id} = any(array${ids})`)
  return deleted.rowCount ?? 0
}

/**
 * Takes the row of a player with `SELECT ... FOR KEY SHARE`, before an insert that references it. A
 * deletion of the player that is under way is waited for, and the player is then
 * reported missing, where the insert alone would fail.
 *
 * @param tx Transaction that inserts the referencing row.
 * @param playerId The player.
 * @returns `true` when the player exists, and stays until the transaction ends.
 */
export async function keySharePlayer(tx: Tx, playerId: string): Promise<boolean> {
  const rows = await tx
    .select({ id: players.id })
    .from(players)
    .where(eq(players.id, playerId))
    .for('key share')
  return rows.length > 0
}

/** The columns of a locked `chat_standings` row. */
export type LockedChatStanding = {
  recentAttempts: Date[]
  banCount: number
  bannedUntil: Date | null
}

/**
 * Locks the standing of a player in the world chat, so that simultaneous messages of the player
 * count one after the other.
 *
 * @param tx Transaction that changes the standing.
 * @param playerId The player.
 * @returns The locked standing, or `undefined` when the player has none.
 */
export async function lockChatStanding(
  tx: Tx,
  playerId: string,
): Promise<LockedChatStanding | undefined> {
  const [standing] = await tx
    .select({
      recentAttempts: chatStandings.recentAttempts,
      banCount: chatStandings.banCount,
      bannedUntil: chatStandings.bannedUntil,
    })
    .from(chatStandings)
    .where(eq(chatStandings.playerId, playerId))
    .for('no key update')
  return standing
}
