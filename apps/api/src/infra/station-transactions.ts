import type { StationTransactions } from '../application/ports/station-transactions.js'
import type { Database, Tx } from '../db/client.js'
import { withStationLock } from '../db/row-locks.js'

/**
 * `StationTransactions` over a Drizzle client: `run` is `db.transaction`, and `lockStation` is
 * `withStationLock`, the one way to take the station lock (ADR-0003, section 4).
 */
export class DrizzleStationTransactions implements StationTransactions<Tx> {
  /**
   * @param db Client whose transactions `run` opens.
   */
  constructor(private readonly db: Database) {}

  run<T>(work: (tx: Tx) => Promise<T>): Promise<T> {
    return this.db.transaction(work)
  }

  lockStation(tx: Tx, stationId: string): Promise<boolean> {
    return withStationLock(tx, stationId)
  }
}
