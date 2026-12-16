import { factoryJobRules, factoryStartBlocker } from '../factory.js'
import { FactoryFloor } from '../factory-floor.js'
import type { StationRules } from '../rules.js'
import type { StationState } from '../state.js'
import { isStationOverCapacity } from '../storage.js'
import type { StationSimulation, StationTerm } from '../term.js'

/**
 * Whether a job waits for the start pass: it is `pending`, or `blocked` but able to start, because
 * the station is within capacity and holds its inputs.
 */
function needsStartPass(state: StationState, rules: StationRules): boolean {
  let overCapacity: boolean | null = null
  for (const building of state.buildings) {
    const job = building.job
    if (job?.status === 'pending') {
      return true
    }
    if (job?.status !== 'blocked') {
      continue
    }
    overCapacity ??= isStationOverCapacity(state, rules)
    const { blueprint } = factoryJobRules(building, job, rules)
    const reason = factoryStartBlocker(
      blueprint.inputs,
      (line) => state.inventory.get(line.resourceKey) ?? 0,
      overCapacity,
    )
    if (reason === null) {
      return true
    }
  }
  return false
}

/**
 * The factory start pass, step `start_pass` of ADR-0006, section 6: every job that is `pending` or
 * `blocked` tries to start a cycle, one building after the other in ascending slot order. A start
 * takes all inputs of one cycle at once and fixes the cycle's duration and output efficiency from
 * the building's level at that instant. A job that cannot start is `blocked` with its reason:
 * `storage_full` while the station is over capacity (ADR-0007, section 8), otherwise
 * `missing_inputs` while it lacks an input. The term writes no journal entry itself: a blocked job
 * is a `factory_blocked` condition, whose warning the station conditions term writes at the end of
 * the instant when the condition begins (roadmap item `P4-07`), so a job that stays blocked for the
 * same reason writes none and the retries below do not fill the journal. The term is quiet
 * (`StationTerm.quiet`): a start is no wake instant, a block is one through its journal entry.
 *
 * The simulation runs it at every instant that any term reports, so a blocked job tries again at
 * every later change of the station. A `storage_full` job starts at the first instant at which
 * the station is no longer over capacity: a storage level that completes, the instant at which
 * burning brings the station to capacity, which the water term reports (ADR-0007, section 8), or
 * a command that lowers the use or raises the capacity, since every command runs the start pass.
 *
 * It reports no instant of its own, except the station's
 * `lastSimulatedAt` when a job waits for it there: a new job that a command placed without running
 * the start pass, or a blocked job that could start. A stored state never holds either, because
 * every command ends with `runStartPass` (`simulate.ts`); for one that does, the next settle starts
 * the job at once.
 */
export const factoryStartPassTerm: StationTerm = {
  name: 'factory_start_pass',
  step: 'start_pass',
  quiet: true,

  nextChangeAt(state: StationState, rules: StationRules): number | null {
    return needsStartPass(state, rules) ? state.lastSimulatedAt : null
  },

  applyAt(state: StationState, at: number, rules: StationRules): StationSimulation {
    if (
      !state.buildings.some(
        (building) => building.job?.status === 'pending' || building.job?.status === 'blocked',
      )
    ) {
      return { state, journal: [] }
    }
    const floor = FactoryFloor.open(state, rules)
    floor.startPass(at)
    return { state: floor.toState(), journal: floor.journal() }
  },
}
