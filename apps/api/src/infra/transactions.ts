import type { Transactions } from '../application/ports/transactions.js'
import type { Database, Tx } from '../db/client.js'

export class DrizzleTransactions implements Transactions<Tx> {
  constructor(private readonly db: Database) {}

  run<T>(work: (tx: Tx) => Promise<T>): Promise<T> {
    return this.db.transaction(work)
  }
}
