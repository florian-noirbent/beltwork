import type { BuildingDefinition, BuildingRequirement, DeepReadonly } from '@beltwork/game-config'
import { assertBuildingLevel } from '../buildings/level.js'
import { type BuildingLevels, unmetPrerequisites } from './prerequisites.js'
import { type BuildingStatus, CONSTRUCTION_QUEUE_SLOTS, isConstructionQueueFull } from './queue.js'

/** The fields of a `buildings.json` entry that decide whether a level may be started. */
export type ConstructionGate = DeepReadonly<
  Pick<BuildingDefinition, 'max_level' | 'unlock_prereqs'>
>

/**
 * A reason why a construction or an upgrade may not start. The codes are the error codes the
 * build and upgrade commands answer with.
 *
 * - `max_level_reached`: the level asked for is above the building's `max_level`.
 * - `prerequisite_not_met`: one entry per unmet prerequisite, with the level the station has.
 * - `life_support_level_too_low`: the building is a factory and the level asked for is above the
 *   level that the station's life support allows (`allowedFactoryLevel`, roadmap item `P4-05`).
 * - `construction_queue_full`: the station already runs as many jobs as it has slots (D4).
 */
export type ConstructionBlocker =
  | { code: 'max_level_reached'; maxLevel: number }
  | { code: 'prerequisite_not_met'; requirement: BuildingRequirement; currentLevel: number }
  | { code: 'life_support_level_too_low'; allowedLevel: number }
  | { code: 'construction_queue_full'; slots: number }

/** The station as the construction rules read it. */
export type ConstructionSite = {
  /** Built level of each building of the station. */
  levels: BuildingLevels
  /** Status of each building of the station. */
  statuses: Iterable<BuildingStatus>
  /**
   * The highest level that the life support gate allows the building (`allowedFactoryLevel`), given
   * only when the building is a factory. Absent for any other building, which the gate never caps.
   */
  factoryLevelGate?: number
}

/**
 * Lists every reason why a station may not start a level of a building now: level 1 to construct
 * it, a higher level to upgrade it. There is no station level (decision D5, ADR-0005), so a level
 * is capped only by `max_level`, by the building's prerequisites and, for a factory, by the life
 * support gate (when the site gives `factoryLevelGate`). Prerequisites are checked for
 * every level. Levels never go down, so a built building meets them again at its next level,
 * unless the config raised them after it was built. Credits never block a level:
 * they are not a building cost (decision D8). Whether the station holds the resources is the
 * command's check, against `constructionCost`.
 *
 * @example
 * // Refinery requires life_support:1; the station has none and is upgrading its storage.
 * constructionBlockers(refinery, 1, {
 *   levels: new Map([['storage', 2]]),
 *   statuses: ['upgrading'],
 * })
 * // [{ code: 'prerequisite_not_met', requirement: { buildingId: 'life_support', level: 1 }, currentLevel: 0 },
 * //  { code: 'construction_queue_full', slots: 1 }]
 *
 * @param building The building's level cap and prerequisites.
 * @param targetLevel Level to start, a whole number of at least 1.
 * @param site Levels and statuses of the station's buildings.
 * @returns The blockers in the order cap, prerequisites (config order), life support gate, queue.
 * Empty when the level may start.
 * @throws DomainError `invalid_level` when `targetLevel` is not a whole number of at least 1, and
 * `invalid_prerequisite` when a prerequisite does not have the form `<building_id>:<level>`.
 */
export function constructionBlockers(
  building: ConstructionGate,
  targetLevel: number,
  site: ConstructionSite,
): ConstructionBlocker[] {
  assertBuildingLevel(targetLevel)
  const blockers: ConstructionBlocker[] = []
  if (targetLevel > building.max_level) {
    blockers.push({ code: 'max_level_reached', maxLevel: building.max_level })
  }
  for (const requirement of unmetPrerequisites(
    building.unlock_prereqs.buildings_required,
    site.levels,
  )) {
    blockers.push({
      code: 'prerequisite_not_met',
      requirement,
      currentLevel: site.levels.get(requirement.buildingId) ?? 0,
    })
  }
  if (site.factoryLevelGate !== undefined && targetLevel > site.factoryLevelGate) {
    blockers.push({ code: 'life_support_level_too_low', allowedLevel: site.factoryLevelGate })
  }
  if (isConstructionQueueFull(site.statuses)) {
    blockers.push({ code: 'construction_queue_full', slots: CONSTRUCTION_QUEUE_SLOTS })
  }
  return blockers
}
