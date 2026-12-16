import type { Point, TradeTrip } from '@beltwork/domain'

/**
 * Port of the reads of trips that are not the station aggregate: what a quote needs to know of the
 * player's station, the trips a player sees, to hubs and to the cycler, and the purchases that count
 * against the player's buy cap. The station aggregate itself loads and
 * saves the active trips (`StationRepository`). The Drizzle adapter is
 * `infra/trade-trip-queries.ts`.
 *
 * Every method runs inside a transaction that the caller opened, and takes no lock. `TTx` is the
 * adapter's transaction handle, which application code passes along without looking inside.
 */

/** What a quote reads of the player's station. */
export interface TradingStation {
  readonly stationId: string
  /** Position on the map, which never changes. */
  readonly position: Point
  /**
   * Level of the station's Trade Dock as stored: zero without one or while its construction runs
   * (`stationTradeDockLevel`). The level of an upgrade that finished after the station's last
   * settle counts from that settle on.
   */
  readonly tradeDockLevel: number
}

/** Reads trade trips and the station facts of a quote. */
export interface TradeTripQueries<TTx> {
  /**
   * Reads the station of a player and the stored level of one building type, its Trade Dock, in
   * one statement.
   *
   * @param tx Transaction of the caller.
   * @param playerId The player.
   * @param tradeDockType Building id of the Trade Dock (`TradeDockRules.buildingType`).
   * @returns The station, or `null` when the player has none.
   */
  findTradingStation(
    tx: TTx,
    playerId: string,
    tradeDockType: string,
  ): Promise<TradingStation | null>

  /**
   * Lists the trips of a station that are not completed, and its `recentCompleted` completed trips
   * that launched last, newest launch first (then by id), to hubs and to the cycler alike.
   *
   * @param tx Transaction of the caller. Read after a settle, under the station lock, the phases
   *   are those of the settle instant.
   * @param stationId The station.
   * @param recentCompleted How many completed trips to add, at least zero.
   * @returns The trips with their lines, each line list ordered by resource id.
   */
  listTrips(tx: TTx, stationId: string, recentCompleted: number): Promise<TradeTrip[]>

  /**
   * Sums, by commodity, the units that a station bought at one hub on the trips it launched after
   * an instant: the purchases that count against the player's buy cap (ADR-0013). Every trip of the
   * station counts, whatever its phase, since a trip is never deleted (D20).
   *
   * @param tx Transaction of the caller. The trips are station-owned, so under the station lock no
   *   other transaction adds one while the caller reads them.
   * @param stationId The station.
   * @param hubId The hub.
   * @param launchedAfter The start of the buy window, exclusive (`buyWindowStart`).
   * @returns Units by resource id; a commodity bought in no such trip is absent.
   */
  purchasedUnitsSince(
    tx: TTx,
    stationId: string,
    hubId: string,
    launchedAfter: Date,
  ): Promise<Map<string, number>>
}
