import type { CyclerPath } from '@beltwork/domain'
import type { ReputationGain } from './player-reputations.js'

/**
 * The contract state (ADR-0011). Every method runs in the caller's transaction, and the reads take
 * no lock. The rows of a week are inserted only under the cycler lock of its predecessor, and its
 * progress and contributions are written only under its own cycler lock. Rows are never deleted.
 * Instants are epoch milliseconds.
 */

export interface StoredContractWeek {
  readonly id: string
  readonly opensAt: number
  readonly closesAt: number
  /** Fixed when the row was created. */
  readonly path: CyclerPath
}

export interface NewContractWeek {
  readonly opensAt: number
  readonly closesAt: number
  readonly path: CyclerPath
}

export interface StoredContract {
  readonly id: string
  readonly contractWeekId: string
  readonly hubId: string
  readonly resourceId: string
  readonly rewardPerUnit: number
  readonly demandUnits: number
  readonly budgetCredits: number
  readonly activePlayerDays: number
  readonly committedUnits: number
  /** `null` until a delivery reaches the demand. */
  readonly filledAt: number | null
}

/** Its progress starts at zero. */
export interface NewContract {
  readonly contractWeekId: string
  readonly hubId: string
  readonly resourceId: string
  readonly rewardPerUnit: number
  readonly demandUnits: number
  readonly budgetCredits: number
  readonly activePlayerDays: number
}

/** A template's latest contract before a week. */
export interface StoredPredecessorContract extends StoredContract {
  readonly weekOpensAt: number
}

export interface DeliveredContract {
  readonly contract: StoredContract
  readonly closesAt: number
  /** At least 1: the player's own. */
  readonly totalContributors: number
}

export interface LeaderboardEntry {
  /** From 1. */
  readonly rank: number
  /** `null` when the player was deleted. */
  readonly playerId: string | null
  /** `null` when the player was deleted. */
  readonly displayName: string | null
  readonly units: number
  /** The player's latest delivery to the contract. */
  readonly reachedAt: number
  /** Zero until the next week is created. */
  readonly reputationBonus: number
}

export interface LeaderboardPage {
  /** Of the whole board. */
  readonly totalContributors: number
  readonly entries: readonly LeaderboardEntry[]
}

export interface StoredContribution {
  /** From 1. */
  readonly rank: number
  readonly units: number
  /** The player's latest delivery to the contract. */
  readonly reachedAt: number
  /** Zero until the next week is created. */
  readonly reputationBonus: number
}

export interface ContractDelivery {
  readonly contractId: string
  /** Read under the lock. The update checks it again. */
  readonly committedBefore: number
  readonly committedAfter: number
  /** Set when the delivery reaches the demand. */
  readonly filledAt: number | null
}

/** Added to the player's contribution. */
export interface NewContribution {
  readonly contractId: string
  readonly playerId: string
  readonly units: number
  /** The commit time. */
  readonly reachedAt: number
}

export interface LeaderboardPageRequest {
  readonly offset: number
  readonly limit: number
}

export interface ContractRepository<TTx> {
  /** Changes nothing that exists. The hub row must exist. */
  ensureContractAccount(tx: TTx, hubId: string): Promise<boolean>

  /** Step 5 of the lock order of ADR-0003, held until the transaction ends. */
  lockWeek(tx: TTx, contractWeekId: string): Promise<boolean>

  findWeek(tx: TTx, opensAt: number): Promise<StoredContractWeek | null>

  findWeekById(tx: TTx, contractWeekId: string): Promise<StoredContractWeek | null>

  findLatestWeekBefore(tx: TTx, opensAt: number): Promise<StoredContractWeek | null>

  hasWeekAfter(tx: TTx, opensAt: number): Promise<boolean>

  /**
   * `ON CONFLICT DO NOTHING` on `opens_at`. The call waits for another transaction that inserts the
   * same week, and then inserts nothing.
   */
  insertWeek(tx: TTx, week: NewContractWeek): Promise<string | null>

  insertContract(tx: TTx, contract: NewContract): Promise<StoredContract>

  findPredecessorContract(
    tx: TTx,
    template: { readonly hubId: string; readonly resourceId: string },
    beforeOpensAt: number,
  ): Promise<StoredPredecessorContract | null>

  /** Ordered by hub and resource. */
  listContracts(tx: TTx, contractWeekId: string): Promise<StoredContract[]>

  findContract(tx: TTx, contractId: string): Promise<StoredContract | null>

  /** Under the cycler lock of their week, the progress read is the latest committed. */
  findContracts(tx: TTx, contractIds: readonly string[]): Promise<Map<string, StoredContract>>

  recordDelivery(tx: TTx, delivery: ContractDelivery): Promise<void>

  /**
   * Creates the contribution on the player's first delivery, and moves its `reachedAt` to the
   * commit time.
   */
  addContribution(tx: TTx, contribution: NewContribution): Promise<void>

  /** On the contributions of players who still exist. */
  recordReputationBonuses(
    tx: TTx,
    contractId: string,
    bonuses: readonly ReputationGain[],
  ): Promise<void>

  /** With its rank on the board. */
  findContribution(
    tx: TTx,
    contractId: string,
    playerId: string,
  ): Promise<StoredContribution | null>

  /**
   * In the order of the close, then of the hub and the resource. The weeks have closed, so the rows
   * are final.
   */
  listDeliveredContractsClosedIn(
    tx: TTx,
    playerId: string,
    range: { readonly after: number; readonly until: number },
  ): Promise<DeliveredContract[]>

  /**
   * In the order of `rankContributions` (ADR-0011, section 8), with a deleted player's rows last
   * among equals.
   */
  readLeaderboard(
    tx: TTx,
    contractId: string,
    page: LeaderboardPageRequest,
  ): Promise<LeaderboardPage>
}
