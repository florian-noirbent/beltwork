import { constructionDurationMs, type ConstructionCurve } from '../../construction/level-cost.js'
import type { WaitingBuild } from '../../construction/waiting-build.js'
import type { StationRules } from '../rules.js'
import type { StationBuildingState, StationState } from '../state.js'
import { stationBuildSpeed } from '../vip-speed.js'

/**
 * Starts a job that is paid for: it adds the building of a construction at level 0, or gives the
 * building of an upgrade its timer. The duration is fixed here, for a job that starts at once and
 * for one that waited.
 */
export function startConstruction(
  state: StationState,
  at: number,
  job: Omit<WaitingBuild, 'id'>,
  definition: ConstructionCurve,
  rules: Pick<StationRules, 'vip'>,
): { readonly state: StationState; readonly building: StationBuildingState } {
  const speed = stationBuildSpeed(state, at, rules.vip)
  const upgrade = {
    startedAt: at,
    finishAt: at + constructionDurationMs(definition, job.level, speed),
  }
  const existing = state.buildings.find((building) => building.id === job.buildingId)
  const building: StationBuildingState =
    existing === undefined
      ? {
          id: job.buildingId,
          buildingType: job.buildingType,
          slotIndex: job.slotIndex,
          level: 0,
          upgrade,
          job: null,
        }
      : { ...existing, upgrade }
  return {
    building,
    state: {
      ...state,
      buildings: [...state.buildings.filter((other) => other !== existing), building].sort(
        (a, b) => a.slotIndex - b.slotIndex,
      ),
    },
  }
}
