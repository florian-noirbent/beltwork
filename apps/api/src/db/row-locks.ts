import { and, asc, desc, eq, gt, inArray, sql, type SQL } from 'drizzle-orm'
import type { PgColumn, PgTable } from 'drizzle-orm/pg-core'
import type { Tx } from './client.js'
import {
  accounts,
  asteroid,
  chatMessages,
  chatStandings,
  contractWeeks,
  domainEvents,
  hubs,
  players,
  purchases,
  stationNetWorth,
  stations,
} from './schema.js'

/**
 * Every explicit row lock of the API is taken here, so that the lock modes and the lock order of
 * ADR-0003, section 5, are written down once.
 *
 * The locks are `FOR NO KEY UPDATE`, which does not block the insert of a row that references the
 * locked one. Functions that take another mode say why.
 *
 * A transaction acquires its locks in this order and never goes back up the list:
 *
 * 1. the station row (`withStationLock`), which covers every row the station owns and its player's
 *    wallet and transit accounts. One only, but for the send of a help crate (ADR-0023), which
 *    locks the stations of both players in ascending id. Then, for the deletion of the player,
 *    their open purchases (`lockOpenPurchases`) and their row (`lockPlayerRowForDeletion`);
 * 2. `domain_events` rows of those stations (`claimDomainEventRow`);
 * 3. mining operation rows (none is locked on its own today);
 * 4. asteroid rows (`lockAsteroidRow`);
 * 5. the row of one hub (`withHubLock`) or of one contract week (`withCyclerLock`). Only the
 *    creation of a week locks two weeks, in the order of their `opens_at`, and it holds no station
 *    or hub lock;
 * 6. ledger account rows (`lockLedgerAccountRows`), in ascending id.
 *
 * A change of a player's credentials locks their row alone (`lockPlayerRow`,
 * `lockPlayerRowByEmail`), before their password reset tokens.
 *
 * `keyShareChatMessage` comes after the row of the player who reports or blocks, and nothing follows it.
 *
 * `lockChatStanding` is outside this order: a transaction that locks a standing takes no other
 * lock, but for the player's row when it creates the standing (`keySharePlayer`) and, before it,
 * the `chatPost` advisory lock in a decision on a report.
 *
 * The net worth recount writes `station_net_worth` rows without the station lock (ADR-0012, section
 * 6). It holds only a key share lock on the stations and the lock on those rows, and a settle
 * writes its row last, so neither waits for the other in a circle.
 * The reputation bonus of a closed week writes those rows too (ADR-0022): it locks them after the
 * contract week and before the contributions (`lockStationNetWorthRowsOfPlayers`), and so does the
 * deletion of a player, after the station row.
 *
 * The cleanup of old rows deletes rows of stations without the station lock, through
 * `deleteUnlockedRows`, which waits for no lock.
 */

/**
 * Their first lock is an event row, so a station lock taken afterwards would go back up the lock
 * order. `withStationLock` refuses it.
 */
const worldEventTransactions = new WeakSet<Tx>()

/**
 * The only way to take the station lock, held until the transaction ends. Station locks must be the
 * first locks of the transaction.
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
 * Taken by the deletion of a player, after the station lock and before the delete. Without it, the
 * cascade may reach `station_net_worth` before `stations`, and the deletion would deadlock with the
 * net worth recount.
 */
export async function lockStationRowForDeletion(tx: Tx, stationId: string): Promise<boolean> {
  const lockedRows = await tx
    .select({ id: stations.id })
    .from(stations)
    .where(eq(stations.id, stationId))
    .for('update')

  return lockedRows.length > 0
}

/** After the station lock. It waits for the transactions that insert a row of the player. */
export async function lockPlayerRowForDeletion(tx: Tx, playerId: string): Promise<void> {
  await tx.select({ id: players.id }).from(players).where(eq(players.id, playerId)).for('update')
}

/**
 * After the station lock, for the deletion of the player. A payment form that is being opened
 * writes its id into its purchase without the station lock, so it waits here.
 */
export async function lockOpenPurchases(
  tx: Tx,
  playerId: string,
): Promise<{ checkoutSessionId: string | null; expiresAt: Date }[]> {
  return tx
    .select({ checkoutSessionId: purchases.checkoutSessionId, expiresAt: purchases.expiresAt })
    .from(purchases)
    .where(and(eq(purchases.playerId, playerId), eq(purchases.status, 'open')))
    .orderBy(asc(purchases.id))
    .for('no key update')
}

/** So that the changes of a player's credentials run one after the other. */
export async function lockPlayerRow(tx: Tx, playerId: string): Promise<void> {
  await tx
    .select({ id: players.id })
    .from(players)
    .where(eq(players.id, playerId))
    .for('no key update')
}

/** Like `lockPlayerRow`. `null` when no player has the email once the lock is held. */
export async function lockPlayerRowByEmail(tx: Tx, email: string): Promise<string | null> {
  const [player] = await tx
    .select({ id: players.id })
    .from(players)
    .where(eq(players.email, email))
    .for('no key update')
  return player?.id ?? null
}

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
 * Claims one event row with `FOR UPDATE SKIP LOCKED`, since the processor then deletes or rewrites
 * it. Without a row, another transaction holds it or it is gone.
 *
 * For a station-scoped event, the caller holds that station's lock. For a world-scoped event
 * (`null`), the claim is the first lock of the transaction, and `withStationLock` throws for `tx`
 * from then on. That guard does not see a savepoint opened from `tx`, nor an `UPDATE` of a
 * `stations` row, which locks it too.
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

/** Every station shares it, so this lock comes after the station lock. */
export async function lockAsteroidRow(tx: Tx, asteroidId: string): Promise<boolean> {
  const lockedRows = await tx
    .select({ id: asteroid.id })
    .from(asteroid)
    .where(eq(asteroid.id, asteroidId))
    .for('no key update')

  return lockedRows.length > 0
}

/**
 * The only way to lock a hub (ADR-0009, section 8), held until the transaction ends. It covers the
 * hub's `hub_commodities` and `hub_trades` rows and its ledger account. A transaction locks at most
 * one hub, and never a hub and a contract week together.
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
 * The only way to lock a contract week (ADR-0011, section 10), held until the transaction ends. It
 * covers the week's contracts and their contributions. The path of the week never changes, so no
 * read takes the lock.
 */
export async function withCyclerLock(tx: Tx, contractWeekId: string): Promise<boolean> {
  const lockedRows = await tx
    .select({ id: contractWeeks.id })
    .from(contractWeeks)
    .where(eq(contractWeeks.id, contractWeekId))
    .for('no key update')

  return lockedRows.length > 0
}

type LockedLedgerAccountRow = {
  id: string
  kind: (typeof accounts.$inferSelect)['kind']
  playerId: string | null
  balance: number
}

/**
 * In ascending id, one statement per account, so that two transactions cannot deadlock. Call it
 * after every other lock of the transaction.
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

type KeySharedStation = {
  readonly stationId: string
  readonly playerId: string
  readonly lastSimulatedAt: Date
}

/**
 * The next batch of stations in ascending id, `FOR KEY SHARE`: none of them is deleted until the
 * transaction ends, and a settle can still run beside it. A station deleted meanwhile is skipped,
 * so a batch may be shorter than `limit` before the end. For the net worth recount only.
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
 * Without the station locks, in ascending id, for the net worth recount (ADR-0012, section 6). A
 * settle that wrote a row holds it until it commits, so the recount reads that station after the
 * settle.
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
 * Without the station locks of other players, in ascending station id like the recount, for what
 * adds to their reputation (ADR-0022). A player without a row is skipped.
 */
export async function lockStationNetWorthRowsOfPlayers(
  tx: Tx,
  playerIds: readonly string[],
): Promise<{ stationId: string; playerId: string }[]> {
  if (playerIds.length === 0) {
    return []
  }
  return tx
    .select({ stationId: stationNetWorth.stationId, playerId: stationNetWorth.playerId })
    .from(stationNetWorth)
    .where(inArray(stationNetWorth.playerId, [...playerIds]))
    .orderBy(asc(stationNetWorth.stationId))
    .for('no key update')
}

/**
 * Deletes the rows that meet a condition and that no other transaction has locked. It waits for no
 * lock (`FOR UPDATE SKIP LOCKED`), so it has no place in the lock order; a skipped row is left for
 * a later run. The ids are read into an array first, so PostgreSQL applies the limit once.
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
 * Called before an insert that references the player, which stays until the transaction ends. It
 * waits for a deletion under way and then reports the player missing, where the insert alone would
 * fail.
 */
export async function keySharePlayer(tx: Tx, playerId: string): Promise<boolean> {
  const rows = await tx
    .select({ id: players.id })
    .from(players)
    .where(eq(players.id, playerId))
    .for('key share')
  return rows.length > 0
}

/**
 * So that the message and its author's data are not deleted before the caller has stored what refers
 * to them: a deletion waits, then finds that too.
 */
export async function keyShareChatMessage(
  tx: Tx,
  where: SQL | undefined,
): Promise<typeof chatMessages.$inferSelect | undefined> {
  const [message] = await tx
    .select()
    .from(chatMessages)
    .where(where)
    .orderBy(desc(chatMessages.sentAt))
    .limit(1)
    .for('key share')
  return message
}

export type LockedChatStanding = {
  recentAttempts: Date[]
  banCount: number
  bannedUntil: Date | null
  suspendedAt: Date | null
  suspendedUntil: Date | null
}

/** So that simultaneous messages of the player count one after the other. */
export async function lockChatStanding(
  tx: Tx,
  playerId: string,
): Promise<LockedChatStanding | undefined> {
  const [standing] = await tx
    .select({
      recentAttempts: chatStandings.recentAttempts,
      banCount: chatStandings.banCount,
      bannedUntil: chatStandings.bannedUntil,
      suspendedAt: chatStandings.suspendedAt,
      suspendedUntil: chatStandings.suspendedUntil,
    })
    .from(chatStandings)
    .where(eq(chatStandings.playerId, playerId))
    .for('no key update')
  return standing
}
