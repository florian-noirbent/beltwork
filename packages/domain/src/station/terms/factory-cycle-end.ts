import { FactoryFloor } from '../factory-floor.js'
import type { StationRules } from '../rules.js'
import type { StationState } from '../state.js'
import type { StationSimulation, StationTerm } from '../term.js'
import { waterConsumptionTerm } from './water-consumption.js'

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
 * reaches its target becomes `completed` and drops its remainders, with a `factory_batch_finished`
 * journal entry; any other job is `pending` until the start pass of the same instant
 * (`factoryStartPassTerm`) starts its next cycle or blocks it. A cycle that ends writes no entry of
 * its own. The term is quiet (`StationTerm.quiet`): a cycle end is a wake instant only when the
 * batch finishes there or a watched condition begins, such as a job that the start pass blocks
 * (`nextWakeAt`).
 *
 * Its fast path, `skipAhead`, replays a run of cycle ends with the start pass, the station factor
 * and the conditions that the journal watches at each of them on one working copy
 * (`FactoryFloor`), the same code as the per-instant path for the cycle ends and the start pass,
 * without a new state per instant. Between two cycle ends it burns what the station consumes
 * (`FactoryFloor.burnTo`), the continuous part of the water term (`skipAheadAdvances`), so the state it returns is the state at
 * the last cycle end it applied, and it returns the journal entries of every instant it applied:
 * the batches that finished and the warning of each watched condition that began, as the
 * per-instant path would. It stops before any instant of
 * another term: the upgrade completions, the mining phase ends and the trade trip arrivals and
 * returns, whose instants do not depend on factories, are before `before` already, the start pass
 * runs at every cycle end it applies, the dry and fits instants of the water term, which factory
 * inputs and outputs move, it computes again after each cycle end
 * (`FactoryFloor.nextConsumptionChangeAt`), and so it does for the end of the hold of a condition
 * record (`FactoryFloor.nextConditionCloseAt`), which a condition that clears or comes back moves.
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
