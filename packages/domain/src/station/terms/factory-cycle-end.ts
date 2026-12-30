import { doJobsMoveDrift } from '../drift.js'
import { FactoryFloor } from '../factory-floor.js'
import type { StationRules } from '../rules.js'
import type { StationState } from '../state.js'
import type { StationSimulation, StationTerm } from '../term.js'
import { waterConsumptionTerm } from './water-consumption.js'

function earliestCycleEnd(state: StationState): number | null {
  let earliest: number | null = null
  for (const building of state.buildings) {
    const job = building.job
    if (job?.status === 'running') {
      const end = job.cycle.startedAt + job.cycle.durationMs
      if (earliest === null || end < earliest) {
        earliest = end
      }
    }
  }
  return earliest
}

/**
 * A cycle that ends adds its outputs (ADR-0006, section 6). A batch job that reaches its target
 * becomes `completed`, and any other job is `pending` until the start pass of the same instant.
 *
 * The fast path replays a run of cycle ends on one working copy (`FactoryFloor`). Factory inputs
 * and outputs move the dry and fits instants and the condition holds, so it computes those again
 * after each cycle end.
 */
export const factoryCycleEndTerm: StationTerm = {
  name: 'factory_cycle_end',
  step: 'arrivals',
  quiet: true,
  skipAheadAdvances: [waterConsumptionTerm.name],

  nextChangeAt(state: StationState): number | null {
    return earliestCycleEnd(state)
  },

  applyAt(state: StationState, at: number, rules: StationRules): StationSimulation {
    const next = earliestCycleEnd(state)
    if (next === null || next > at) {
      return { state, journal: [] }
    }
    const floor = FactoryFloor.open(state, rules)
    floor.completeCyclesAt(at)
    return { state: floor.toState(), journal: floor.journal() }
  },

  canSkipAhead(state: StationState, rules: StationRules): boolean {
    return !doJobsMoveDrift(state, rules)
  },

  skipAhead(state: StationState, before: number, rules: StationRules): StationSimulation {
    const floor = FactoryFloor.open(state, rules)
    for (;;) {
      const at = floor.nextCycleEnd()
      const consumption = floor.nextConsumptionChangeAt()
      const close = floor.nextConditionCloseAt()
      if (
        at === null ||
        at >= before ||
        (consumption !== null && at >= consumption) ||
        (close !== null && at >= close)
      ) {
        break
      }
      floor.burnTo(at)
      floor.completeCyclesAt(at)
      floor.startPass(at)
      floor.applyStationFactor(at)
      floor.observeConditions(at)
    }
    return { state: floor.toState(), journal: floor.journal() }
  },
}
