import type { StationRules } from '../rules.js'
import type { StationState } from '../state.js'
import type { StationSimulation, StationTerm } from '../term.js'
import { burnFor, nextConsumptionChangeAt } from '../water.js'

/**
 * Continuous consumption (ADR-0007, sections 6, 8 and 9). It reports the dry instant, at which a
 * burned resource runs out, and the fits instant, at which burning brings an over-capacity station
 * to capacity. The burn up to the instant already did everything, so `applyAt` changes nothing: the
 * other steps of the instant react.
 *
 * It is quiet because factory inputs and outputs move both instants.
 */
export const waterConsumptionTerm: StationTerm = {
  name: 'water_consumption',
  step: 'level_changes',
  quiet: true,

  nextChangeAt(state: StationState, rules: StationRules): number | null {
    return nextConsumptionChangeAt(state, rules)
  },

  applyAt(state: StationState): StationSimulation {
    return { state, journal: [] }
  },

  advance(state: StationState, from: number, to: number, rules: StationRules): StationState {
    return burnFor(state, to - from, rules)
  },
}
