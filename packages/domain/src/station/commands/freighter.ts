import { maxActiveFreighters, type TradeDockRules } from '../../hub/trade-dock.js'
import { isTradeTripActive, type StationState } from '../state.js'

export interface NoFreeFreighter {
  readonly code: 'no_free_freighter'
  readonly maxActiveFreighters: number
}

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
