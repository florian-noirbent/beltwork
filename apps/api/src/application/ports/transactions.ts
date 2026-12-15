/**
 * Port through which application code opens a database transaction that is not about one station:
 * the hub state (`application/hub`) runs on it. A station's transaction is opened with
 * `StationTransactions`, which also takes the station lock. The Drizzle adapter is
 * `infra/transactions.ts`.
 *
 * `TTx` is the adapter's transaction handle, the same one the repositories take.
 */
export interface Transactions<TTx> {
  /**
   * Runs `work` in a new transaction. The transaction commits when `work` resolves and rolls back
   * when it throws, and the error is thrown again to the caller. Every lock taken in it is
   * released at the end.
   *
   * @param work What to do in the transaction.
   * @returns What `work` returned.
   */
  run<T>(work: (tx: TTx) => Promise<T>): Promise<T>
}
