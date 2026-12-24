import { evaluateStat } from '../../buildings/level-scaling.js'
import { stationEfficiency } from '../efficiency.js'
import { factoryCycleDurationMs, factoryJobRules } from '../factory.js'
import type { StationRules } from '../rules.js'
import type { StationBuildingState, StationState } from '../state.js'
import type { StationSimulation, StationTerm } from '../term.js'

function startedAt(building: StationBuildingState, at: number): boolean {
  return building.job?.status === 'running' && building.job.cycle.startedAt === at
}

/**
 * Fixes the duration of every cycle that started at this instant (ADR-0007, section 7). The factor
 * counts the draw and the heat of those cycles too, and a cycle keeps its duration when the factor
 * changes later. It has no instant of its own, since the factor changes only at instants of other
 * terms or by a command.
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
