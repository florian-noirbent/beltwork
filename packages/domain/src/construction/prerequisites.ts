import type { BuildingDefinition, BuildingRequirement, DeepReadonly } from '@beltwork/game-config'
import { DomainError } from '../errors.js'

/**
 * Built level by building id. A building that is absent or under construction (level 0) satisfies
 * no prerequisite.
 */
export type BuildingLevels = ReadonlyMap<string, number>

/**
 * Copy of `buildingRequirementSchema` of `@beltwork/game-config`, from which the domain may import
 * only types.
 */
const PREREQUISITE_PATTERN = /^([a-z][a-z0-9_]*):([1-9][0-9]*)$/

/** Parses `<building_id>:<level>`. */
export function parsePrerequisite(text: string): BuildingRequirement {
  const match = PREREQUISITE_PATTERN.exec(text)
  if (match?.[1] === undefined || match[2] === undefined) {
    throw new DomainError(
      'invalid_prerequisite',
      `prerequisite must have the form "<building_id>:<level>", got "${text}"`,
    )
  }
  return { buildingId: match[1], level: Number(match[2]) }
}

export function isPrerequisiteMet(
  requirement: BuildingRequirement,
  levels: BuildingLevels,
): boolean {
  return (levels.get(requirement.buildingId) ?? 0) >= requirement.level
}

export function unmetPrerequisites(
  buildingsRequired: readonly string[],
  levels: BuildingLevels,
): BuildingRequirement[] {
  return buildingsRequired
    .map(parsePrerequisite)
    .filter((requirement) => !isPrerequisiteMet(requirement, levels))
}

export type LevelPrerequisites = DeepReadonly<
  Pick<BuildingDefinition, 'unlock_prereqs' | 'upgrade_prereqs'>
>

/**
 * What a level of a building still requires: the unlock prerequisites, which count for every level,
 * and the upgrade prerequisites from their `from_level` on. A building named more than once appears
 * once, with its highest level.
 */
export function unmetLevelPrerequisites(
  building: LevelPrerequisites,
  level: number,
  levels: BuildingLevels,
): BuildingRequirement[] {
  const required = [
    ...building.unlock_prereqs.buildings_required,
    ...(building.upgrade_prereqs ?? [])
      .filter((prereq) => prereq.from_level <= level)
      .flatMap((prereq) => prereq.buildings_required),
  ]
  const highest = new Map<string, BuildingRequirement>()
  for (const requirement of unmetPrerequisites(required, levels)) {
    const known = highest.get(requirement.buildingId)
    if (known === undefined || known.level < requirement.level) {
      highest.set(requirement.buildingId, requirement)
    }
  }
  return [...highest.values()]
}
