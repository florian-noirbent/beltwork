import type { NetWorth, NetWorthHoldings } from '@beltwork/domain'

/** The stored net worth of one station (`station_net_worth`, ADR-0012, section 4). */
export interface StationNetWorthRow {
  readonly stationId: string
  /** The station's player. */
  readonly playerId: string
  /** The net worth and its four parts, as `netWorthCalculator` counted them. */
  readonly netWorth: NetWorth
  /**
   * The instant of the station state the row counts, in whole milliseconds since the Unix epoch:
   * the station's `lastSimulatedAt` when the row was counted (`updated_at`).
   */
  readonly updatedAt: number
}

/**
 * Port that writes the stored net worth of stations (ADR-0012, section 4). The Drizzle adapter is
 * `infra/station-net-worths.ts`.
 *
 * The row of a station is a row of the station: a transaction writes it while it holds the station
 * lock (ADR-0003, section 4), at the end of the settle or of the creation of the station. The one
 * writer without the station lock is the recount of the world bootstrap
 * ({@link StationNetWorthRecount}), which locks the rows themselves instead.
 */
export interface StationNetWorths<TTx> {
  /**
   * Inserts each row, or replaces the stored row of its station.
   *
   * @param tx Transaction of the caller, holding the lock of each station or of its stored row.
   * @param rows The rows, at most one per station.
   */
  save(tx: TTx, rows: readonly StationNetWorthRow[]): Promise<void>
}

/** What one station holds, as its stored rows say, with the instant of that state. */
export interface StoredStationHoldings {
  readonly stationId: string
  readonly playerId: string
  /** The station's `lastSimulatedAt`, in whole milliseconds since the Unix epoch. */
  readonly lastSimulatedAt: number
  /**
   * The balances of the player's wallet and transit account (zero for a player created before the
   * ledger, who has none), the inventory, the goods bought at a hub on every trip that is not
   * completed, and the buildings with their status.
   */
  readonly holdings: NetWorthHoldings
}

/** One batch of the recount: the stations whose rows the transaction now holds. */
export interface LockedNetWorthBatch {
  /** The stations whose rows are locked, in ascending id. A station deleted meanwhile is absent. */
  readonly stationIds: readonly string[]
  /**
   * The last station id of the batch, from which the next batch starts, or `null` when no station
   * comes after `afterStationId`.
   */
  readonly lastStationId: string | null
}

/**
 * Port of the recount of every stored net worth from the stored rows of its station, a step of the
 * world bootstrap (ADR-0012, section 6). It settles no station. The Drizzle adapter is
 * `infra/station-net-worth-recount.ts`.
 *
 * The recount takes no station lock: it locks the rows of `station_net_worth` of a batch instead,
 * and reads the station rows only after it holds them. A settle writes the row of its station at
 * the end of its transaction, so either the settle wrote its row first and the recount waits for
 * its commit and then reads what it saved, or the recount holds the row first and the settle waits
 * to write its own value over the recount's. Either way the row ends with the value of the last
 * committed state of the station. The deletion of a player, which deletes the station and its row,
 * takes the station row for deletion first, so it queues behind a batch or ahead of it (ADR-0012,
 * section 6).
 */
export interface StationNetWorthRecount<TTx> {
  /**
   * Runs `work` in a new `READ COMMITTED` transaction, so each statement after the lock sees every
   * commit that came before it. The transaction commits when `work` resolves and rolls back when it
   * throws.
   *
   * @param work What to do in the transaction.
   * @returns What `work` returned.
   */
  run<T>(work: (tx: TTx) => Promise<T>): Promise<T>

  /**
   * Takes the next batch of stations in ascending id after `afterStationId`: creates the missing
   * rows of `station_net_worth` for them (with zero values, which the same transaction replaces),
   * and locks the rows of the batch. It holds the stations with a key share lock while it creates
   * their rows, so a station deleted meanwhile is skipped instead of failing the insert. That lock
   * does not conflict with the station lock.
   *
   * @param tx Transaction of the caller, which must hold no other lock.
   * @param afterStationId The last station of the previous batch, or `null` for the first.
   * @param limit Most stations in the batch, at least 1.
   * @returns The locked stations and where the next batch starts.
   */
  lockNextBatch(tx: TTx, afterStationId: string | null, limit: number): Promise<LockedNetWorthBatch>

  /**
   * Reads what each station holds from its stored rows, in four statements whatever the number of
   * stations.
   *
   * @param tx Transaction of the caller, holding the rows of `station_net_worth` of the stations.
   * @param stationIds The stations.
   * @returns One entry per station that exists, in no particular order.
   */
  readHoldings(tx: TTx, stationIds: readonly string[]): Promise<StoredStationHoldings[]>
}

/** One player on the stored board, with the parts of their net worth. */
export interface StoredNetWorthStanding extends NetWorth {
  readonly playerId: string
  readonly displayName: string
}

/** The part of the board one request reads, from one snapshot. */
export interface StoredNetWorthBoard {
  /** The number of rows of the board: every player whose station has a stored net worth. */
  readonly playerCount: number
  /** The first rows of the board, the larger net worth first, then by player id. */
  readonly top: readonly StoredNetWorthStanding[]
  /**
   * The caller's row with their rank, one more than the number of rows with a larger net worth, or
   * `null` when the caller has no row.
   */
  readonly own: (StoredNetWorthStanding & { readonly rank: number }) | null
}

/**
 * Port of the read of the net worth leaderboard from the stored rows (ADR-0012, section 4). The
 * Drizzle adapter is `infra/net-worth-board.ts`. It takes no lock and writes nothing.
 */
export interface NetWorthBoardReader {
  /**
   * Reads the top of the board, the caller's row with their rank, and the number of rows, in one
   * read-only `REPEATABLE READ` transaction, so all three come from one snapshot.
   *
   * @param playerId The caller.
   * @param topSize Most rows of the top, at least 1.
   * @returns The board.
   */
  read(playerId: string, topSize: number): Promise<StoredNetWorthBoard>
}
