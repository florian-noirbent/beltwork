import type { NetWorth, NetWorthHoldings } from '@beltwork/domain'

/** See ADR-0012, section 4. */
export interface StationNetWorthRow {
  readonly stationId: string
  readonly playerId: string
  readonly netWorth: NetWorth
  /** The `lastSimulatedAt` of the state that was counted. */
  readonly updatedAt: number
}

/**
 * Writes the stored net worth of stations, under the station lock. Only the recount of the
 * bootstrap writes without it ({@link StationNetWorthRecount}).
 */
export interface StationNetWorths<TTx> {
  save(tx: TTx, rows: readonly StationNetWorthRow[]): Promise<void>
}

export interface StoredStationHoldings {
  readonly stationId: string
  readonly playerId: string
  readonly lastSimulatedAt: number
  /** Balances are zero for a player who has no account. */
  readonly holdings: NetWorthHoldings
}

export interface LockedNetWorthBatch {
  /** In ascending id. A station deleted meanwhile is absent. */
  readonly stationIds: readonly string[]
  /** `null` when no station is left. */
  readonly lastStationId: string | null
}

/**
 * The recount of every stored net worth (ADR-0012, section 6). It takes no station lock: it locks
 * the `station_net_worth` rows of a batch and reads the stations only after that. A settle writes
 * its row at the end of its transaction, so the row ends with the value of the last committed state
 * either way.
 */
export interface StationNetWorthRecount<TTx> {
  /**
   * In a new `READ COMMITTED` transaction, so each statement after the lock sees every earlier
   * commit.
   */
  run<T>(work: (tx: TTx) => Promise<T>): Promise<T>

  /**
   * Creates the missing rows with zero values, then locks the rows of the batch. A key share lock
   * on the stations keeps a deleted one from failing the insert.
   */
  lockNextBatch(tx: TTx, afterStationId: string | null, limit: number): Promise<LockedNetWorthBatch>

  /**
   * Counts the reputation of the locked rows again from the contributions, their bonuses
   * (ADR-0022) and the help crates sent (ADR-0023), in one statement.
   */
  recountReputations(tx: TTx, stationIds: readonly string[]): Promise<void>

  /** Four statements, whatever the number of stations. */
  readHoldings(tx: TTx, stationIds: readonly string[]): Promise<StoredStationHoldings[]>
}

export interface StoredNetWorthStanding extends NetWorth {
  /** The net worth and the reputation, which the board ranks. */
  readonly score: number
  readonly marsReputation: number
  readonly moonReputation: number
  readonly beltReputation: number
  readonly reputationScore: number
  readonly playerId: string
  readonly displayName: string
  /** `null` while the station is hidden from the map. */
  readonly stationId: string | null
}

export type RankedNetWorthStanding = StoredNetWorthStanding & { readonly rank: number }

export interface NetWorthBoardRequest {
  readonly playerId: string
  /** Also read the row of this station. */
  readonly focusStationId: string | null
  readonly topSize: number
  /** Decides which stations are hidden. */
  readonly at: Date
}

export interface StoredNetWorthBoard {
  readonly playerCount: number
  /** The larger score first, then by player id. */
  readonly top: readonly StoredNetWorthStanding[]
  /** `null` when the caller has no row. */
  readonly own: RankedNetWorthStanding | null
  /** `null` when no station is asked for, or it is hidden or has no row. */
  readonly focus: RankedNetWorthStanding | null
}

export interface NetWorthBoardReader {
  /** In one `REPEATABLE READ` transaction, so everything comes from one snapshot. */
  read(request: NetWorthBoardRequest): Promise<StoredNetWorthBoard>
}
