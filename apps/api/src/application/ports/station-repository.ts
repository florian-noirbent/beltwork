import type { StationState } from '@beltwork/domain'

/**
 * The station aggregate, for steps 2 and 5 of the settle sequence (ADR-0003). Every method runs in
 * the caller's transaction. A state that will be saved must be loaded under the station lock, in
 * the same transaction as the save.
 */
export interface StationRepository<TTx> {
  /** Without a lock: the station of a player never changes. */
  findStationIdOfPlayer(tx: TTx, playerId: string): Promise<string | null>

  /** Without a lock of its own. */
  load(tx: TTx, stationId: string): Promise<StationState | null>

  /**
   * Writes only the rows that differ between two states of one station. A change of the balances is
   * posted to the ledger, and must be a transit release or the commit of a new trip. The caller of
   * a hub trip holds the hub lock.
   *
   * It trusts `loaded`: nothing else may write the station's rows in this transaction between the
   * `load` and the `save`.
   */
  save(tx: TTx, loaded: StationState, next: StationState): Promise<void>
}
