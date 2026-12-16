import type {
  LedgerEntryKind,
  LedgerMovement,
  LedgerPosting,
  PlayerAccountKind,
} from '@beltwork/domain'

/**
 * Ports of the double-entry ledger (ADR-0008). `Ledger` writes it: it opens accounts and posts
 * transactions. `LedgerQueries` reads it: a player's entries and the money supply report. The
 * Drizzle adapter, `infra/ledger.ts`, implements both.
 *
 * Every method runs inside a transaction that the caller opened. `TTx` is the adapter's transaction
 * handle, which application code passes along without looking inside, as in `StationRepository`.
 */

/** One ledger transaction to post: its movements, all dated at one instant. */
export interface LedgerTransaction {
  /**
   * `effectiveAt` of the command that writes it (ADR-0003, section 2), or, for a change that a
   * settle applies, the instant of that change (the `arriveAt` of a trip for its
   * `transit_release`). Stored on every entry.
   */
  readonly effectiveAt: Date
  readonly movements: readonly LedgerMovement[]
}

/** A posted transaction: its id and the entries written for it. */
export interface PostedLedgerTransaction {
  readonly transactionId: string
  readonly postings: readonly LedgerPosting[]
}

/** One account of a player, with its balance. */
export interface PlayerAccountBalance {
  readonly id: string
  /** Credits, a whole number of at least zero. */
  readonly balance: number
}

/** The two accounts of a player (ADR-0008, section 2). */
export type PlayerAccounts = { readonly [Kind in PlayerAccountKind]: PlayerAccountBalance }

/** Writes the ledger. */
export interface Ledger<TTx> {
  /**
   * Posts one transaction: checks its movements (`ledgerPostings` of `@beltwork/domain`), locks
   * every account it touches in ascending id (step 6 of the lock order of ADR-0003, so call it
   * after every other lock), adds the net change of each account to its balance and appends the
   * entries under a new transaction id.
   *
   * It does not check that a player can pay: a command that takes credits checks the balance first
   * and refuses with its own error. A wallet or transit account that would still go below zero
   * fails the database check `accounts_balance_non_negative_chk`, which rolls the transaction back.
   *
   * @param tx Transaction of the caller, holding the lock of the station of the player whose
   *   accounts are touched, if any.
   * @param transaction Movements and their effective time.
   * @returns The transaction id and the postings written.
   * @throws DomainError `invalid_ledger_transaction` when the movements break a rule of the ledger,
   *   an account is missing included.
   */
  post(tx: TTx, transaction: LedgerTransaction): Promise<PostedLedgerTransaction>

  /**
   * Creates the wallet and the transit account of a player, both at zero. A player has one of each:
   * an account that exists already is kept as it is.
   *
   * @param tx Transaction of the caller.
   * @param playerId Owner.
   * @returns The two accounts.
   */
  openPlayerAccounts(tx: TTx, playerId: string): Promise<PlayerAccounts>

  /**
   * Reads the accounts of a player. It takes no lock.
   *
   * @param tx Transaction of the caller.
   * @param playerId Owner.
   * @returns The two accounts, or `null` when the player has none: a player created before the
   *   ledger existed (roadmap section 3.8).
   */
  findPlayerAccounts(tx: TTx, playerId: string): Promise<PlayerAccounts | null>

  /**
   * Finds the account of a hub, which the hub bootstrap creates with the hub (`ensureHub`).
   *
   * @param tx Transaction of the caller.
   * @param hubId Config id of the hub.
   * @returns Its id, or `null` when the hub has no account.
   */
  findHubAccountId(tx: TTx, hubId: string): Promise<string | null>

  /**
   * Finds the account that pays the reward of each contract: the `contract` account of the hub
   * that issued it (ADR-0011, section 10), which the contract bootstrap creates.
   *
   * @param tx Transaction of the caller.
   * @param contractIds Contracts.
   * @returns The account id by contract id. A contract that does not exist, or whose issuer has no
   *   contract account, is missing from the map.
   */
  findContractAccountIds(
    tx: TTx,
    contractIds: readonly string[],
  ): Promise<ReadonlyMap<string, string>>

  /**
   * Finds the treasury, which the world bootstrap creates.
   *
   * @param tx Transaction of the caller.
   * @returns Its id, or `null` when the bootstrap has not run.
   */
  findTreasuryAccountId(tx: TTx): Promise<string | null>
}

/** A position in a list of entries, newest first: the entry after which the next page starts. */
export interface LedgerEntryCursor {
  readonly effectiveAt: Date
  readonly id: number
}

/** One entry of a player's account, as `LedgerQueries.listPlayerEntries` reads it. */
export interface PlayerLedgerEntry {
  /** Id of the row, increasing with insertion. */
  readonly id: number
  readonly transactionId: string
  readonly account: PlayerAccountKind
  readonly kind: LedgerEntryKind
  /** Signed credits: positive when credits reached the account. */
  readonly amount: number
  readonly effectiveAt: Date
}

/** The credits of one entry kind in a report. */
export interface EntryKindTotal {
  readonly kind: LedgerEntryKind
  /** Credits moved by the movements of this kind: the sum of its positive entries. */
  readonly credits: number
}

/** The money supply at both ends of an interval, and what moved it in between. */
export interface MoneySupplyReport {
  /** Sum of the player accounts' entries dated before `from`; zero without `from`. */
  readonly openingMoneySupply: number
  /** Sum of the player accounts' entries dated before `to`. */
  readonly closingMoneySupply: number
  /**
   * For every entry kind, the credits moved by entries dated in `[from, to)`, zero included, in
   * the order of `LEDGER_ENTRY_KINDS`.
   */
  readonly totals: readonly EntryKindTotal[]
}

/** Reads the ledger. */
export interface LedgerQueries<TTx> {
  /**
   * Lists the entries of a player's wallet and transit accounts, newest first: by effective time,
   * then by id.
   *
   * @param tx Transaction of the caller.
   * @param accounts The player's accounts.
   * @param page The entry after which to start (`null` for the first page) and how many to read.
   * @returns At most `limit` entries.
   */
  listPlayerEntries(
    tx: TTx,
    accounts: PlayerAccounts,
    page: { readonly after: LedgerEntryCursor | null; readonly limit: number },
  ): Promise<PlayerLedgerEntry[]>

  /**
   * Reads the money supply (the sum of every wallet and transit balance) from the entries, at
   * `from` and at `to`, and the credits each entry kind moved in `[from, to)`. As every faucet
   * moves credits into a player account and every sink out of one (ADR-0008, section 4), the
   * closing supply equals the opening supply plus the faucet totals minus the sink totals.
   *
   * @param tx Transaction of the caller.
   * @param range Start (`null` for the first entry) and end of the interval.
   * @returns The report.
   */
  moneySupplyReport(
    tx: TTx,
    range: { readonly from: Date | null; readonly to: Date },
  ): Promise<MoneySupplyReport>
}
