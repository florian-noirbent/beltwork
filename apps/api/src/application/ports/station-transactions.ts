/**
 * Port through which application code opens a database transaction and takes the station lock in
 * it: step 1 of the settle sequence of ADR-0003. The Drizzle adapter is
 * `infra/station-transactions.ts`.
 *
 * `TTx` is the adapter's transaction handle, the same one the other station ports take.
 */
export interface StationTransactions<TTx> {
  /**
   * Runs `work` in a new transaction. The transaction commits when `work` resolves and rolls back
   * when it throws, and the error is thrown again to the caller. Every lock taken in it is
   * released at the end.
   *
   * @param work What to do in the transaction.
   * @returns What `work` returned.
   */
  run<T>(work: (tx: TTx) => Promise<T>): Promise<T>

  /**
   * Takes the station lock (ADR-0003, section 4) in `tx` and holds it until the transaction ends.
   * It must be the first lock of the transaction. Taking it again in a transaction that holds it
   * already, as the event processor does before a station-scoped handler, waits for nothing.
   *
   * @param tx Transaction of the caller.
   * @param stationId Station to lock.
   * @returns `true` when the station exists and is now locked, `false` when there is no such
   *   station.
   */
  lockStation(tx: TTx, stationId: string): Promise<boolean>
}
