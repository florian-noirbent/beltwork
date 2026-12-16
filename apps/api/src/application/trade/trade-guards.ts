import { buyWindowStart, type MarketGuardRules, type TripGuards } from '@beltwork/domain'
import type { TradeTripQueries } from '../ports/trade-trips.js'

/**
 * The market guards of a player at one hub (ADR-0013), as the quote and the commit pass them to
 * `quoteTrip`: the caps of `market_guards` and what the player's station bought of each commodity
 * at this hub within the buy window that ends at the instant of the request. The purchases are read
 * from the station's own trip lines, which are station-owned rows, so the read needs no lock of its
 * own: under the station lock of a commit no other transaction can add a trip to the station.
 *
 * @param tradeTrips The read of the purchases.
 * @param tx Transaction of the caller.
 * @param rules The guard rules of the config.
 * @param request The station, the hub and the instant of the quote or commit, in milliseconds.
 * @returns The guards of the trip.
 */
export async function readTripGuards<TTx>(
  tradeTrips: Pick<TradeTripQueries<TTx>, 'purchasedUnitsSince'>,
  tx: TTx,
  rules: MarketGuardRules,
  request: { readonly stationId: string; readonly hubId: string; readonly at: number },
): Promise<TripGuards> {
  const launchedAfter = new Date(buyWindowStart(request.at, rules))
  return {
    rules,
    boughtInWindow: await tradeTrips.purchasedUnitsSince(
      tx,
      request.stationId,
      request.hubId,
      launchedAfter,
    ),
  }
}
