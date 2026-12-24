/** For a transaction that is not about one station (`StationTransactions`). */
export interface Transactions<TTx> {
  /** Commits when `work` resolves and rolls back when it throws. */
  run<T>(work: (tx: TTx) => Promise<T>): Promise<T>
}
