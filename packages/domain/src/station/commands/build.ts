import {
  constructionBlockers,
  type ConstructionBlocker,
  type ConstructionGate,
} from '../../construction/blockers.js'
import {
  constructionCost,
  constructionDurationMs,
  type ConstructionCurve,
  type ResourceQuantities,
} from '../../construction/level-cost.js'
import { DomainError } from '../../errors.js'
import {
  stationBuildingLevels,
  stationBuildingStatus,
  type StationBuildingState,
  type StationState,
} from '../state.js'
import type { StationRules } from '../rules.js'
import { stationBuildSpeed } from '../vip-speed.js'
import { debitCost, resourceShortfall } from './cost.js'

export type BuildingConstruction = ConstructionGate & ConstructionCurve

export interface BuildOrder {
  readonly id: string
  readonly buildingType: string
  /** At least 1. The caller checks the station's range. */
  readonly slotIndex: number
  /** The building's cap, prerequisites, cost and time. */
  readonly definition: BuildingConstruction
}

type BuildRefusal =
  | { readonly code: 'building_type_already_exists' }
  | { readonly code: 'slot_occupied' }
  | Extract<ConstructionBlocker, { code: 'prerequisite_not_met' | 'construction_queue_full' }>
  | { readonly code: 'insufficient_resources'; readonly missing: ResourceQuantities }

type BuildResult =
  | {
      readonly ok: true
      readonly state: StationState
      readonly building: StationBuildingState
      readonly cost: ResourceQuantities
    }
  | { readonly ok: false; readonly refusal: BuildRefusal }

/**
 * Starts the construction of a building in an empty slot (ADR-0005). The building is added at level
 * 0 and the cost leaves the inventory at once.
 */
export function buildStationBuilding(
  state: StationState,
  at: number,
  order: BuildOrder,
  rules: Pick<StationRules, 'vip'>,
): BuildResult {
  if (state.buildings.some((existing) => existing.buildingType === order.buildingType)) {
    return { ok: false, refusal: { code: 'building_type_already_exists' } }
  }
  if (state.buildings.some((existing) => existing.slotIndex === order.slotIndex)) {
    return { ok: false, refusal: { code: 'slot_occupied' } }
  }

  const [blocker] = constructionBlockers(order.definition, 1, {
    levels: stationBuildingLevels(state),
    statuses: state.buildings.map(stationBuildingStatus),
  })
  if (blocker !== undefined) {
    if (blocker.code === 'max_level_reached') {
      throw new DomainError(
        'invalid_level',
        `${order.buildingType} has max_level ${blocker.maxLevel}, so level 1 cannot be built`,
      )
    }
    if (blocker.code === 'life_support_level_too_low') {
      // The factory gate caps upgrades only: level 1 of a factory needs life support through its
      // prerequisites.
      throw new DomainError(
        'invalid_level',
        `the life support gate does not apply to a build of ${order.buildingType}`,
      )
    }
    return { ok: false, refusal: blocker }
  }

  const cost = constructionCost(order.definition, 1)
  const missing = resourceShortfall(state.inventory, cost)
  if (Object.keys(missing).length > 0) {
    return { ok: false, refusal: { code: 'insufficient_resources', missing } }
  }

  const building: StationBuildingState = {
    id: order.id,
    buildingType: order.buildingType,
    slotIndex: order.slotIndex,
    level: 0,
    upgrade: {
      startedAt: at,
      finishAt:
        at + constructionDurationMs(order.definition, 1, stationBuildSpeed(state, at, rules.vip)),
    },
    job: null,
  }
  return {
    ok: true,
    building,
    cost,
    state: {
      ...state,
      buildings: [...state.buildings, building].sort((a, b) => a.slotIndex - b.slotIndex),
      inventory: debitCost(state.inventory, cost),
    },
  }
}
