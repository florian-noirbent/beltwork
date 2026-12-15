import { FactoryFloor } from '../factory-floor.js'
import type { StationRules } from '../rules.js'
import type { StationState } from '../state.js'
import type { StationSimulation, StationTerm } from '../term.js'

/** The earliest end of a running factory cycle, or `null` when no cycle runs. */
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
 * Factory cycle end, step `arrivals` of ADR-0006, section 6: a cycle that ends adds its outputs,
 * with the remainder of each output line in thousandths, and counts as completed. A batch job that
 * reaches its target becomes `completed` and drops its remainders; any other job is `pending`
 * until the start pass of the same instant (`factoryStartPassTerm`) starts its next cycle or
 * blocks it.
 *
 * Its fast path, `skipAhead`, replays a run of cycle ends with the start pass at each of them on one
 * working copy (`FactoryFloor`), the same code as the per-instant path without a new state per
 * instant. It is valid while no other term reports an instant: today the other terms are the upgrade
 * completion and the mining phase end, whose instants do not depend on factories, and the start
 * pass, which it runs itself.
 */
export const factoryCycleEndTerm: StationTerm = {
  name: 'factory_cycle_end',
  step: 'arrivals',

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
    return { state: floor.toState(), journal: [] }
  },

  skipAhead(state: StationState, before: number, rules: StationRules): StationSimulation {
    const floor = FactoryFloor.open(state, rules)
    for (let at = floor.nextCycleEnd(); at !== null && at < before; at = floor.nextCycleEnd()) {
      floor.completeCyclesAt(at)
      floor.startPass(at)
    }
    return { state: floor.toState(), journal: [] }
  },
}
