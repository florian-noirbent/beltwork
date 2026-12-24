import {
  nextConditionCloseAt,
  observeStationConditions,
  StationConditionWatch,
} from '../conditions.js'
import type { StationRules } from '../rules.js'
import type { StationState } from '../state.js'
import type { StationSimulation, StationTerm } from '../term.js'

/**
 * Observes the conditions that the journal watches (`conditions.ts`) at the end of every instant.
 * They change only at instants that other terms report or by a command, so this finds every
 * transition. Its own instants are the ends of the holds.
 */
export const stationConditionsTerm: StationTerm = {
  name: 'station_conditions',
  step: 'conditions',
  quiet: true,

  nextChangeAt(state: StationState): number | null {
    return nextConditionCloseAt(state.conditions)
  },

  applyAt(state: StationState, at: number, rules: StationRules): StationSimulation {
    const watch = StationConditionWatch.open(state.conditions)
    const journal = watch.observeAt(at, observeStationConditions(state, rules))
    if (!watch.hasChanged()) {
      return { state, journal: [] }
    }
    return { state: { ...state, conditions: watch.toRecords() }, journal }
  },
}
