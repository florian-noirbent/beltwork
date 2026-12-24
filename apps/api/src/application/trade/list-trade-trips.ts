import type { TradeTripsResponse } from '@beltwork/contracts'
import type { TradeTripQueries } from '../ports/trade-trips.js'
import { settleStationOfPlayer, type SettleStationDeps } from '../settle-station.js'
import { TradeError } from './trade-errors.js'
import { toFreighterTripResponse } from './trade-responses.js'

/** Bounds the response of `GET /v1/trade/trips`. */
const RECENT_COMPLETED_TRADE_TRIPS = 20

type ListTradeTripsDeps<TTx> = SettleStationDeps<TTx> & {
  readonly tradeTrips: TradeTripQueries<TTx>
}

/**
 * Settles the station first, so every trip is in its phase. The trips are read under the station
 * lock.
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
