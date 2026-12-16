import { maxActiveFreighters, type TradeDockRules } from '../../hub/trade-dock.js'
import { isTradeTripActive, type StationState } from '../state.js'

/**
 * The freighter check that every trip of a station runs, to a hub (`tradeTripStationRefusal`) and
 * to the cycler (`deliveryTripStationRefusal`): both kinds of trip use a freighter of the Trade
 * Dock (ADR-0009, section 5, and ADR-0011, section 7).
 */

/** Every freighter of the dock is on a trip: the refusal `no_free_freighter`. */
export interface NoFreeFreighter {
  readonly code: 'no_free_freighter'
  /** The freighters the dock can have in flight at its level. */
  readonly maxActiveFreighters: number
}

/**
 * Whether a station has no free freighter: the trips that are not `completed`, to a hub or to the
 * cycler, are as many as its Trade Dock can have in flight.
 *
 * @param state The station, settled to the commit instant.
 * @param tradeDock The Trade Dock rules.
 * @param tradeDockLevel The station's Trade Dock level, at least 1.
 * @returns The refusal, or `null` when a freighter is free.
 * @throws DomainError `invalid_level` when `tradeDockLevel` is not a whole number of at least 1.
 */
export function noFreeFreighterRefusal(
  state: StationState,
  tradeDock: TradeDockRules,
  tradeDockLevel: number,
): NoFreeFreighter | null {
  const freighters = maxActiveFreighters(tradeDock, tradeDockLevel)
  if (state.tradeTrips.filter(isTradeTripActive).length >= freighters) {
    return { code: 'no_free_freighter', maxActiveFreighters: freighters }
  }
  return null
}
