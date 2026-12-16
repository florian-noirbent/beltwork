import type { StationState } from '@beltwork/domain'

/**
 * Port through which application code reads and writes the station aggregate (`StationState` of
 * `@beltwork/domain`): steps 2 and 5 of the settle sequence of ADR-0003. The Drizzle adapter is
 * `infra/station.repository.ts`.
 *
 * Every method runs inside a transaction that the caller opened. `TTx` is the adapter's
 * transaction handle: application code passes it along and never looks inside it, so it does not
 * depend on Drizzle.
 *
 * A state that will be saved must be loaded under the station lock (`withStationLock`), in the
 * same transaction as the save, because the lock covers every row the aggregate is read from.
 */
export interface StationRepository<TTx> {
  /**
   * Finds the station of a player. It takes no lock: the station of a player never changes.
   *
   * @param tx Transaction of the caller.
   * @param playerId Player.
   * @returns The station id, or `null` when the player has no station.
   */
  findStationIdOfPlayer(tx: TTx, playerId: string): Promise<string | null>

  /**
   * Reads the station aggregate. It takes no lock of its own.
   *
   * @param tx Transaction of the caller, holding the station lock when the state will be saved.
   * @param stationId Station to read.
   * @returns The state, buildings in ascending slot order, or `null` when there is no such
   *   station.
   * @throws DomainError `invalid_station_state` when the stored rows break an invariant of the
   *   aggregate.
   */
  load(tx: TTx, stationId: string): Promise<StationState | null>

  /**
   * Writes the difference between two states of one station: only the rows whose values changed
   * are inserted, updated or deleted, and nothing is written when the states are equal. The
   * balances are ledger accounts, so a change of them is posted to the ledger. It accepts two:
   * the release of the credits a trip left in transit, dated at the trip's arrival, and the commit
   * of a trip that `next` adds, whose rows it inserts and whose ledger transaction it posts, dated
   * at the trip's launch. For a trip to a hub (`commitTradeTrip`) that transaction writes the hub's
   * account, so a caller that adds one holds the lock of its hub (`HubRepository.lockHub`). For a
   * delivery trip to the cycler it pays each line's reward from the contract account of the
   * contract's issuer (ADR-0011, sections 7 and 10).
   *
   * It trusts `loaded` and does not read the rows again. So between the `load` and the `save`,
   * nothing else may write the station's rows in this transaction: a row written directly in
   * between would be overwritten, or kept although `next` no longer has it.
   *
   * @param tx Transaction of the caller, holding the station lock since `loaded` was read.
   * @param loaded The state as `load` returned it in this transaction.
   * @param next The state to store, derived from `loaded` by domain rules.
   * @throws DomainError `invalid_station_state` when `next` breaks an invariant of the aggregate.
   * @throws Error when `next` is not a later state of the same station: another id, owner or
   *   position, a `lastSimulatedAt` earlier than the loaded one, a trade trip dropped, changed
   *   after its commit or moved back a phase, a trip added that is not `outbound` or not launched
   *   at `next.lastSimulatedAt`, or balances that its trade trips' releases and commits do not
   *   explain.
   */
  save(tx: TTx, loaded: StationState, next: StationState): Promise<void>
}
