import type { HubTradeTrip, Point } from '@beltwork/domain'

/**
 * Port of the reads of trade trips that are not the station aggregate: what a quote needs to know
 * of the player's station, and the trips a player sees. The station aggregate itself loads and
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
   * Lists the trips of a station to hubs that are not completed, and its `recentCompleted`
   * completed trips to hubs that launched last, newest launch first (then by id). Delivery trips
   * to the cycler are not listed: `GET /v1/trade/trips` shows trips to hubs only.
   *
   * @param tx Transaction of the caller. Read after a settle, under the station lock, the phases
   *   are those of the settle instant.
   * @param stationId The station.
   * @param recentCompleted How many completed trips to add, at least zero.
   * @returns The trips with their lines, each line list ordered by resource id.
   */
  listTrips(tx: TTx, stationId: string, recentCompleted: number): Promise<HubTradeTrip[]>
}
