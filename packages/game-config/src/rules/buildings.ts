import type { GameConfig } from '../files.js'
import type { GameConfigIssue } from '../issues.js'
import {
  parseBuildingRequirement,
  requirementsOfLevel,
  type BuildingDefinition,
} from '../schemas/buildings.js'
import {
  buildingIds,
  buildingIssue,
  buildingsById,
  buildingsScaling,
  factoryIds,
  FILE,
  IdSet,
  resourceIds,
  statAtLevel,
  type ReferenceRule,
} from './shared.js'

/** Every resource map that a level of a building can cost, with its path inside the building. */
function buildingCostMaps(
  building: BuildingDefinition,
): { path: PropertyKey[]; cost: Readonly<Record<string, number>> }[] {
  return [
    { path: ['base_build_cost'], cost: building.base_build_cost },
    ...(building.level_extra_costs ?? []).map(({ cost }, index) => ({
      path: ['level_extra_costs', index, 'cost'],
      cost,
    })),
    ...(building.stat_increase_costs ?? []).map(({ cost }, index) => ({
      path: ['stat_increase_costs', index, 'cost'],
      cost,
    })),
  ]
}

export const buildingResourcesExist: ReferenceRule = {
  name: 'building-resources-exist',
  description: 'Every resource in a building build cost, extra level cost or upkeep is defined.',
  check(config) {
    const resources = resourceIds(config)
    return config.buildings.buildings.flatMap((building, index) =>
      [
        ...buildingCostMaps(building),
        {
          path: ['operational_rules', 'consumes_per_sec'],
          cost: building.operational_rules?.consumes_per_sec ?? {},
        },
        {
          path: ['operational_rules', 'thruster', 'consumes_per_unit'],
          cost: building.operational_rules?.thruster?.consumes_per_unit ?? {},
        },
      ].flatMap(({ path, cost }) =>
        resources.checkKeys(cost, FILE.buildings, ['buildings', index, ...path]),
      ),
    )
  },
}

/**
 * The name the ledger gives the currency (ADR-0008). Credits are for trading only and never a
 * building cost (decision D8), so no resource may take this id and no building cost may name it.
 */
export const CREDITS_ID = 'credits'

export const buildingCostsHoldNoCredits: ReferenceRule = {
  name: 'building-costs-hold-no-credits',
  description:
    'No resource is named credits and no building cost names credits: buildings and upgrades cost resources and time, never credits (D8).',
  check(config) {
    const message = `credits are for trading only and never a building cost (decision D8, ADR-0008)`
    const resourceIssues = config.resources.resources.flatMap((resource, index) =>
      resource.id === CREDITS_ID
        ? [{ file: FILE.resources, path: ['resources', index, 'id'], message }]
        : [],
    )
    const costIssues = config.buildings.buildings.flatMap((building, index) =>
      buildingCostMaps(building)
        .filter(({ cost }) => Object.hasOwn(cost, CREDITS_ID))
        .map(({ path }) => buildingIssue(index, [...path, CREDITS_ID], message)),
    )
    return [...resourceIssues, ...costIssues]
  },
}

/** The unlock and upgrade prerequisites, each with its path inside the building. */
function buildingRequirements(
  building: BuildingDefinition,
): { path: PropertyKey[]; requirement: string }[] {
  return [
    { path: ['unlock_prereqs'], ...building.unlock_prereqs },
    ...(building.upgrade_prereqs ?? []).map((prereq, index) => ({
      path: ['upgrade_prereqs', index],
      ...prereq,
    })),
  ].flatMap(({ path, buildings_required: required }) =>
    required.map((requirement, index) => ({
      path: [...path, 'buildings_required', index],
      requirement,
    })),
  )
}

export const buildingPrerequisitesExist: ReferenceRule = {
  name: 'building-prerequisites-exist',
  description:
    'Every building prerequisite names another building, at a level that building can reach.',
  check(config) {
    const ids = buildingIds(config)
    const buildings = buildingsById(config)
    return config.buildings.buildings.flatMap((building, index) =>
      buildingRequirements(building).flatMap(({ path, requirement }) => {
        const { buildingId, level } = parseBuildingRequirement(requirement)
        const required = buildings.get(buildingId)
        if (required === undefined) {
          return ids.check(buildingId, FILE.buildings, ['buildings', index, ...path])
        }
        if (buildingId === building.id) {
          return [buildingIssue(index, path, 'a building cannot require itself')]
        }
        if (level > required.max_level) {
          return [
            buildingIssue(
              index,
              path,
              `requires ${buildingId} level ${level}, but its max_level is ${required.max_level}`,
            ),
          ]
        }
        return []
      }),
    )
  },
}

export const buildingPrerequisitesAcyclic: ReferenceRule = {
  name: 'building-prerequisites-acyclic',
  description: 'Building prerequisites form no cycle, so every building can be unlocked.',
  check(config) {
    const requiredById = new Map(
      config.buildings.buildings.map((building) => [
        building.id,
        building.unlock_prereqs.buildings_required
          .map((requirement) => parseBuildingRequirement(requirement).buildingId)
          .filter((id) => id !== building.id),
      ]),
    )
    const indexById = new Map(config.buildings.buildings.map((b, index) => [b.id, index]))
    const state = new Map<string, 'visiting' | 'done'>()
    const issues: GameConfigIssue[] = []

    const visit = (id: string, trail: string[]): void => {
      const current = state.get(id)
      if (current === 'done') {
        return
      }
      if (current === 'visiting') {
        const cycle = [...trail.slice(trail.indexOf(id)), id]
        issues.push(
          buildingIssue(
            indexById.get(id) ?? 0,
            ['unlock_prereqs', 'buildings_required'],
            `prerequisite cycle: ${cycle.join(' -> ')}`,
          ),
        )
        return
      }
      state.set(id, 'visiting')
      for (const requiredId of requiredById.get(id) ?? []) {
        if (requiredById.has(requiredId)) {
          visit(requiredId, [...trail, id])
        }
      }
      state.set(id, 'done')
    }

    for (const id of requiredById.keys()) {
      visit(id, [])
    }
    return issues
  },
}

export const buildingLevelsReachable: ReferenceRule = {
  name: 'building-levels-reachable',
  description:
    'A station can bring every building to its max_level: no unlock or upgrade prerequisites wait for each other.',
  check(config) {
    const buildings = config.buildings.buildings
    const known = buildingsById(config)
    const levels = new Map(buildings.map(({ id }) => [id, 0]))
    // What the other rules report counts as met here.
    const isMet = (building: BuildingDefinition, requirement: string): boolean => {
      const { buildingId, level } = parseBuildingRequirement(requirement)
      const required = known.get(buildingId)
      return (
        required === undefined ||
        buildingId === building.id ||
        level > required.max_level ||
        (levels.get(buildingId) ?? 0) >= level
      )
    }
    const unmet = (building: BuildingDefinition): string[] =>
      requirementsOfLevel(building, (levels.get(building.id) ?? 0) + 1).filter(
        (requirement) => !isMet(building, requirement),
      )

    let hasRisen = true
    while (hasRisen) {
      hasRisen = false
      for (const building of buildings) {
        const level = levels.get(building.id) ?? 0
        if (level < building.max_level && unmet(building).length === 0) {
          levels.set(building.id, level + 1)
          hasRisen = true
        }
      }
    }

    return buildings.flatMap((building, index) => {
      const level = levels.get(building.id) ?? 0
      return level >= building.max_level
        ? []
        : [
            buildingIssue(
              index,
              [],
              `no station can bring it to level ${String(level + 1)}: it requires ${unmet(building).join(', ')}, which require it first`,
            ),
          ]
    })
  },
}

export const statReferencesExist: ReferenceRule = {
  name: 'stat-references-exist',
  description:
    'Stats named by asteroids.json, blueprints.json and the station_constraints of buildings.json exist in some building level_scaling.',
  check(config) {
    const stats = new IdSet(
      'building level_scaling stat',
      FILE.buildings,
      config.buildings.buildings.flatMap((building) =>
        building.level_scaling.map((scaling) => scaling.stat),
      ),
    )
    const checkSection = <Key extends string>(
      file: string,
      section: string,
      rules: Readonly<Record<NoInfer<Key>, string>>,
      keys: readonly Key[],
    ) => keys.flatMap((key) => stats.check(rules[key], file, [section, key]))
    return [
      ...checkSection(FILE.asteroids, 'mining_rules', config.asteroids.mining_rules, [
        'rig_slot_stat',
        'mining_rate_stat',
        'rig_cargo_stat',
      ]),
      ...checkSection(FILE.asteroids, 'scan_rules', config.asteroids.scan_rules, [
        'scan_range_stat',
      ]),
      ...checkSection(FILE.blueprints, 'global_rules', config.blueprints.global_rules, [
        'speed_scaling_stat',
        'efficiency_scaling_stat',
      ]),
      ...checkSection(FILE.buildings, 'station_constraints', config.buildings.station_constraints, [
        'storage_capacity_stat',
        'power_generation_stat',
        'heat_dissipation_stat',
        'factory_gate_stat',
      ]),
    ]
  },
}

/**
 * The highest factory level that the life support gate can ever allow: the largest value, rounded
 * down, of the stat that `station_constraints.factory_gate_stat` names.
 *
 * @returns A whole number, or 0 when no building scales the stat.
 */
export function largestFactoryLevelGate(config: GameConfig): number {
  const gateStat = config.buildings.station_constraints.factory_gate_stat
  return Math.max(
    0,
    ...buildingsScaling(config, gateStat).map(({ building, scaling }) =>
      // The stat may fall with the level, so it is largest at level 1 or at the maximum level.
      Math.floor(Math.max(scaling.base, statAtLevel(scaling, building.max_level))),
    ),
  )
}

export const factoryLevelsWithinGate: ReferenceRule = {
  name: 'factory-levels-within-gate',
  description:
    'The max_level of every factory is at most the largest level that the life support gate allows (station_constraints.factory_gate_stat at the maximum level of life support), so every factory level can be reached.',
  check(config) {
    const factories = factoryIds(config)
    const gate = largestFactoryLevelGate(config)
    const gateStat = config.buildings.station_constraints.factory_gate_stat
    return config.buildings.buildings.flatMap((building, index) =>
      factories.has(building.id) && building.max_level > gate
        ? [
            buildingIssue(
              index,
              ['max_level'],
              `is ${String(building.max_level)}, above the level ${String(gate)} that ${gateStat} allows a factory at the maximum level of life support, so the levels above it cannot be reached`,
            ),
          ]
        : [],
    )
  },
}

export const statIncreaseCostsArePaid: ReferenceRule = {
  name: 'stat-increase-costs-are-paid',
  description:
    'The stat of every stat_increase_costs entry rises at some level of its building from 2 to max_level, so some level pays the cost.',
  check(config) {
    return config.buildings.buildings.flatMap((building, index) =>
      (building.stat_increase_costs ?? []).flatMap(({ stat }, increaseIndex) => {
        const scaling = building.level_scaling.find((entry) => entry.stat === stat)
        // The buildings schema reports a stat that the building does not scale. A stat is monotonic
        // in the level, so it rises at some level when it is larger at max_level than at level 1.
        if (scaling === undefined || statAtLevel(scaling, building.max_level) > scaling.base) {
          return []
        }
        return [
          buildingIssue(
            index,
            ['stat_increase_costs', increaseIndex, 'stat'],
            `${stat} never rises from level 1 to max_level ${String(building.max_level)}, so no level would pay this cost`,
          ),
        ]
      }),
    )
  },
}
