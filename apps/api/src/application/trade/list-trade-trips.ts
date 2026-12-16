import type { TradeTripsResponse } from '@beltwork/contracts'
import type { TradeTripQueries } from '../ports/trade-trips.js'
import { settleStationOfPlayer, type SettleStationDeps } from '../settle-station.js'
import { TradeError } from './trade-errors.js'
import { toFreighterTripResponse } from './trade-responses.js'

/**
 * How many completed trips `GET /v1/trade/trips` adds to the active ones: the latest launched. It
 * bounds the response; older trips stay in the database and in the journal.
 */
export const RECENT_COMPLETED_TRADE_TRIPS = 20

/** What `listTradeTripsForPlayer` needs: the settle ports and the trip reads. */
export type ListTradeTripsDeps<TTx> = SettleStationDeps<TTx> & {
  readonly tradeTrips: TradeTripQueries<TTx>
}

/**
 * `GET /v1/trade/trips`: the player's active trips and the {@link RECENT_COMPLETED_TRADE_TRIPS}
 * completed ones launched last, newest launch first, to hubs and to the cycler alike: a delivery
 * trip takes a freighter as a trip to a hub does, so a client counts the freighters away from this
 * list. Like `GET /v1/station`, the read is a settle with no command (ADR-0003), so every trip that
 * arrived or returned by the clock time is in its phase, its proceeds or reward in the wallet and
 * its goods in the inventory. The trips are read in the settle's transaction, under the station
 * lock, which covers them.
 *
 * @param deps Settle ports and the trip reads.
 * @param input The player and the clock time of the request.
 * @returns The trips.
 * @throws TradeError `station_not_found` when the player has no station.
 */
export async function listTradeTripsForPlayer<TTx>(
  deps: ListTradeTripsDeps<TTx>,
  input: { readonly playerId: string; readonly effectiveAt: number },
): Promise<TradeTripsResponse> {
  const trips = await settleStationOfPlayer(
    deps,
    { playerId: input.playerId, effectiveAt: input.effectiveAt, trigger: 'read' },
    (tx, settled) => deps.tradeTrips.listTrips(tx, settled.state.id, RECENT_COMPLETED_TRADE_TRIPS),
  )
  if (trips === null) {
    throw new TradeError('station_not_found')
  }
  return { trips: trips.map(toFreighterTripResponse) }
}
