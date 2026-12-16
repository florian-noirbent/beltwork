import type { CyclerPath } from '@beltwork/domain'

/**
 * Port of the contract state (ADR-0011, sections 1, 2, 8 and 10): the contract weeks with the path
 * of their cycler, the contracts of each week, their contributions, and the `contract` ledger
 * account of each issuing hub. The Drizzle adapter is `infra/contract.repository.ts`.
 *
 * Every method runs inside a transaction that the caller opened (`Transactions`). `TTx` is the
 * adapter's transaction handle. A method that writes the rows of a week is called only while the
 * transaction holds the cycler lock of that week's predecessor (`lockWeek`), as `ensureContractWeek`
 * does; the reads take no lock. Rows are never deleted.
 *
 * Instants are whole milliseconds since the Unix epoch, as in the domain.
 */

/** A contract week as stored. */
export interface StoredContractWeek {
  readonly id: string
  /** Monday at 00:00 UTC. */
  readonly opensAt: number
  /** `opensAt` plus one week. */
  readonly closesAt: number
  /** The path of the week's cycler, fixed when the row was created. */
  readonly path: CyclerPath
}

/** What a new contract week is created with. */
export interface NewContractWeek {
  readonly opensAt: number
  readonly closesAt: number
  readonly path: CyclerPath
}

/** A contract as stored. */
export interface StoredContract {
  readonly id: string
  readonly contractWeekId: string
  /** The issuing hub. */
  readonly hubId: string
  readonly resourceId: string
  readonly rewardPerUnit: number
  readonly demandUnits: number
  readonly budgetCredits: number
  readonly activePlayerDays: number
  readonly committedUnits: number
  /** Commit time of the delivery that reached the demand, or `null`. */
  readonly filledAt: number | null
}

/** What a new contract is created with. Its progress starts at zero. */
export interface NewContract {
  readonly contractWeekId: string
  readonly hubId: string
  readonly resourceId: string
  readonly rewardPerUnit: number
  readonly demandUnits: number
  readonly budgetCredits: number
  readonly activePlayerDays: number
}

/** A template's latest contract before a week, with the `opensAt` of its own week. */
export interface StoredPredecessorContract extends StoredContract {
  readonly weekOpensAt: number
}

/** One row of a contract's leaderboard. */
export interface LeaderboardEntry {
  /** 1 for the first row of the board. */
  readonly rank: number
  /** The contributor, or `null` when the player was deleted. */
  readonly playerId: string | null
  /** The contributor's display name, or `null` when the player was deleted. */
  readonly displayName: string | null
  readonly units: number
  /** Commit time of the player's latest delivery to the contract. */
  readonly reachedAt: number
}

/** One page of a contract's leaderboard. */
export interface LeaderboardPage {
  /** Number of rows of the whole board. */
  readonly totalContributors: number
  /** The rows of the page, in the board's order. */
  readonly entries: readonly LeaderboardEntry[]
}

/** Which rows of a leaderboard to read. */
export interface LeaderboardPageRequest {
  /** Rows to skip from the top, at least zero. */
  readonly offset: number
  /** Most rows to return, at least 1. */
  readonly limit: number
}

/** Reads and writes the contract state. */
export interface ContractRepository<TTx> {
  /**
   * Creates the `contract` ledger account of an issuing hub when it is missing, and changes nothing
   * that exists. The hub row must exist.
   *
   * @param tx Transaction of the caller.
   * @param hubId Config id of the issuing hub.
   * @returns `true` when this call created the account.
   */
  ensureContractAccount(tx: TTx, hubId: string): Promise<boolean>

  /**
   * Takes the cycler lock of a week (`withCyclerLock`, step 5 of the lock order of ADR-0003) and
   * holds it until the transaction ends.
   *
   * @param tx Transaction of the caller.
   * @param contractWeekId Week to lock.
   * @returns `true` when the week exists and is now locked.
   */
  lockWeek(tx: TTx, contractWeekId: string): Promise<boolean>

  /**
   * Reads the week that opens at an instant, without a lock.
   *
   * @param tx Transaction of the caller.
   * @param opensAt Monday at 00:00 UTC.
   * @returns The week, or `null` when it has no row.
   */
  findWeek(tx: TTx, opensAt: number): Promise<StoredContractWeek | null>

  /**
   * Reads the latest week that opened before an instant, without a lock: the predecessor week of
   * the week that opens at that instant.
   *
   * @param tx Transaction of the caller.
   * @param opensAt The `opensAt` of the later week.
   * @returns The week, or `null` when none opened before.
   */
  findLatestWeekBefore(tx: TTx, opensAt: number): Promise<StoredContractWeek | null>

  /**
   * Whether a week that opened after an instant has a row.
   *
   * @param tx Transaction of the caller.
   * @param opensAt The instant.
   * @returns `true` when such a week exists.
   */
  hasWeekAfter(tx: TTx, opensAt: number): Promise<boolean>

  /**
   * Inserts a week with `ON CONFLICT DO NOTHING` on the unique `opens_at`. When another transaction
   * is inserting the same week, the call waits for it and then inserts nothing.
   *
   * @param tx Transaction of the caller.
   * @param week The week and its path.
   * @returns The new row's id, or `null` when the week existed.
   */
  insertWeek(tx: TTx, week: NewContractWeek): Promise<string | null>

  /**
   * Inserts a contract, with no progress.
   *
   * @param tx Transaction that inserted the contract's week.
   * @param contract The contract's terms.
   * @returns The stored contract.
   */
  insertContract(tx: TTx, contract: NewContract): Promise<StoredContract>

  /**
   * Reads the predecessor of a template: its latest contract in a week that opened before an
   * instant, without a lock.
   *
   * @param tx Transaction of the caller.
   * @param template The issuing hub and the resource.
   * @param beforeOpensAt The `opensAt` of the week the next contract is for.
   * @returns The contract with its week's `opensAt`, or `null` for a template with none.
   */
  findPredecessorContract(
    tx: TTx,
    template: { readonly hubId: string; readonly resourceId: string },
    beforeOpensAt: number,
  ): Promise<StoredPredecessorContract | null>

  /**
   * Reads the contracts of a week, ordered by hub and resource, without a lock.
   *
   * @param tx Transaction of the caller.
   * @param contractWeekId The week.
   * @returns The contracts.
   */
  listContracts(tx: TTx, contractWeekId: string): Promise<StoredContract[]>

  /**
   * Reads one contract, without a lock.
   *
   * @param tx Transaction of the caller.
   * @param contractId The contract.
   * @returns The contract, or `null` when there is none with that id.
   */
  findContract(tx: TTx, contractId: string): Promise<StoredContract | null>

  /**
   * Reads one page of a contract's leaderboard, without a lock. The order is that of
   * `rankContributions` of the domain (ADR-0011, section 8): more units first, then the earlier
   * `reachedAt`, then the player id, with a deleted player's rows last among equals.
   *
   * @param tx Transaction of the caller.
   * @param contractId The contract.
   * @param page The rows to read.
   * @returns The page and the size of the whole board.
   */
  readLeaderboard(
    tx: TTx,
    contractId: string,
    page: LeaderboardPageRequest,
  ): Promise<LeaderboardPage>
}
