import { constructionBlockers, type ConstructionBlocker } from '../../construction/blockers.js'
import {
  constructionCost,
  constructionDurationMs,
  type ResourceQuantities,
} from '../../construction/level-cost.js'
import { DomainError } from '../../errors.js'
import { factoryLevelGate } from '../life-support.js'
import type { StationRules } from '../rules.js'
import {
  stationBuildingLevels,
  stationBuildingStatus,
  type StationBuildingState,
  type StationState,
} from '../state.js'
import { stationBuildSpeed } from '../vip-speed.js'
import type { BuildingConstruction } from './build.js'
import { debitCost, resourceShortfall } from './cost.js'

/**
 * Prerequisites are checked for every level, so a built building fails them only when the config
 * raised them later.
 */
type UpgradeRefusal =
  | { readonly code: 'building_not_found' }
  | { readonly code: 'building_under_construction' }
  | { readonly code: 'building_already_upgrading' }
  | ConstructionBlocker
  | { readonly code: 'insufficient_resources'; readonly missing: ResourceQuantities }

type UpgradeRules = Pick<StationRules, 'factoryBuildings' | 'lifeSupport' | 'vip'>

type UpgradeResult =
  | {
      readonly ok: true
      readonly state: StationState
      readonly building: StationBuildingState
      readonly level: number
      readonly cost: ResourceQuantities
    }
  | { readonly ok: false; readonly refusal: UpgradeRefusal }

/**
 * Starts the upgrade of a built building to its next level (ADR-0005). It keeps its level and stats
 * until the finish, and the cost leaves the inventory at once. The building's own job is checked
 * before the queue, so a player who upgrades the building that fills the queue learns why.
 */
export function upgradeStationBuilding(
  state: StationState,
  at: number,
  buildingId: string,
  definitions: ReadonlyMap<string, BuildingConstruction>,
  rules: UpgradeRules,
): UpgradeResult {
  const building = state.buildings.find((existing) => existing.id === buildingId)
  if (building === undefined) {
    return { ok: false, refusal: { code: 'building_not_found' } }
  }
  const status = stationBuildingStatus(building)
  if (status === 'constructing') {
    return { ok: false, refusal: { code: 'building_under_construction' } }
  }
  if (status === 'upgrading') {
    return { ok: false, refusal: { code: 'building_already_upgrading' } }
  }

  const definition = definitions.get(building.buildingType)
  if (definition === undefined) {
    throw new DomainError(
      'invalid_station_state',
      `building ${building.id} has the type ${building.buildingType}, which has no definition`,
    )
  }
  const level = building.level + 1
  const levels = stationBuildingLevels(state)
  const gate = factoryLevelGate(building.buildingType, levels, rules)
  const [blocker] = constructionBlockers(definition, level, {
    levels,
    statuses: state.buildings.map(stationBuildingStatus),
    ...(gate === undefined ? {} : { factoryLevelGate: gate }),
  })
  if (blocker !== undefined) {
    return { ok: false, refusal: blocker }
  }

  const cost = constructionCost(definition, level)
  const missing = resourceShortfall(state.inventory, cost)
  if (Object.keys(missing).length > 0) {
    return { ok: false, refusal: { code: 'insufficient_resources', missing } }
  }

  const upgraded: StationBuildingState = {
    ...building,
    upgrade: {
      startedAt: at,
      finishAt:
        at + constructionDurationMs(definition, level, stationBuildSpeed(state, at, rules.vip)),
    },
  }
  return {
    ok: true,
    building: upgraded,
    level,
    cost,
    state: {
      ...state,
      buildings: state.buildings.map((existing) =>
        existing.id === buildingId ? upgraded : existing,
      ),
      inventory: debitCost(state.inventory, cost),
    },
  }
}
