import type {
  LedgerEntryKind,
  LedgerMovement,
  LedgerPosting,
  PlayerAccountKind,
} from '@beltwork/domain'

/** The double-entry ledger (ADR-0008). Every method runs in the caller's transaction. */

export interface LedgerTransaction {
  /** The instant of the change, which a settle may apply later. Stored on every entry. */
  readonly effectiveAt: Date
  readonly movements: readonly LedgerMovement[]
}

export interface PostedLedgerTransaction {
  readonly transactionId: string
  readonly postings: readonly LedgerPosting[]
}

export interface PlayerAccountBalance {
  readonly id: string
  readonly balance: number
}

export type PlayerAccounts = { readonly [Kind in PlayerAccountKind]: PlayerAccountBalance }

export interface Ledger<TTx> {
  /**
   * Locks every account in ascending id, the last step of the lock order of ADR-0003, so call it
   * after every other lock. It does not check that a player can pay: the command does. The check
   * `accounts_balance_non_negative_chk` rolls back what it missed.
   */
  post(tx: TTx, transaction: LedgerTransaction): Promise<PostedLedgerTransaction>

  /** Keeps an account that exists already. */
  openPlayerAccounts(tx: TTx, playerId: string): Promise<PlayerAccounts>

  findPlayerAccounts(tx: TTx, playerId: string): Promise<PlayerAccounts | null>

  findHubAccountId(tx: TTx, hubId: string): Promise<string | null>

  /** The `contract` account of the hub that issued each contract (ADR-0011, section 10). */
  findContractAccountIds(
    tx: TTx,
    contractIds: readonly string[],
  ): Promise<ReadonlyMap<string, string>>

  findTreasuryAccountId(tx: TTx): Promise<string | null>
}

export interface LedgerEntryCursor {
  readonly effectiveAt: Date
  readonly id: number
}

export interface PlayerLedgerEntry {
  /** Increases with insertion. */
  readonly id: number
  readonly transactionId: string
  readonly account: PlayerAccountKind
  readonly kind: LedgerEntryKind
  /** Negative when credits left the account. */
  readonly amount: number
  readonly effectiveAt: Date
}

export interface EntryKindTotal {
  readonly kind: LedgerEntryKind
  /** The sum of the positive entries. */
  readonly credits: number
}

export interface MoneySupplyReport {
  /** Entries before `from`. Zero without `from`. */
  readonly openingMoneySupply: number
  /** Entries before `to`. */
  readonly closingMoneySupply: number
  /** In `[from, to)`, zero included, in the order of `LEDGER_ENTRY_KINDS`. */
  readonly totals: readonly EntryKindTotal[]
}

export interface LedgerQueries<TTx> {
  /** Newest first: by effective time, then by id. */
  listPlayerEntries(
    tx: TTx,
    accounts: PlayerAccounts,
    page: { readonly after: LedgerEntryCursor | null; readonly limit: number },
  ): Promise<PlayerLedgerEntry[]>

  /** The closing supply equals the opening supply plus the faucets minus the sinks. */
  moneySupplyReport(
    tx: TTx,
    range: { readonly from: Date | null; readonly to: Date },
  ): Promise<MoneySupplyReport>
}
