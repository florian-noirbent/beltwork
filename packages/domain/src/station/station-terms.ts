import type { StationTerm } from './term.js'
import { factoryCycleEndTerm } from './terms/factory-cycle-end.js'
import { factoryStartPassTerm } from './terms/factory-start-pass.js'
import { helpCrateTerm } from './terms/help-crate.js'
import { miningPhaseEndTerm } from './terms/mining-phase-end.js'
import { stationConditionsTerm } from './terms/station-conditions.js'
import { stationDriftTerm } from './terms/station-drift.js'
import { stationFactorTerm } from './terms/station-factor.js'
import { tradeTripTerm } from './terms/trade-trip.js'
import { upgradeCompletionTerm } from './terms/upgrade-completion.js'
import { vipEndTerm } from './terms/vip-end.js'
import { waitingTripsTerm } from './terms/waiting-trips.js'
import { waterConsumptionTerm } from './terms/water-consumption.js'

/**
 * The terms of one step run in the order of this list. Mining comes before trade trips, which only
 * orders the journal entries of one instant.
 */
export const STATION_TERMS: readonly StationTerm[] = [
  waterConsumptionTerm,
  vipEndTerm,
  upgradeCompletionTerm,
  factoryCycleEndTerm,
  miningPhaseEndTerm,
  tradeTripTerm,
  helpCrateTerm,
  waitingTripsTerm,
  factoryStartPassTerm,
  stationDriftTerm,
  stationFactorTerm,
  stationConditionsTerm,
]
