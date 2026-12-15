import type { Transactions } from '../application/ports/transactions.js'
import type { Database, Tx } from '../db/client.js'

/** `Transactions` over a Drizzle client: `run` is `db.transaction`. */
export class DrizzleTransactions implements Transactions<Tx> {
  /**
   * @param db Client whose transactions `run` opens.
   */
  constructor(private readonly db: Database) {}

  run<T>(work: (tx: Tx) => Promise<T>): Promise<T> {
    return this.db.transaction(work)
  }
}
