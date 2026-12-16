import {
  accountBalanceChanges,
  LEDGER_ENTRY_KINDS,
  ledgerPostings,
  PLAYER_ACCOUNT_KINDS,
  type LedgerAccount,
  type LedgerEntryKind,
} from '@beltwork/domain'
import { and, desc, eq, gte, inArray, lt, or, sql, type SQL } from 'drizzle-orm'
import { randomUUID } from 'node:crypto'
import type {
  EntryKindTotal,
  Ledger,
  LedgerEntryCursor,
  LedgerQueries,
  LedgerTransaction,
  MoneySupplyReport,
  PlayerAccountBalance,
  PlayerAccounts,
  PlayerLedgerEntry,
  PostedLedgerTransaction,
} from '../application/ports/ledger.js'
import type { Tx } from '../db/client.js'
import { lockLedgerAccountRows } from '../db/row-locks.js'
import { accounts, contracts, ledgerEntries } from '../db/schema.js'

/**
 * Drizzle adapter of the ledger ports (`application/ports/ledger.ts`) over `accounts` and
 * `ledger_entries` (ADR-0008), which reads `contracts` only to find the issuer of a contract
 * (`findContractAccountIds`). It is stateless, so one instance serves every request.
 *
 * `post` is the only code that writes `ledger_entries` or changes a balance. It writes both in the
 * caller's transaction, so at every committed instant every balance equals the sum of its
 * account's entries. The database adds two guards of its own: the deferred trigger
 * `ledger_entries_balanced_transaction` refuses a transaction whose entries do not sum to zero,
 * and `accounts_balance_non_negative_chk` refuses a wallet or transit balance below zero.
 */
export class DrizzleLedger implements Ledger<Tx>, LedgerQueries<Tx> {
  async post(tx: Tx, transaction: LedgerTransaction): Promise<PostedLedgerTransaction> {
    const accountIds = new Set(
      transaction.movements.flatMap((movement) => [movement.fromAccountId, movement.toAccountId]),
    )
    // Locked in ascending id, before the domain check reads them, so the kinds and owners it
    // checks are the stored ones.
    const lockedRows = await lockLedgerAccountRows(tx, [...accountIds])
    const lockedAccounts = new Map<string, LedgerAccount>(lockedRows.map((row) => [row.id, row]))
    const postings = ledgerPostings(transaction.movements, lockedAccounts)

    for (const { accountId, change } of accountBalanceChanges(postings)) {
      if (change !== 0) {
        await tx
          .update(accounts)
          .set({ balance: sql`${accounts.balance} + ${change}` })
          .where(eq(accounts.id, accountId))
      }
    }

    const transactionId = randomUUID()
    await tx.insert(ledgerEntries).values(
      postings.map((posting) => ({
        transactionId,
        accountId: posting.accountId,
        kind: posting.kind,
        amount: posting.amount,
        effectiveAt: transaction.effectiveAt,
      })),
    )

    return { transactionId, postings }
  }

  async openPlayerAccounts(tx: Tx, playerId: string): Promise<PlayerAccounts> {
    await tx
      .insert(accounts)
      .values(PLAYER_ACCOUNT_KINDS.map((kind) => ({ kind, playerId })))
      .onConflictDoNothing()
    const opened = await this.findPlayerAccounts(tx, playerId)
    if (!opened) {
      throw new Error(`the accounts of player ${playerId} were not created`)
    }
    return opened
  }

  async findPlayerAccounts(tx: Tx, playerId: string): Promise<PlayerAccounts | null> {
    const rows = await tx
      .select({ id: accounts.id, kind: accounts.kind, balance: accounts.balance })
      .from(accounts)
      .where(eq(accounts.playerId, playerId))

    const byKind = new Map<string, PlayerAccountBalance>(
      rows.map((row) => [row.kind, { id: row.id, balance: row.balance }]),
    )
    const wallet = byKind.get('wallet')
    const transit = byKind.get('transit')
    return wallet && transit ? { wallet, transit } : null
  }

  async findHubAccountId(tx: Tx, hubId: string): Promise<string | null> {
    const [row] = await tx
      .select({ id: accounts.id })
      .from(accounts)
      .where(and(eq(accounts.kind, 'hub'), eq(accounts.hubId, hubId)))
      .limit(1)
    return row?.id ?? null
  }

  async findContractAccountIds(
    tx: Tx,
    contractIds: readonly string[],
  ): Promise<ReadonlyMap<string, string>> {
    if (contractIds.length === 0) {
      return new Map()
    }
    const rows = await tx
      .select({ contractId: contracts.id, accountId: accounts.id })
      .from(contracts)
      .innerJoin(accounts, and(eq(accounts.kind, 'contract'), eq(accounts.hubId, contracts.hubId)))
      .where(inArray(contracts.id, [...contractIds]))
    return new Map(rows.map((row) => [row.contractId, row.accountId]))
  }

  async findTreasuryAccountId(tx: Tx): Promise<string | null> {
    const [row] = await tx
      .select({ id: accounts.id })
      .from(accounts)
      .where(eq(accounts.kind, 'treasury'))
      .limit(1)
    return row?.id ?? null
  }

  async listPlayerEntries(
    tx: Tx,
    playerAccounts: PlayerAccounts,
    page: { readonly after: LedgerEntryCursor | null; readonly limit: number },
  ): Promise<PlayerLedgerEntry[]> {
    const accountKindById = new Map(
      PLAYER_ACCOUNT_KINDS.map((kind) => [playerAccounts[kind].id, kind]),
    )
    const conditions: SQL[] = [inArray(ledgerEntries.accountId, [...accountKindById.keys()])]
    if (page.after) {
      conditions.push(
        or(
          lt(ledgerEntries.effectiveAt, page.after.effectiveAt),
          and(
            eq(ledgerEntries.effectiveAt, page.after.effectiveAt),
            lt(ledgerEntries.id, page.after.id),
          ),
        )!,
      )
    }

    const rows = await tx
      .select({
        id: ledgerEntries.id,
        transactionId: ledgerEntries.transactionId,
        accountId: ledgerEntries.accountId,
        kind: ledgerEntries.kind,
        amount: ledgerEntries.amount,
        effectiveAt: ledgerEntries.effectiveAt,
      })
      .from(ledgerEntries)
      .where(and(...conditions))
      .orderBy(desc(ledgerEntries.effectiveAt), desc(ledgerEntries.id))
      .limit(page.limit)

    return rows.map(({ accountId, ...row }) => {
      const account = accountKindById.get(accountId)
      if (!account) {
        throw new Error(`entry ${String(row.id)} belongs to none of the player's accounts`)
      }
      return { ...row, account }
    })
  }

  async moneySupplyReport(
    tx: Tx,
    range: { readonly from: Date | null; readonly to: Date },
  ): Promise<MoneySupplyReport> {
    const isPlayerAccount = inArray(accounts.kind, [...PLAYER_ACCOUNT_KINDS])
    const supplyBefore = (instant: Date) =>
      sql<string>`coalesce(sum(${ledgerEntries.amount}) filter (where ${isPlayerAccount} and ${lt(ledgerEntries.effectiveAt, instant)}), 0)`

    // One statement, so both ends of the interval and the totals come from one snapshot.
    const [supply] = await tx
      .select({
        opening: range.from === null ? sql<string>`0` : supplyBefore(range.from),
        closing: supplyBefore(range.to),
      })
      .from(ledgerEntries)
      .innerJoin(accounts, eq(accounts.id, ledgerEntries.accountId))

    const inRange = [lt(ledgerEntries.effectiveAt, range.to), gte(ledgerEntries.amount, 1)]
    if (range.from !== null) {
      inRange.push(gte(ledgerEntries.effectiveAt, range.from))
    }
    const totalRows = await tx
      .select({
        kind: ledgerEntries.kind,
        credits: sql<string>`sum(${ledgerEntries.amount})`,
      })
      .from(ledgerEntries)
      .where(and(...inRange))
      .groupBy(ledgerEntries.kind)

    const creditsByKind = new Map<LedgerEntryKind, number>(
      totalRows.map((row) => [row.kind, toSafeCredits(row.credits)]),
    )
    const totals: EntryKindTotal[] = LEDGER_ENTRY_KINDS.map((kind) => ({
      kind,
      credits: creditsByKind.get(kind) ?? 0,
    }))

    return {
      openingMoneySupply: toSafeCredits(supply?.opening ?? '0'),
      closingMoneySupply: toSafeCredits(supply?.closing ?? '0'),
      totals,
    }
  }
}

/**
 * Reads a `sum` of `bigint` amounts, which PostgreSQL returns as `numeric` text.
 *
 * @param value The sum, as text.
 * @returns The sum as a number.
 * @throws Error when it is not a safe integer, where a number would no longer be exact.
 */
function toSafeCredits(value: string): number {
  const credits = Number(value)
  if (!Number.isSafeInteger(credits)) {
    throw new Error(`a ledger sum is not a safe integer: ${value}`)
  }
  return credits
}
