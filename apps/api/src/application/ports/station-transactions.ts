/**
 * Opens a transaction and takes the station lock in it: step 1 of the settle sequence (ADR-0003).
 */
export interface StationTransactions<TTx> {
  /** Commits when `work` resolves and rolls back when it throws. */
  run<T>(work: (tx: TTx) => Promise<T>): Promise<T>

  /**
   * The first lock of the transaction (ADR-0003, section 4), held until it ends. Taking it again
   * waits for nothing.
   */
  lockStation(tx: TTx, stationId: string): Promise<boolean>
}
