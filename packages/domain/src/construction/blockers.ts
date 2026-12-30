import type { BuildingDefinition, BuildingRequirement, DeepReadonly } from '@beltwork/game-config'
import { assertBuildingLevel } from '../buildings/level.js'
import {
  type BuildingLevels,
  type LevelPrerequisites,
  unmetLevelPrerequisites,
} from './prerequisites.js'
import { type BuildingStatus, CONSTRUCTION_QUEUE_SLOTS, isConstructionQueueFull } from './queue.js'

export type ConstructionGate = LevelPrerequisites &
  DeepReadonly<Pick<BuildingDefinition, 'max_level'>>

/** The codes are the error codes the build and upgrade commands answer with. */
export type ConstructionBlocker =
  | { code: 'max_level_reached'; maxLevel: number }
  | { code: 'prerequisite_not_met'; requirement: BuildingRequirement; currentLevel: number }
  | { code: 'life_support_level_too_low'; allowedLevel: number }
  | { code: 'construction_queue_full'; slots: number }

type ConstructionSite = {
  levels: BuildingLevels
  statuses: Iterable<BuildingStatus>
  /** The highest level the life support gate allows (`allowedFactoryLevel`), for a factory only. */
  factoryLevelGate?: number
}

/**
 * Lists every reason why a station may not start a level of a building now. Whether the station
 * holds the resources is the command's check, against `constructionCost`.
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
  for (const requirement of unmetLevelPrerequisites(building, targetLevel, site.levels)) {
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
