import { evaluateStat } from '../../buildings/level-scaling.js'
import { stationEfficiency } from '../efficiency.js'
import { factoryCycleDurationMs, factoryJobRules } from '../factory.js'
import type { StationRules } from '../rules.js'
import type { StationBuildingState, StationState } from '../state.js'
import type { StationSimulation, StationTerm } from '../term.js'

/** Whether a building's job runs a cycle that started at `at`. */
function startedAt(building: StationBuildingState, at: number): boolean {
  return building.job?.status === 'running' && building.job.cycle.startedAt === at
}

/**
 * The station efficiency factor, step `station_factor` of an instant (ADR-0006, section 6, and
 * ADR-0007, section 7): from the state after the start pass, the station's factor
 * (`stationEfficiency`) fixes the duration of every cycle that started at the instant, which the
 * start pass gave the duration at full speed. The factor counts the draw and the heat of those
 * cycles too: it is the steady state with everything that runs. A cycle keeps its duration when
 * the factor changes later.
 *
 * It reports no instant of its own: the factor changes only with a level, a building's state or the
 * supply, which change only at instants that other terms report or by a command (ADR-0007,
 * section 9), and it is read only here. Since `runStartPass` runs this step too, a command at an
 * instant fixes the cycles that start at that instant with the factor of the state after the
 * command, which also counts for a cycle that the settle before the command started at the same
 * instant. It is quiet (`StationTerm.quiet`), like the factory terms whose cycles it times.
 *
 * The fast path of the factory cycle end term applies the same step on its working copy at every
 * cycle end it replays (`FactoryFloor.applyStationFactor`).
 */
export const stationFactorTerm: StationTerm = {
  name: 'station_factor',
  step: 'station_factor',
  quiet: true,

  nextChangeAt(): number | null {
    return null
  },

  applyAt(state: StationState, at: number, rules: StationRules): StationSimulation {
    if (!state.buildings.some((building) => startedAt(building, at))) {
      return { state, journal: [] }
    }
    const { stationPermille } = stationEfficiency(state, rules)
    let changed = false
    const buildings = state.buildings.map((building): StationBuildingState => {
      const job = building.job
      if (job?.status !== 'running' || job.cycle.startedAt !== at) {
        return building
      }
      const { blueprint, buildingRules } = factoryJobRules(building, job, rules)
      const durationMs = factoryCycleDurationMs(
        blueprint.baseDurationSec,
        evaluateStat(buildingRules.speed, building.level),
        stationPermille,
      )
      if (durationMs === job.cycle.durationMs) {
        return building
      }
      changed = true
      return { ...building, job: { ...job, cycle: { ...job.cycle, durationMs } } }
    })
    return { state: changed ? { ...state, buildings } : state, journal: [] }
  },
}
