import type { GameConfig } from '../files.js'
import type { GameConfigIssue } from '../issues.js'
import { parseBuildingRequirement } from '../schemas/buildings.js'
import {
  buildingIds,
  buildingsById,
  FILE,
  freighterBuildings,
  IdSet,
  type ReferenceRule,
} from './shared.js'

/** Each objective of `objectives.json` with the issue path of its goal. */
function objectiveGoals(config: GameConfig) {
  return config.objectives.objectives.map((objective, index) => ({
    goal: objective.goal,
    path: ['objectives', index, 'goal'] as PropertyKey[],
  }))
}

export const objectiveReferencesExist: ReferenceRule = {
  name: 'objective-references-exist',
  description:
    'Every building and blueprint that a goal of objectives.json names is defined in buildings.json or blueprints.json.',
  check(config) {
    const buildings = buildingIds(config)
    const blueprints = new IdSet(
      'blueprint',
      FILE.blueprints,
      config.blueprints.blueprints.map((blueprint) => blueprint.id),
    )
    return objectiveGoals(config).flatMap(({ goal, path }): GameConfigIssue[] => {
      if (goal.kind === 'factory_batch_finished') {
        return blueprints.check(goal.blueprint_id, FILE.objectives, [...path, 'blueprint_id'])
      }
      if (
        (goal.kind === 'building_built' || goal.kind === 'building_upgraded') &&
        goal.building_id !== undefined
      ) {
        return buildings.check(goal.building_id, FILE.objectives, [...path, 'building_id'])
      }
      return []
    })
  },
}

export const objectiveGoalsReachable: ReferenceRule = {
  name: 'objective-goals-reachable',
  description:
    'A station can complete every goal of objectives.json: a building to build is not a startup building of new-station.json, which a station never constructs, and an upgrade asks for a level that its building (or, without a building, some building) can reach.',
  check(config) {
    const startupIds = new Set(
      config.newStation.startup_buildings.map((startup) => startup.building_id),
    )
    const buildings = buildingsById(config)
    const highestMaxLevel = Math.max(...config.buildings.buildings.map((b) => b.max_level))
    return objectiveGoals(config).flatMap(({ goal, path }): GameConfigIssue[] => {
      if (goal.kind === 'building_built' && startupIds.has(goal.building_id)) {
        return [
          {
            file: FILE.objectives,
            path: [...path, 'building_id'],
            message: `"${goal.building_id}" is a startup building of ${FILE.newStation}: a station starts with it and never constructs it, so the objective could never be done`,
          },
        ]
      }
      if (goal.kind !== 'building_upgraded') {
        return []
      }
      // An unknown building is reported by objective-references-exist.
      const maxLevel =
        goal.building_id === undefined
          ? highestMaxLevel
          : buildings.get(goal.building_id)?.max_level
      if (maxLevel === undefined || goal.level <= maxLevel) {
        return []
      }
      const what =
        goal.building_id === undefined
          ? `the highest max_level of ${FILE.buildings}`
          : `the max_level of "${goal.building_id}"`
      return [
        {
          file: FILE.objectives,
          path: [...path, 'level'],
          message: `level ${String(goal.level)} is above ${what}, ${String(maxLevel)}, so the objective could never be done`,
        },
      ]
    })
  },
}

export const objectivesFollowPrerequisites: ReferenceRule = {
  name: 'objectives-follow-prerequisites',
  description:
    'A player can do the objectives of objectives.json in their order: what each goal needs (the prerequisites of a building to build, a built building to upgrade, the factory of a blueprint at its unlock level, the rig dock for a rig, the Trade Dock for a sale) is a startup building of new-station.json or the building of an earlier objective.',
  check(config) {
    const buildings = buildingsById(config)
    const blueprintsById = new Map(
      config.blueprints.blueprints.map((blueprint) => [blueprint.id, blueprint]),
    )
    const firstWith = (key: 'rig' | 'freighter') =>
      config.buildings.buildings.find((building) => building.operational_rules?.[key] !== undefined)
    const levels = new Map(
      config.newStation.startup_buildings.map((startup) => [startup.building_id, startup.level]),
    )

    return objectiveGoals(config).flatMap(({ goal, path }): GameConfigIssue[] => {
      let needs: { buildingId: string; level: number }[] = []
      switch (goal.kind) {
        case 'rig_reaches_asteroid':
        case 'hub_sale': {
          const building = firstWith(goal.kind === 'hub_sale' ? 'freighter' : 'rig')
          needs = building === undefined ? [] : [{ buildingId: building.id, level: 1 }]
          break
        }
        case 'building_built':
          needs = (buildings.get(goal.building_id)?.unlock_prereqs.buildings_required ?? []).map(
            parseBuildingRequirement,
          )
          break
        case 'building_upgraded':
          needs = goal.building_id === undefined ? [] : [{ buildingId: goal.building_id, level: 1 }]
          break
        case 'factory_batch_finished': {
          const blueprint = blueprintsById.get(goal.blueprint_id)
          needs =
            blueprint === undefined
              ? []
              : [
                  {
                    buildingId: blueprint.building_id,
                    level: blueprint.unlock_prereqs.building_level_min,
                  },
                ]
          break
        }
      }

      const issues = needs
        .filter(({ buildingId, level }) => (levels.get(buildingId) ?? 0) < level)
        .map(({ buildingId, level }) => ({
          file: FILE.objectives,
          path,
          message: `needs "${buildingId}" at level ${String(level)}, which neither a startup building of ${FILE.newStation} nor an earlier objective provides`,
        }))

      const reached =
        goal.kind === 'building_built'
          ? { buildingId: goal.building_id, level: 1 }
          : goal.kind === 'building_upgraded' && goal.building_id !== undefined
            ? { buildingId: goal.building_id, level: goal.level }
            : null
      if (reached !== null) {
        levels.set(reached.buildingId, Math.max(levels.get(reached.buildingId) ?? 0, reached.level))
      }
      return issues
    })
  },
}

export const objectivesStayBelowContractGate: ReferenceRule = {
  name: 'objectives-stay-below-contract-gate',
  description:
    'No upgrade goal of objectives.json that the Trade Dock can complete asks for min_trade_dock_level of contracts.json or more, so the first session never leads to a contract (decision D30).',
  check(config) {
    const gate = config.contracts.min_trade_dock_level
    const dockIds = new Set(freighterBuildings(config).map(({ building }) => building.id))
    return objectiveGoals(config).flatMap(({ goal, path }): GameConfigIssue[] => {
      if (
        goal.kind !== 'building_upgraded' ||
        goal.level < gate ||
        (goal.building_id !== undefined && !dockIds.has(goal.building_id))
      ) {
        return []
      }
      return [
        {
          file: FILE.objectives,
          path: [...path, 'level'],
          message: `level ${String(goal.level)} is at least the contract gate, min_trade_dock_level ${String(gate)} of ${FILE.contracts}, and the Trade Dock can complete this goal: the first session must not lead to a contract (decision D30)`,
        },
      ]
    })
  },
}
