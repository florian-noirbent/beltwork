import { constructionBlockers, type ConstructionBlocker } from '../../construction/blockers.js'
import { allowedFactoryLevel } from '../../construction/factory-gate.js'
import {
  constructionCost,
  constructionDurationMs,
  type ResourceQuantities,
} from '../../construction/level-cost.js'
import { DomainError } from '../../errors.js'
import type { StationRules } from '../rules.js'
import {
  stationBuildingLevels,
  stationBuildingStatus,
  type StationBuildingState,
  type StationState,
} from '../state.js'
import type { BuildingConstruction } from './build.js'
import { debitCost, resourceShortfall } from './cost.js'

/**
 * Why an upgrade is refused. The codes are the error codes
 * `PATCH /v1/station/buildings/:buildingId` answers with.
 *
 * - `building_not_found`: the station has no building with this id.
 * - `building_under_construction`: the building is at level 0 and its construction runs; it may
 *   be upgraded once it reaches level 1.
 * - `building_already_upgrading`: the building's upgrade to its next level runs.
 * - `max_level_reached`: the building is at its `max_level`.
 * - `prerequisite_not_met`: the first unmet prerequisite, in config order. Prerequisites are
 *   checked for every level, so a building fails this only when the config raised them after it
 *   was built.
 * - `life_support_level_too_low`: the building is a factory, and its next level is above the level
 *   that the station's life support allows (roadmap item `P4-05`), given as `allowedLevel`.
 * - `construction_queue_full`: the station runs a construction or an upgrade of another building
 *   (D4).
 * - `insufficient_resources`: the station holds less than the cost of the next level, with the
 *   units missing of each resource it lacks.
 */
export type UpgradeRefusal =
  | { readonly code: 'building_not_found' }
  | { readonly code: 'building_under_construction' }
  | { readonly code: 'building_already_upgrading' }
  | ConstructionBlocker
  | { readonly code: 'insufficient_resources'; readonly missing: ResourceQuantities }

/**
 * The station rules that the upgrade command reads: which building types are factories, and the
 * life support gate that caps their level.
 */
export type UpgradeRules = Pick<StationRules, 'factoryBuildings' | 'lifeSupport'>

/** An upgrade, or why it is refused. */
export type UpgradeResult =
  | {
      readonly ok: true
      /** The station with the running upgrade and the cost taken from its inventory. */
      readonly state: StationState
      /** The building, at its current level with its running upgrade. */
      readonly building: StationBuildingState
      /** The level the upgrade reaches: the building's level plus one. */
      readonly level: number
      /** The resources taken, the cost of that level. */
      readonly cost: ResourceQuantities
    }
  | { readonly ok: false; readonly refusal: UpgradeRefusal }

/**
 * The upgrade command (`PATCH /v1/station/buildings/:buildingId`, ADR-0005): starts the upgrade of
 * a built building to its next level. The upgrade starts at `at` and finishes
 * `constructionDurationMs(definition, level + 1)` later, kept in the building's `upgrade` timer,
 * and the cost of the next level (`constructionCost`) leaves the inventory at once. The building
 * keeps its level, and every stat of it, until the upgrade completion term raises it at the
 * finish, with a `building_upgrade_completed` journal entry.
 *
 * The checks, in this order: the station has the building (`building_not_found`); the building
 * runs no job of its own (`building_under_construction` at level 0, `building_already_upgrading`
 * above); the next level is within the cap, the station meets every prerequisite, the next level
 * of a factory is within the level that life support allows (`allowedFactoryLevel`, which reads
 * the levels only, never the water) and the construction queue has a free slot, in the order of
 * `constructionBlockers` (`max_level_reached`, `prerequisite_not_met`,
 * `life_support_level_too_low`, `construction_queue_full`); and the station holds
 * the cost (`insufficient_resources`). The checks of the building's own job come before the
 * queue, so a player who upgrades the building that fills the queue learns why. Credits are never
 * part of the cost (decision D8).
 *
 * @example
 * // A station with storage at level 1, 100 metals, 50 carbon materials and no running job.
 * upgradeStationBuilding(station, 60_000, 'b-storage', definitions, rules)
 * // { ok: true, level: 2, cost: { metals: 78, carbon_materials: 39 },
 * //   building: { level: 1, upgrade: { startedAt: 60_000, finishAt: 228_000 }, ... }, state }
 *
 * @param state The station, settled to `at`. It is not changed.
 * @param at The settle instant, in whole milliseconds since the Unix epoch.
 * @param buildingId Id of the building to upgrade.
 * @param definitions The cap, prerequisites, cost and time of each building type, by building id.
 * @param rules The factory building types and the life support gate.
 * @returns The new state with the running upgrade and the debit, or the first refusal.
 * @throws DomainError `invalid_station_state` when `definitions` has no entry for the building's
 *   type: a stored building's type comes from the catalog, so this is a bug or a config that
 *   removed a building that stations still hold. `invalid_prerequisite` for a malformed
 *   prerequisite.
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
  const [blocker] = constructionBlockers(definition, level, {
    levels,
    statuses: state.buildings.map(stationBuildingStatus),
    ...(rules.factoryBuildings.has(building.buildingType)
      ? { factoryLevelGate: allowedFactoryLevel(levels, rules.lifeSupport.gateScaling) }
      : {}),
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
    upgrade: { startedAt: at, finishAt: at + constructionDurationMs(definition, level) },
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
