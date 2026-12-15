import type { BuildingRequirement } from '@beltwork/game-config'
import { DomainError } from '../errors.js'

/**
 * Built level of each building of a station, by building id. A building the station does not
 * have, and a building still under construction, is absent or has level 0: neither satisfies a
 * prerequisite. A building being upgraded keeps its current level until the upgrade completes.
 */
export type BuildingLevels = ReadonlyMap<string, number>

/**
 * The form of a prerequisite in `buildings.json` `unlock_prereqs.buildings_required`. The config
 * schema (`buildingRequirementSchema` in `@beltwork/game-config`) checks the same form when the
 * catalog loads; the domain may import only types from that package, so it keeps its own copy.
 */
const PREREQUISITE_PATTERN = /^([a-z][a-z0-9_]*):([1-9][0-9]*)$/

/**
 * Parses a prerequisite written as `<building_id>:<level>`.
 *
 * @example
 * parsePrerequisite('life_support:2') // { buildingId: 'life_support', level: 2 }
 *
 * @param text Prerequisite from `buildings_required`.
 * @returns The required building id and its minimum level.
 * @throws DomainError `invalid_prerequisite` when `text` does not have the form. The catalog
 * refuses such a config at boot, so this is a bug.
 */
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

/**
 * Checks whether a station meets one prerequisite: the required building is built at the
 * required level or higher.
 *
 * @param requirement A parsed prerequisite.
 * @param levels Built levels of the station's buildings.
 * @returns `true` when the prerequisite is met.
 */
export function isPrerequisiteMet(
  requirement: BuildingRequirement,
  levels: BuildingLevels,
): boolean {
  return (levels.get(requirement.buildingId) ?? 0) >= requirement.level
}

/**
 * Lists the prerequisites of a building that a station does not meet yet. Levels never go down,
 * so a prerequisite that is met stays met, through any upgrade.
 *
 * @param buildingsRequired The building's `unlock_prereqs.buildings_required`.
 * @param levels Built levels of the station's buildings.
 * @returns The unmet prerequisites, parsed, in config order. Empty when all are met.
 * @throws DomainError `invalid_prerequisite` when a prerequisite does not have the form.
 */
export function unmetPrerequisites(
  buildingsRequired: readonly string[],
  levels: BuildingLevels,
): BuildingRequirement[] {
  return buildingsRequired
    .map(parsePrerequisite)
    .filter((requirement) => !isPrerequisiteMet(requirement, levels))
}
