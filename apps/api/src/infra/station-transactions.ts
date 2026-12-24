import type { StationTransactions } from '../application/ports/station-transactions.js'
import type { Database, Tx } from '../db/client.js'
import { withStationLock } from '../db/row-locks.js'

export class DrizzleStationTransactions implements StationTransactions<Tx> {
  constructor(private readonly db: Database) {}

  run<T>(work: (tx: Tx) => Promise<T>): Promise<T> {
    return this.db.transaction(work)
  }

  lockStation(tx: Tx, stationId: string): Promise<boolean> {
    return withStationLock(tx, stationId)
  }
}
