import type { Point, TradeTrip } from '@beltwork/domain'

/**
 * Reads of trips that are not the station aggregate. Every method runs in the caller's transaction
 * and takes no lock.
 */

export interface TradingStation {
  readonly stationId: string
  readonly position: Point
  /** As stored: zero without one or while its construction runs. */
  readonly tradeDockLevel: number
  readonly vipUntil: number | null
}

export interface TradeTripQueries<TTx> {
  findTradingStation(
    tx: TTx,
    playerId: string,
    tradeDockType: string,
  ): Promise<TradingStation | null>

  /**
   * The trips that are not completed and the `recentCompleted` latest completed ones, newest launch
   * first, to hubs and to the cycler.
   */
  listTrips(tx: TTx, stationId: string, recentCompleted: number): Promise<TradeTrip[]>
}
