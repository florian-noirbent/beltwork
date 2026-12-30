import type { GameConfigIssue } from '../issues.js'
import { parseBuildingRequirement, requirementsOfLevel } from '../schemas/buildings.js'
import { buildingIds, buildingsById, FILE, resourceIds, type ReferenceRule } from './shared.js'

export const startupResourcesExist: ReferenceRule = {
  name: 'startup-resources-exist',
  description: 'Every starting inventory line in new-station.json names a resource.',
  check(config) {
    const resources = resourceIds(config)
    return config.newStation.startup_resources.flatMap((line, index) =>
      resources.check(line.resource_key, FILE.newStation, [
        'startup_resources',
        index,
        'resource_key',
      ]),
    )
  },
}

export const startupBuildingsExist: ReferenceRule = {
  name: 'startup-buildings-exist',
  description:
    'Every startup building in new-station.json names a building, at a level that building can reach.',
  check(config) {
    const ids = buildingIds(config)
    const buildings = buildingsById(config)
    return config.newStation.startup_buildings.flatMap((startup, index): GameConfigIssue[] => {
      const path = ['startup_buildings', index]
      const building = buildings.get(startup.building_id)
      if (building === undefined) {
        return ids.check(startup.building_id, FILE.newStation, [...path, 'building_id'])
      }
      if (startup.level > building.max_level) {
        return [
          {
            file: FILE.newStation,
            path: [...path, 'level'],
            message: `${building.id} level ${startup.level} is above its max_level ${building.max_level}`,
          },
        ]
      }
      return []
    })
  },
}

export const startupBuildingPrerequisitesMet: ReferenceRule = {
  name: 'startup-building-prerequisites-met',
  description:
    'The startup buildings of new-station.json, at their levels, meet the prerequisites of each other.',
  check(config) {
    const startupLevels = new Map(
      config.newStation.startup_buildings.map((startup) => [startup.building_id, startup.level]),
    )
    const buildings = buildingsById(config)
    return config.newStation.startup_buildings.flatMap((startup, index) => {
      // An unknown building has no prerequisites to check: startup-buildings-exist reports it.
      const building = buildings.get(startup.building_id)
      return (building === undefined ? [] : requirementsOfLevel(building, startup.level))
        .filter((requirement) => {
          const { buildingId, level } = parseBuildingRequirement(requirement)
          return (startupLevels.get(buildingId) ?? 0) < level
        })
        .map((requirement) => ({
          file: FILE.newStation,
          path: ['startup_buildings', index, 'building_id'],
          message: `${startup.building_id} requires ${requirement}, which the startup buildings do not meet`,
        }))
    })
  },
}
