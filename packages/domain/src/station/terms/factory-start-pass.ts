import { factoryJobRules, factoryStartBlocker } from '../factory.js'
import { FactoryFloor } from '../factory-floor.js'
import type { StationRules } from '../rules.js'
import type { StationState } from '../state.js'
import { isStationOverCapacity } from '../storage.js'
import type { StationSimulation, StationTerm } from '../term.js'

/** A `pending` job, or a `blocked` one that is able to start. */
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
 * Every `pending` or `blocked` job tries to start a cycle (ADR-0006, section 6). It runs at every
 * instant that any term reports, so a blocked job tries again at every change of the station. Its
 * own instant is `lastSimulatedAt` when a job waits there, which a stored state never holds.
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
