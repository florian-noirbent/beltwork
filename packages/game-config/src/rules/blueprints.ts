import type { GameConfigIssue } from '../issues.js'
import {
  buildingIds,
  buildingIssue,
  buildingsById,
  factoryIds,
  FILE,
  resourceIds,
  type ReferenceRule,
} from './shared.js'

export const blueprintBuildingsExist: ReferenceRule = {
  name: 'blueprint-buildings-exist',
  description:
    'Every blueprint runs in a defined building and unlocks at a level that building can reach.',
  check(config) {
    const ids = buildingIds(config)
    const buildings = buildingsById(config)
    return config.blueprints.blueprints.flatMap((blueprint, index): GameConfigIssue[] => {
      const path = ['blueprints', index]
      const building = buildings.get(blueprint.building_id)
      if (building === undefined) {
        return ids.check(blueprint.building_id, FILE.blueprints, [...path, 'building_id'])
      }
      const minLevel = blueprint.unlock_prereqs.building_level_min
      if (minLevel > building.max_level) {
        return [
          {
            file: FILE.blueprints,
            path: [...path, 'unlock_prereqs', 'building_level_min'],
            message: `needs ${building.id} level ${minLevel}, but its max_level is ${building.max_level}`,
          },
        ]
      }
      return []
    })
  },
}

export const blueprintResourcesExist: ReferenceRule = {
  name: 'blueprint-resources-exist',
  description: 'Every blueprint input and output names a defined resource.',
  check(config) {
    const resources = resourceIds(config)
    return config.blueprints.blueprints.flatMap((blueprint, blueprintIndex) =>
      (['inputs', 'outputs'] as const).flatMap((side) =>
        blueprint[side].flatMap((item, itemIndex) =>
          resources.check(item.resource_id, FILE.blueprints, [
            'blueprints',
            blueprintIndex,
            side,
            itemIndex,
            'resource_id',
          ]),
        ),
      ),
    )
  },
}

export const blueprintBuildingsScaleSpeed: ReferenceRule = {
  name: 'blueprint-buildings-scale-speed',
  description:
    'Every building that runs a blueprint has the level_scaling stat named by speed_scaling_stat.',
  check(config) {
    const speedStat = config.blueprints.global_rules.speed_scaling_stat
    const factories = factoryIds(config)
    return config.buildings.buildings.flatMap((building, index) =>
      factories.has(building.id) &&
      !building.level_scaling.some((scaling) => scaling.stat === speedStat)
        ? [
            buildingIssue(
              index,
              ['level_scaling'],
              `runs blueprints but has no "${speedStat}" stat (blueprints.json global_rules.speed_scaling_stat)`,
            ),
          ]
        : [],
    )
  },
}
