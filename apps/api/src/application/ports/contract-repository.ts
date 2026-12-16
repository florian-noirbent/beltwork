import type { CyclerPath } from '@beltwork/domain'

/**
 * Port of the contract state (ADR-0011, sections 1, 2, 8 and 10): the contract weeks with the path
 * of their cycler, the contracts of each week, their contributions, and the `contract` ledger
 * account of each issuing hub. The Drizzle adapter is `infra/contract.repository.ts`.
 *
 * Every method runs inside a transaction that the caller opened (`Transactions`). `TTx` is the
 * adapter's transaction handle. A method that inserts the rows of a week is called only while the
 * transaction holds the cycler lock of that week's predecessor (`lockWeek`), as `ensureContractWeek`
 * does, and a method that writes the progress or the contributions of a week's contracts only while
 * it holds the cycler lock of that week, as the delivery commit does. The reads take no lock. Rows
 * are never deleted.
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

/** A contract that one player delivered to, with the close of its week and the size of its board. */
export interface DeliveredContract {
  readonly contract: StoredContract
  /** The `closesAt` of the contract's week. */
  readonly closesAt: number
  /** Number of rows of the contract's leaderboard, at least 1: the player's own. */
  readonly totalContributors: number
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

/** What one player has delivered to one contract, and where that ranks them. */
export interface StoredContribution {
  /** The player's row in the board's order, 1 for the first. */
  readonly rank: number
  readonly units: number
  /** Commit time of the player's latest delivery to the contract. */
  readonly reachedAt: number
}

/** The progress a delivery commit writes to one contract, under the cycler lock of its week. */
export interface ContractDelivery {
  readonly contractId: string
  /** `committed_units` read under the lock, which the update checks again. */
  readonly committedBefore: number
  /** `committed_units` after the delivery, at most the demand. */
  readonly committedAfter: number
  /** The commit time when the delivery reaches the demand, else `null`. */
  readonly filledAt: number | null
}

/** One player's delivery to one contract, added to their contribution. */
export interface NewContribution {
  readonly contractId: string
  readonly playerId: string
  /** Units delivered by this commit, at least 1. */
  readonly units: number
  /** The commit time, which becomes the contribution's `reachedAt`. */
  readonly reachedAt: number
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
   * Reads a week by its id, without a lock.
   *
   * @param tx Transaction of the caller.
   * @param contractWeekId The week.
   * @returns The week, or `null` when it has no row.
   */
  findWeekById(tx: TTx, contractWeekId: string): Promise<StoredContractWeek | null>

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
   * Reads several contracts, without a lock. Under the cycler lock of their week, the progress read
   * is the latest committed: the read is a statement that starts after the lock was granted.
   *
   * @param tx Transaction of the caller.
   * @param contractIds The contracts, in any order; an id may repeat.
   * @returns The contracts that exist, by id.
   */
  findContracts(tx: TTx, contractIds: readonly string[]): Promise<Map<string, StoredContract>>

  /**
   * Writes the progress of a delivery to a contract: `committed_units` and, when the delivery
   * reaches the demand, `filled_at`. The caller holds the cycler lock of the contract's week.
   *
   * @param tx Transaction of the caller.
   * @param delivery The contract, its progress before and after, and the fill time.
   * @throws Error when the contract's progress is no longer `committedBefore`, which only a write
   *   without the cycler lock could cause.
   */
  recordDelivery(tx: TTx, delivery: ContractDelivery): Promise<void>

  /**
   * Adds a delivery to the player's contribution to a contract, creating it on the player's first
   * delivery, and moves its `reachedAt` to the commit time. The caller holds the cycler lock of the
   * contract's week.
   *
   * @param tx Transaction of the caller.
   * @param contribution The contract, the player, the units and the commit time.
   */
  addContribution(tx: TTx, contribution: NewContribution): Promise<void>

  /**
   * Reads one player's contribution to a contract and its rank on the board, without a lock.
   *
   * @param tx Transaction of the caller.
   * @param contractId The contract.
   * @param playerId The player.
   * @returns The contribution, or `null` when the player has delivered nothing to the contract.
   */
  findContribution(
    tx: TTx,
    contractId: string,
    playerId: string,
  ): Promise<StoredContribution | null>

  /**
   * Lists the contracts that a player delivered to and whose week closed in a range, without a
   * lock, in the order of the close, then of the issuing hub and the resource. The weeks have
   * closed, so the rows are final.
   *
   * @param tx Transaction of the caller.
   * @param playerId The player.
   * @param range The closes to include: after `after` and at or before `until`.
   * @returns The contracts, with their week's close and the size of their board.
   */
  listDeliveredContractsClosedIn(
    tx: TTx,
    playerId: string,
    range: { readonly after: number; readonly until: number },
  ): Promise<DeliveredContract[]>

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
