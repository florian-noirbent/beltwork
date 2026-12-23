import { GAME_CONFIG_FILES, type GameConfig } from './files.js'
import type { GameConfigIssue } from './issues.js'
import {
  parseBuildingRequirement,
  type BuildingDefinition,
  type LevelScaling,
} from './schemas/buildings.js'
import {
  cyclerPathExtremes,
  minUnitsInTargetBand,
  templatePriceRange,
  type ContractTemplate,
} from './schemas/contracts.js'
import type { ResourceDefinition } from './schemas/resources.js'

/**
 * A cross-file (or cross-section) consistency check on a schema-valid config.
 *
 * Rules only read the config and return issues. They never throw, so every rule runs and all
 * problems are reported together. Add a rule by appending it to {@link REFERENCE_RULES}.
 */
export type ReferenceRule = {
  /** Stable name, used in tests and docs. */
  name: string
  /** One sentence that says what the rule enforces. */
  description: string
  check: (config: GameConfig) => GameConfigIssue[]
}

const FILE = {
  resources: GAME_CONFIG_FILES.resources.fileName,
  buildings: GAME_CONFIG_FILES.buildings.fileName,
  blueprints: GAME_CONFIG_FILES.blueprints.fileName,
  asteroids: GAME_CONFIG_FILES.asteroids.fileName,
  map: GAME_CONFIG_FILES.map.fileName,
  hubs: GAME_CONFIG_FILES.hubs.fileName,
  contracts: GAME_CONFIG_FILES.contracts.fileName,
  newStation: GAME_CONFIG_FILES.newStation.fileName,
  objectives: GAME_CONFIG_FILES.objectives.fileName,
  bots: GAME_CONFIG_FILES.bots.fileName,
  gameAssets: GAME_CONFIG_FILES.gameAssets.fileName,
  pageAssets: GAME_CONFIG_FILES.pageAssets.fileName,
} as const

/** Ids that a reference may point at, with a readable name for messages. */
class IdSet {
  private readonly ids: ReadonlySet<string>
  private readonly label: string
  private readonly sourceFile: string

  constructor(label: string, sourceFile: string, ids: Iterable<string>) {
    this.label = label
    this.sourceFile = sourceFile
    this.ids = new Set(ids)
  }

  has(id: string): boolean {
    return this.ids.has(id)
  }

  /** Message for a reference to an id that is not in the set. */
  unknown(id: string): string {
    const known = [...this.ids].sort().join(', ')
    return `unknown ${this.label} "${id}" (not defined in ${this.sourceFile}; known: ${known})`
  }
}

function resourceIds(config: GameConfig): IdSet {
  return new IdSet(
    'resource',
    FILE.resources,
    config.resources.resources.map((resource) => resource.id),
  )
}

function buildingIds(config: GameConfig): IdSet {
  return new IdSet(
    'building',
    FILE.buildings,
    config.buildings.buildings.map((building) => building.id),
  )
}

function levelScalingStats(config: GameConfig): IdSet {
  return new IdSet(
    'building level_scaling stat',
    FILE.buildings,
    config.buildings.buildings.flatMap((building) =>
      building.level_scaling.map((scaling) => scaling.stat),
    ),
  )
}

/**
 * Checks that every key of a resource map names a known resource.
 *
 * @returns One issue per unknown key, with the key as the last path segment.
 */
function checkResourceKeys(
  resources: IdSet,
  file: string,
  path: readonly PropertyKey[],
  map: Readonly<Record<string, unknown>> | undefined,
): GameConfigIssue[] {
  return Object.keys(map ?? {})
    .filter((resourceId) => !resources.has(resourceId))
    .map((resourceId) => ({
      file,
      path: [...path, resourceId],
      message: resources.unknown(resourceId),
    }))
}

export const startupResourcesExist: ReferenceRule = {
  name: 'startup-resources-exist',
  description: 'Every starting inventory line in new-station.json names a resource.',
  check(config) {
    const resources = resourceIds(config)
    return config.newStation.startup_resources.flatMap((line, index) =>
      resources.has(line.resource_key)
        ? []
        : [
            {
              file: FILE.newStation,
              path: ['startup_resources', index, 'resource_key'],
              message: resources.unknown(line.resource_key),
            },
          ],
    )
  },
}

export const startupBuildingsExist: ReferenceRule = {
  name: 'startup-buildings-exist',
  description:
    'Every startup building in new-station.json names a building, at a level that building can reach.',
  check(config) {
    const buildings = buildingIds(config)
    const maxLevelById = new Map(config.buildings.buildings.map((b) => [b.id, b.max_level]))
    return config.newStation.startup_buildings.flatMap((startup, index): GameConfigIssue[] => {
      if (!buildings.has(startup.building_id)) {
        return [
          {
            file: FILE.newStation,
            path: ['startup_buildings', index, 'building_id'],
            message: buildings.unknown(startup.building_id),
          },
        ]
      }
      const maxLevel = maxLevelById.get(startup.building_id) ?? 0
      if (startup.level > maxLevel) {
        return [
          {
            file: FILE.newStation,
            path: ['startup_buildings', index, 'level'],
            message: `${startup.building_id} level ${startup.level} is above its max_level ${maxLevel}`,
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
    const buildingsById = new Map(
      config.buildings.buildings.map((building) => [building.id, building]),
    )
    return config.newStation.startup_buildings.flatMap((startup, index) => {
      // An unknown building has no prerequisites to check: startup-buildings-exist reports it.
      const required = buildingsById.get(startup.building_id)?.unlock_prereqs.buildings_required
      return (required ?? [])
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

export const asteroidCompositionResourcesExist: ReferenceRule = {
  name: 'asteroid-composition-resources-exist',
  description: 'Every resource in an asteroid template composition is defined.',
  check(config) {
    const resources = resourceIds(config)
    return config.asteroids.asteroid_templates.flatMap((template, index) =>
      checkResourceKeys(
        resources,
        FILE.asteroids,
        ['asteroid_templates', index, 'composition'],
        template.composition,
      ),
    )
  },
}

/**
 * Every resource map that a level of a building can cost, with its issue path: the
 * `base_build_cost` of level 1, which `upgrade_curve` scales for every level, the `cost` of each
 * `level_extra_costs` entry, which the levels from its `from_level` add (roadmap item `P3-09`), and
 * the `cost` of each `stat_increase_costs` entry, which the levels at which its stat rises add
 * (roadmap item `P5-07`).
 *
 * @param building A building of `buildings.json`.
 * @param index Its index in `buildings`.
 * @returns The maps in config order.
 */
function buildingCostMaps(
  building: BuildingDefinition,
  index: number,
): { path: PropertyKey[]; cost: Readonly<Record<string, number>> }[] {
  return [
    { path: ['buildings', index, 'base_build_cost'], cost: building.base_build_cost },
    ...(building.level_extra_costs ?? []).map((extraCost, extraIndex) => ({
      path: ['buildings', index, 'level_extra_costs', extraIndex, 'cost'],
      cost: extraCost.cost,
    })),
    ...(building.stat_increase_costs ?? []).map((increaseCost, increaseIndex) => ({
      path: ['buildings', index, 'stat_increase_costs', increaseIndex, 'cost'],
      cost: increaseCost.cost,
    })),
  ]
}

export const buildingResourcesExist: ReferenceRule = {
  name: 'building-resources-exist',
  description: 'Every resource in a building build cost, extra level cost or upkeep is defined.',
  check(config) {
    const resources = resourceIds(config)
    return config.buildings.buildings.flatMap((building, index) => [
      ...buildingCostMaps(building, index).flatMap(({ path, cost }) =>
        checkResourceKeys(resources, FILE.buildings, path, cost),
      ),
      ...checkResourceKeys(
        resources,
        FILE.buildings,
        ['buildings', index, 'operational_rules', 'consumes_per_sec'],
        building.operational_rules?.consumes_per_sec,
      ),
    ])
  },
}

export const buildingPrerequisitesExist: ReferenceRule = {
  name: 'building-prerequisites-exist',
  description:
    'Every building prerequisite names another building, at a level that building can reach.',
  check(config) {
    const buildings = buildingIds(config)
    const maxLevelById = new Map(config.buildings.buildings.map((b) => [b.id, b.max_level]))
    return config.buildings.buildings.flatMap((building, buildingIndex) =>
      building.unlock_prereqs.buildings_required.flatMap((requirement, requirementIndex) => {
        const path = [
          'buildings',
          buildingIndex,
          'unlock_prereqs',
          'buildings_required',
          requirementIndex,
        ]
        const { buildingId, level } = parseBuildingRequirement(requirement)
        if (!buildings.has(buildingId)) {
          return [{ file: FILE.buildings, path, message: buildings.unknown(buildingId) }]
        }
        if (buildingId === building.id) {
          return [{ file: FILE.buildings, path, message: 'a building cannot require itself' }]
        }
        const maxLevel = maxLevelById.get(buildingId) ?? 0
        if (level > maxLevel) {
          return [
            {
              file: FILE.buildings,
              path,
              message: `requires ${buildingId} level ${level}, but its max_level is ${maxLevel}`,
            },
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
        issues.push({
          file: FILE.buildings,
          path: ['buildings', indexById.get(id) ?? 0, 'unlock_prereqs', 'buildings_required'],
          message: `prerequisite cycle: ${cycle.join(' -> ')}`,
        })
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

export const blueprintBuildingsExist: ReferenceRule = {
  name: 'blueprint-buildings-exist',
  description:
    'Every blueprint runs in a defined building and unlocks at a level that building can reach.',
  check(config) {
    const buildings = buildingIds(config)
    const maxLevelById = new Map(config.buildings.buildings.map((b) => [b.id, b.max_level]))
    return config.blueprints.blueprints.flatMap((blueprint, index): GameConfigIssue[] => {
      if (!buildings.has(blueprint.building_id)) {
        return [
          {
            file: FILE.blueprints,
            path: ['blueprints', index, 'building_id'],
            message: buildings.unknown(blueprint.building_id),
          },
        ]
      }
      const maxLevel = maxLevelById.get(blueprint.building_id) ?? 0
      const minLevel = blueprint.unlock_prereqs.building_level_min
      if (minLevel > maxLevel) {
        return [
          {
            file: FILE.blueprints,
            path: ['blueprints', index, 'unlock_prereqs', 'building_level_min'],
            message: `needs ${blueprint.building_id} level ${minLevel}, but its max_level is ${maxLevel}`,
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
          resources.has(item.resource_id)
            ? []
            : [
                {
                  file: FILE.blueprints,
                  path: ['blueprints', blueprintIndex, side, itemIndex, 'resource_id'],
                  message: resources.unknown(item.resource_id),
                },
              ],
        ),
      ),
    )
  },
}

export const statReferencesExist: ReferenceRule = {
  name: 'stat-references-exist',
  description:
    'Stats named by asteroids.json, blueprints.json and the station_constraints of buildings.json exist in some building level_scaling.',
  check(config) {
    const stats = levelScalingStats(config)
    const references: Array<{ file: string; path: PropertyKey[]; stat: string }> = [
      {
        file: FILE.asteroids,
        path: ['mining_rules', 'rig_slot_stat'],
        stat: config.asteroids.mining_rules.rig_slot_stat,
      },
      {
        file: FILE.asteroids,
        path: ['mining_rules', 'mining_rate_stat'],
        stat: config.asteroids.mining_rules.mining_rate_stat,
      },
      {
        file: FILE.asteroids,
        path: ['mining_rules', 'rig_cargo_stat'],
        stat: config.asteroids.mining_rules.rig_cargo_stat,
      },
      {
        file: FILE.asteroids,
        path: ['scan_rules', 'scan_range_stat'],
        stat: config.asteroids.scan_rules.scan_range_stat,
      },
      {
        file: FILE.blueprints,
        path: ['global_rules', 'speed_scaling_stat'],
        stat: config.blueprints.global_rules.speed_scaling_stat,
      },
      {
        file: FILE.blueprints,
        path: ['global_rules', 'efficiency_scaling_stat'],
        stat: config.blueprints.global_rules.efficiency_scaling_stat,
      },
      {
        file: FILE.buildings,
        path: ['station_constraints', 'storage_capacity_stat'],
        stat: config.buildings.station_constraints.storage_capacity_stat,
      },
      {
        file: FILE.buildings,
        path: ['station_constraints', 'power_generation_stat'],
        stat: config.buildings.station_constraints.power_generation_stat,
      },
      {
        file: FILE.buildings,
        path: ['station_constraints', 'heat_dissipation_stat'],
        stat: config.buildings.station_constraints.heat_dissipation_stat,
      },
      {
        file: FILE.buildings,
        path: ['station_constraints', 'factory_gate_stat'],
        stat: config.buildings.station_constraints.factory_gate_stat,
      },
    ]
    return references
      .filter((reference) => !stats.has(reference.stat))
      .map((reference) => ({
        file: reference.file,
        path: reference.path,
        message: stats.unknown(reference.stat),
      }))
  },
}

export const blueprintBuildingsScaleSpeed: ReferenceRule = {
  name: 'blueprint-buildings-scale-speed',
  description:
    'Every building that runs a blueprint has the level_scaling stat named by speed_scaling_stat.',
  check(config) {
    const speedStat = config.blueprints.global_rules.speed_scaling_stat
    const hostIds = new Set(config.blueprints.blueprints.map((blueprint) => blueprint.building_id))
    return config.buildings.buildings.flatMap((building, index) =>
      hostIds.has(building.id) &&
      !building.level_scaling.some((scaling) => scaling.stat === speedStat)
        ? [
            {
              file: FILE.buildings,
              path: ['buildings', index, 'level_scaling'],
              message: `runs blueprints but has no "${speedStat}" stat (blueprints.json global_rules.speed_scaling_stat)`,
            },
          ]
        : [],
    )
  },
}

/**
 * The power role of a building (ADR-0007, section 2): what decides its draw and its generation,
 * and also when it produces its active heat (section 5), so the heat rules read the same roles.
 *
 * - `factory`: some blueprint of `blueprints.json` runs in it.
 * - `rig_dock`: it has `operational_rules.rig`.
 * - `generator`: it scales the stat that `station_constraints.power_generation_stat` names.
 */
export type BuildingPowerRole = 'factory' | 'rig_dock' | 'generator'

/**
 * The power roles of each building of `buildings.json`, in the order of the file. A valid config
 * gives a building at most one (`building-power-keys-match-role`). The domain reads the roles the
 * same way when it builds its power rules.
 *
 * @param config A schema-valid config.
 * @returns The roles of each building, by building index.
 */
export function buildingPowerRoles(config: GameConfig): BuildingPowerRole[][] {
  const factoryIds = new Set(config.blueprints.blueprints.map((blueprint) => blueprint.building_id))
  const generationStat = config.buildings.station_constraints.power_generation_stat
  return config.buildings.buildings.map((building) => {
    const roles: BuildingPowerRole[] = []
    if (factoryIds.has(building.id)) {
      roles.push('factory')
    }
    if (building.operational_rules?.rig !== undefined) {
      roles.push('rig_dock')
    }
    if (building.level_scaling.some((scaling) => scaling.stat === generationStat)) {
      roles.push('generator')
    }
    return roles
  })
}

/** Watts in one kilowatt. Power is compared in whole watts, as the domain computes it. */
const WATTS_PER_KILOWATT = 1000

/**
 * A power in kW as whole watts, rounded half up, the way the domain rounds every power figure
 * (ADR-0007, section 3).
 */
function wholeWatts(kilowatts: number): number {
  return Math.round(kilowatts * WATTS_PER_KILOWATT)
}

export const buildingPowerKeysMatchRole: ReferenceRule = {
  name: 'building-power-keys-match-role',
  description:
    'Every building has at most one power role and exactly the power keys of that role: a factory has active_kw_scale_per_level and no active_kw, a rig dock has both and active_kw_per_rig, and a generator or any other building has none of them; only a generator has dry_power_kw.',
  check(config) {
    const roles = buildingPowerRoles(config)
    return config.buildings.buildings.flatMap((building, index): GameConfigIssue[] => {
      const buildingRoles = roles[index] ?? []
      const path = ['buildings', index]
      if (buildingRoles.length > 1) {
        return [
          {
            file: FILE.buildings,
            path,
            message: `has more than one power role (${buildingRoles.join(', ')}), so its draw is not defined`,
          },
        ]
      }
      const role = buildingRoles.at(0) ?? 'none'
      const roleName = role === 'none' ? 'a building without a power role' : `a ${role}`
      const expected = {
        active_kw: role === 'rig_dock',
        active_kw_per_rig: role === 'rig_dock',
        active_kw_scale_per_level: role === 'rig_dock' || role === 'factory',
      }
      const issues: GameConfigIssue[] = []
      for (const key of ['active_kw', 'active_kw_per_rig', 'active_kw_scale_per_level'] as const) {
        const present = building.power_rules[key] !== undefined
        if (present !== expected[key]) {
          issues.push({
            file: FILE.buildings,
            path: [...path, 'power_rules', key],
            message: present
              ? `${roleName} has no ${key} (ADR-0007, section 11)`
              : `${roleName} needs ${key} (ADR-0007, section 11)`,
          })
        }
      }
      const hasBaseline = building.operational_rules?.dry_power_kw !== undefined
      if (hasBaseline !== (role === 'generator')) {
        issues.push({
          file: FILE.buildings,
          path: [...path, 'operational_rules', 'dry_power_kw'],
          message: hasBaseline
            ? `only a generator has dry_power_kw, and this is ${roleName}`
            : 'a generator needs dry_power_kw, the power it gives without what it consumes (D17)',
        })
      }
      return issues
    })
  },
}

export const buildingHeatKeysMatchRole: ReferenceRule = {
  name: 'building-heat-keys-match-role',
  description:
    'Every building has exactly the heat keys of its role: a factory has active_hps_scale_per_level and no active_hps, a rig dock and a generator have both, and any other building has neither.',
  check(config) {
    const roles = buildingPowerRoles(config)
    return config.buildings.buildings.flatMap((building, index): GameConfigIssue[] => {
      const buildingRoles = roles[index] ?? []
      if (buildingRoles.length > 1) {
        // building-power-keys-match-role reports a building with more than one role.
        return []
      }
      const role = buildingRoles.at(0) ?? 'none'
      const roleName = role === 'none' ? 'a building without a power role' : `a ${role}`
      const expected = {
        active_hps: role === 'rig_dock' || role === 'generator',
        active_hps_scale_per_level: role !== 'none',
      }
      return (['active_hps', 'active_hps_scale_per_level'] as const).flatMap(
        (key): GameConfigIssue[] => {
          const present = building.heat_rules[key] !== undefined
          if (present === expected[key]) {
            return []
          }
          return [
            {
              file: FILE.buildings,
              path: ['buildings', index, 'heat_rules', key],
              message: present
                ? `${roleName} has no ${key} (ADR-0007, section 11)`
                : `${roleName} needs ${key} (ADR-0007, section 11)`,
            },
          ]
        },
      )
    })
  },
}

export const generatorsConsumeAboveBaseline: ReferenceRule = {
  name: 'generators-consume-above-baseline',
  description:
    'Every generator consumes a resource, and its generation stat at level 1 is at least its dry_power_kw, so water never lowers its output.',
  check(config) {
    const generationStat = config.buildings.station_constraints.power_generation_stat
    return config.buildings.buildings.flatMap((building, index): GameConfigIssue[] => {
      const generation = building.level_scaling.find((scaling) => scaling.stat === generationStat)
      if (generation === undefined) {
        return []
      }
      const issues: GameConfigIssue[] = []
      if (Object.keys(building.operational_rules?.consumes_per_sec ?? {}).length === 0) {
        issues.push({
          file: FILE.buildings,
          path: ['buildings', index, 'operational_rules', 'consumes_per_sec'],
          message: `scales ${generationStat}, so it is a generator and must consume a resource`,
        })
      }
      const baseline = building.operational_rules?.dry_power_kw
      // Level 1 has the base value in every form of level_scaling.
      if (baseline !== undefined && wholeWatts(generation.base) < wholeWatts(baseline)) {
        issues.push({
          file: FILE.buildings,
          path: ['buildings', index, 'operational_rules', 'dry_power_kw'],
          message: `is ${String(baseline)} kW, above the ${String(generation.base)} kW of ${generationStat} at level 1`,
        })
      }
      return issues
    })
  },
}

/**
 * The largest essential demand that one rig away can cause, in whole watts (ADR-0007, section 10):
 * the idle draw of every building that is neither a factory nor a rig dock, plus the active draw of
 * every rig dock with one rig away (`active_kw + active_kw_per_rig`, roadmap item `P5-07`) at the
 * level at which it draws most: its maximum level, or level 1 when its scale per level is below 1.
 * Each building's draw is rounded to whole watts on its own, as the domain rounds it.
 *
 * @param config A schema-valid config.
 * @returns Whole watts.
 */
export function largestEssentialDemandWatts(config: GameConfig): number {
  const roles = buildingPowerRoles(config)
  return config.buildings.buildings.reduce((sum, building, index) => {
    const buildingRoles = roles[index] ?? []
    if (buildingRoles.includes('factory')) {
      return sum
    }
    const { idle_kw, active_kw, active_kw_per_rig, active_kw_scale_per_level } =
      building.power_rules
    if (buildingRoles.includes('rig_dock')) {
      // The draw is monotonic in the level, so it is largest at level 1 or at the maximum level.
      const scale = Math.max(1, (active_kw_scale_per_level ?? 1) ** (building.max_level - 1))
      const oneRigAwayKw = (active_kw ?? 0) + (active_kw_per_rig ?? 0)
      return sum + wholeWatts(oneRigAwayKw * scale)
    }
    return sum + wholeWatts(idle_kw)
  }, 0)
}

export const launchBaselineCoversEssentialDemand: ReferenceRule = {
  name: 'launch-baseline-covers-essential-demand',
  description:
    'While station_constraints.launch_power_check is true, the dry_power_kw of every generator covers the largest essential demand that one rig away can cause, so power never keeps a dry station from launching a rig.',
  check(config) {
    if (!config.buildings.station_constraints.launch_power_check) {
      return []
    }
    const demand = largestEssentialDemandWatts(config)
    return config.buildings.buildings.flatMap((building, index): GameConfigIssue[] => {
      const baseline = building.operational_rules?.dry_power_kw
      if (baseline === undefined || wholeWatts(baseline) >= demand) {
        return []
      }
      return [
        {
          file: FILE.buildings,
          path: ['buildings', index, 'operational_rules', 'dry_power_kw'],
          message: `is ${String(wholeWatts(baseline))} W, below the ${String(demand)} W that the buildings other than the factories draw with a rig away and each rig dock at the level of its largest draw, while station_constraints.launch_power_check is true (ADR-0007, section 10)`,
        },
      ]
    })
  },
}

/**
 * The highest factory level that the life support gate can ever allow (roadmap item `P4-05`): the
 * stat that `station_constraints.factory_gate_stat` names, at the level of each building that scales
 * it where the stat is largest, rounded down, and the largest of those. Every form of
 * `level_scaling` is monotonic in the level, so that level is level 1 or the building's maximum
 * level.
 *
 * @param config A schema-valid config.
 * @returns A whole number, or 0 when no building scales the stat.
 */
export function largestFactoryLevelGate(config: GameConfig): number {
  const gateStat = config.buildings.station_constraints.factory_gate_stat
  return config.buildings.buildings.reduce((largest, building) => {
    const scaling = building.level_scaling.find((entry) => entry.stat === gateStat)
    return scaling === undefined
      ? largest
      : Math.max(
          largest,
          Math.floor(Math.max(scaling.base, statAtLevel(scaling, building.max_level))),
        )
  }, 0)
}

/**
 * The value of a `level_scaling` entry at a level, the formula of the domain's `evaluateStat`. The
 * domain may import only types from this package (ADR-0002), so each package keeps its copy, as
 * each keeps its own parser of prerequisites.
 */
function statAtLevel(scaling: LevelScaling, level: number): number {
  const levelsAboveFirst = level - 1
  if ('per_level_multiplier' in scaling) {
    return scaling.base * scaling.per_level_multiplier ** levelsAboveFirst
  }
  if ('per_level_add' in scaling) {
    return scaling.base + scaling.per_level_add * levelsAboveFirst
  }
  return (
    scaling.base +
    scaling.add_value * Math.floor(levelsAboveFirst / scaling.per_level_add_every_n_levels)
  )
}

export const factoryLevelsWithinGate: ReferenceRule = {
  name: 'factory-levels-within-gate',
  description:
    'The max_level of every factory is at most the largest level that the life support gate allows (station_constraints.factory_gate_stat at the maximum level of life support), so every factory level can be reached.',
  check(config) {
    const factoryIds = new Set(
      config.blueprints.blueprints.map((blueprint) => blueprint.building_id),
    )
    const gate = largestFactoryLevelGate(config)
    const gateStat = config.buildings.station_constraints.factory_gate_stat
    return config.buildings.buildings.flatMap((building, index): GameConfigIssue[] =>
      factoryIds.has(building.id) && building.max_level > gate
        ? [
            {
              file: FILE.buildings,
              path: ['buildings', index, 'max_level'],
              message: `is ${String(building.max_level)}, above the level ${String(gate)} that ${gateStat} allows a factory at the maximum level of life support, so the levels above it cannot be reached`,
            },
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
    return config.buildings.buildings.flatMap((building, index): GameConfigIssue[] =>
      (building.stat_increase_costs ?? []).flatMap((increaseCost, increaseIndex) => {
        const scaling = building.level_scaling.find((entry) => entry.stat === increaseCost.stat)
        if (scaling === undefined) {
          // The buildings schema reports a stat that the building does not scale.
          return []
        }
        // Every form of level_scaling is monotonic, so the stat rises at some level exactly when
        // it is larger at max_level than at level 1.
        if (statAtLevel(scaling, building.max_level) > scaling.base) {
          return []
        }
        return [
          {
            file: FILE.buildings,
            path: ['buildings', index, 'stat_increase_costs', increaseIndex, 'stat'],
            message: `${increaseCost.stat} never rises from level 1 to max_level ${String(building.max_level)}, so no level would pay this cost`,
          },
        ]
      }),
    )
  },
}

/**
 * The name the ledger gives the currency (ADR-0008). Credits are for trading only and never a
 * building cost (decision D8, decided by the owner on 2026-12-14), so no resource may take this id
 * and no building cost may name it.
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
    // A level costs the resources of level 1 (upgrade_curve scales the amounts only) and those of
    // the extra costs it has reached, so these are the only places a level cost can name credits.
    const costIssues = config.buildings.buildings.flatMap((building, index) =>
      buildingCostMaps(building, index)
        .filter(({ cost }) => Object.hasOwn(cost, CREDITS_ID))
        .map(({ path }) => ({ file: FILE.buildings, path: [...path, CREDITS_ID], message })),
    )
    return [...resourceIssues, ...costIssues]
  },
}

/**
 * The index of the Trade Dock in `buildings.json`: the building with `operational_rules.freighter`.
 *
 * @param config A schema-valid config.
 * @returns The indexes of every building that has a freighter. A valid config has exactly one.
 */
function freighterBuildingIndexes(config: GameConfig): number[] {
  return config.buildings.buildings.flatMap((building, index) =>
    building.operational_rules?.freighter === undefined ? [] : [index],
  )
}

export const tradeDockDefined: ReferenceRule = {
  name: 'trade-dock-defined',
  description:
    'Exactly one building has operational_rules.freighter: the Trade Dock, which a station needs to trade (ADR-0009, section 7).',
  check(config) {
    const [first, ...others] = freighterBuildingIndexes(config)
    if (first === undefined) {
      return [
        {
          file: FILE.buildings,
          path: ['buildings'],
          message:
            'no building has operational_rules.freighter, so no station could trade (ADR-0009, section 7)',
        },
      ]
    }
    const firstId = config.buildings.buildings[first]?.id ?? ''
    return others.map((index) => ({
      file: FILE.buildings,
      path: ['buildings', index, 'operational_rules', 'freighter'],
      message: `has a freighter, as "${firstId}" has: the Trade Dock must be one building`,
    }))
  },
}

export const tradeDockScalesItsStats: ReferenceRule = {
  name: 'trade-dock-scales-its-stats',
  description:
    'The Trade Dock, and no other building, scales the stats that hubs.json names: freighter_slot_stat in the stepped form with at least one freighter at level 1, and commission_rate_stat with a rate in [0, 1) at every level that never rises with the level.',
  check(config) {
    const { freighter_slot_stat: slotStat, commission_rate_stat: commissionStat } = config.hubs
    if (slotStat === commissionStat) {
      // One stat cannot be both, and checking it as either would only repeat this issue.
      return [
        {
          file: FILE.hubs,
          path: ['commission_rate_stat'],
          message: `names the same stat as freighter_slot_stat ("${slotStat}")`,
        },
      ]
    }
    const issues: GameConfigIssue[] = []
    const dockIndexes = new Set(freighterBuildingIndexes(config))
    config.buildings.buildings.forEach((building, index) => {
      const path = ['buildings', index, 'level_scaling']
      const slots = building.level_scaling.find((scaling) => scaling.stat === slotStat)
      const commission = building.level_scaling.find((scaling) => scaling.stat === commissionStat)
      if (!dockIndexes.has(index)) {
        for (const stat of [slots, commission]) {
          if (stat !== undefined) {
            issues.push({
              file: FILE.buildings,
              path,
              message: `scales "${stat.stat}", a Trade Dock stat of hubs.json, but has no freighter`,
            })
          }
        }
        return
      }
      if (slots === undefined || !('per_level_add_every_n_levels' in slots)) {
        issues.push({
          file: FILE.buildings,
          path,
          message: `needs "${slotStat}" (hubs.json freighter_slot_stat) in the stepped form, since it counts freighters`,
        })
      } else if (slots.base < 1) {
        issues.push({
          file: FILE.buildings,
          path,
          message: `"${slotStat}" is ${String(slots.base)} at level 1, so a station with a Trade Dock would have no freighter`,
        })
      }
      issues.push(...commissionRateIssues(commission, commissionStat, building.max_level, path))
    })
    return issues
  },
}

/**
 * Checks the commission stat of the Trade Dock: a rate in `[0, 1)` at every level, never rising
 * with the level. Each form of `level_scaling` is monotonic in the level, so the check reads the
 * growth field and the two end levels and evaluates no other level.
 */
function commissionRateIssues(
  commission: GameConfig['buildings']['buildings'][number]['level_scaling'][number] | undefined,
  commissionStat: string,
  maxLevel: number,
  path: PropertyKey[],
): GameConfigIssue[] {
  if (commission === undefined) {
    return [
      {
        file: FILE.buildings,
        path,
        message: `needs "${commissionStat}" (hubs.json commission_rate_stat), the commission rate on sales`,
      },
    ]
  }
  let lowest: number
  if ('per_level_multiplier' in commission) {
    if (commission.per_level_multiplier > 1) {
      return [risingCommission(commissionStat, path)]
    }
    lowest = commission.base * commission.per_level_multiplier ** (maxLevel - 1)
  } else if ('per_level_add' in commission) {
    if (commission.per_level_add > 0) {
      return [risingCommission(commissionStat, path)]
    }
    lowest = commission.base + commission.per_level_add * (maxLevel - 1)
  } else {
    // A stepped stat adds a whole number of at least 1, so it rises.
    return [risingCommission(commissionStat, path)]
  }
  if (!(commission.base >= 0 && commission.base < 1 && lowest >= 0)) {
    return [
      {
        file: FILE.buildings,
        path,
        message: `"${commissionStat}" runs from ${String(commission.base)} at level 1 to ${String(lowest)} at level ${String(maxLevel)}, outside [0, 1)`,
      },
    ]
  }
  return []
}

function risingCommission(commissionStat: string, path: PropertyKey[]): GameConfigIssue {
  return {
    file: FILE.buildings,
    path,
    message: `"${commissionStat}" rises with the level, and a higher Trade Dock level must never raise the commission (ADR-0009, section 7)`,
  }
}

export const scanRangeGrows: ReferenceRule = {
  name: 'scan-range-grows',
  description:
    'An enabled building scales the stat that asteroids.json scan_rules.scan_range_stat names, when any building does, and every building that scales it gives a range above 0 at level 1 that never falls with the level (decision D18).',
  check(config) {
    const stat = config.asteroids.scan_rules.scan_range_stat
    const scanners = config.buildings.buildings.flatMap((building, index) => {
      const scaling = building.level_scaling.find((entry) => entry.stat === stat)
      return scaling === undefined ? [] : [{ building, index, scaling }]
    })
    const issues: GameConfigIssue[] = scanners.flatMap(({ index, scaling }) => {
      const path = ['buildings', index, 'level_scaling']
      if (!(scaling.base > 0)) {
        return [
          {
            file: FILE.buildings,
            path,
            message: `"${stat}" is ${String(scaling.base)} at level 1, so the scanner would scan nothing`,
          },
        ]
      }
      const falls =
        ('per_level_multiplier' in scaling && scaling.per_level_multiplier < 1) ||
        ('per_level_add' in scaling && scaling.per_level_add < 0)
      return falls
        ? [
            {
              file: FILE.buildings,
              path,
              message: `"${stat}" falls with the level, and an upgrade must never shrink the scan range`,
            },
          ]
        : []
    })
    // A stat that no building scales is reported by stat-references-exist.
    if (scanners.length > 0 && !scanners.some(({ building }) => building.enabled)) {
      issues.push({
        file: FILE.asteroids,
        path: ['scan_rules', 'scan_range_stat'],
        message: `no enabled building scales "${stat}", so no station could scan an asteroid or launch a rig`,
      })
    }
    return issues
  },
}

export const stationScanGuaranteeFits: ReferenceRule = {
  name: 'station-scan-guarantee-fits',
  description:
    'When map.json asteroid_spawn_rules.station_scan_guarantee is enabled, the smallest scan range at level 1 of the buildings that scale scan_rules.scan_range_stat is above spawn_constraints.min_station_to_asteroid_distance, so the disk the guarantee fills leaves room for an asteroid (roadmap item P5-04).',
  check(config) {
    if (!config.map.asteroid_spawn_rules.station_scan_guarantee.enabled) {
      return []
    }
    const stat = config.asteroids.scan_rules.scan_range_stat
    const levelOneRanges = config.buildings.buildings.flatMap((building) => {
      const scaling = building.level_scaling.find((entry) => entry.stat === stat)
      return scaling === undefined ? [] : [scaling.base]
    })
    // No scanner is reported by stat-references-exist, a range of 0 or less by scan-range-grows.
    if (levelOneRanges.length === 0 || levelOneRanges.some((range) => !(range > 0))) {
      return []
    }
    const range = Math.min(...levelOneRanges)
    const keepOut = config.map.spawn_constraints.min_station_to_asteroid_distance
    return range > keepOut
      ? []
      : [
          {
            file: FILE.map,
            path: ['asteroid_spawn_rules', 'station_scan_guarantee', 'enabled'],
            message: `the level 1 scan range (${String(range)}) is not above min_station_to_asteroid_distance (${String(keepOut)}), so no asteroid can be placed within the range of a station`,
          },
        ]
  },
}

export const hubCommodityResourcesExist: ReferenceRule = {
  name: 'hub-commodity-resources-exist',
  description: 'Every commodity of a hub in hubs.json names a resource.',
  check(config) {
    const resources = resourceIds(config)
    return config.hubs.hubs.flatMap((hub, hubIndex) =>
      hub.commodities.flatMap((commodity, commodityIndex) =>
        resources.has(commodity.resource_id)
          ? []
          : [
              {
                file: FILE.hubs,
                path: ['hubs', hubIndex, 'commodities', commodityIndex, 'resource_id'],
                message: resources.unknown(commodity.resource_id),
              },
            ],
      ),
    )
  },
}

export const hubPositionsInsideWorld: ReferenceRule = {
  name: 'hub-positions-inside-world',
  description: 'Every hub in hubs.json lies inside the world bounds of map.json, edges included.',
  check(config) {
    const { min_x, max_x, min_y, max_y } = config.map.world_bounds
    const axes = [
      { key: 'x', min: min_x, max: max_x },
      { key: 'y', min: min_y, max: max_y },
    ] as const
    return config.hubs.hubs.flatMap((hub, hubIndex) =>
      axes
        .filter((axis) => hub[axis.key] < axis.min || hub[axis.key] > axis.max)
        .map((axis) => ({
          file: FILE.hubs,
          path: ['hubs', hubIndex, axis.key],
          message: `${String(hub[axis.key])} is outside the world bounds of ${FILE.map} (${axis.key} from ${String(axis.min)} to ${String(axis.max)})`,
        })),
    )
  },
}

/**
 * The largest share of the world positions that the hub exclusion disks may hold together.
 * Placement draws random positions and keeps those that meet its rules, so with at most half of
 * the positions excluded, at least half of the draws pass the hub rule and a fallback that keeps
 * only that rule almost never runs out of attempts. It is a bound on the config, not a game value.
 */
export const MAX_HUB_EXCLUSION_SHARE = 0.5

/**
 * Half the diagonal of a grid cell. Positions are whole numbers, so a disk can hold more of them
 * than its area: a disk of radius 0.1 around a position has almost no area and still excludes
 * that position. Each excluded position owns the unit square centred on it, the squares do not
 * overlap, and they all lie in the disk widened by this much, so the area of the widened disk is
 * an upper bound of the positions a disk excludes.
 */
const HALF_CELL_DIAGONAL = Math.SQRT1_2

/**
 * An upper bound of the positions that the disks of radius `min_hub_distance` around the hubs
 * exclude. The sum is at least their number, whatever the overlaps and whatever part of a disk lies
 * outside the area it is compared with, so the bound is safe without more geometry.
 */
function hubExcludedPositionsBound(config: GameConfig): number {
  const radius = config.map.spawn_constraints.min_hub_distance
  // A distance of zero excludes nothing, not even the position of the hub.
  if (radius === 0) {
    return 0
  }
  const widenedRadius = radius + HALF_CELL_DIAGONAL
  return config.hubs.hubs.length * Math.PI * widenedRadius * widenedRadius
}

export const hubDistanceLeavesRoom: ReferenceRule = {
  name: 'hub-distance-leaves-room',
  description:
    'The disks of radius min_hub_distance around the hubs, widened by half a grid cell diagonal, have areas that add up to at most half of the whole-number positions in the world bounds of map.json, overlaps counted twice.',
  check(config) {
    const { min_x, max_x, min_y, max_y } = config.map.world_bounds
    const radius = config.map.spawn_constraints.min_hub_distance
    // The bounds are inclusive, so a side from 0 to 10 has 11 positions.
    const worldPositions = (max_x - min_x + 1) * (max_y - min_y + 1)
    const excludedPositionsBound = hubExcludedPositionsBound(config)
    if (excludedPositionsBound <= MAX_HUB_EXCLUSION_SHARE * worldPositions) {
      return []
    }
    return [
      {
        file: FILE.map,
        path: ['spawn_constraints', 'min_hub_distance'],
        message: `the ${String(config.hubs.hubs.length)} hubs of ${FILE.hubs} exclude disks of radius ${String(radius)} that can hold up to ${excludedPositionsBound.toFixed(0)} positions, more than ${String(MAX_HUB_EXCLUSION_SHARE)} of the ${String(worldPositions)} positions of the world`,
      },
    ]
  },
}

export const stationSpawnAreaHasRoom: ReferenceRule = {
  name: 'station-spawn-area-has-room',
  description:
    'station_spawn_rules.min_border_distance of map.json leaves positions inside the world bounds for new stations, and the disks of radius min_hub_distance around the hubs, bounded as in hub-distance-leaves-room, hold at most half of them.',
  check(config) {
    const { min_x, max_x, min_y, max_y } = config.map.world_bounds
    const border = config.map.station_spawn_rules.min_border_distance
    const width = Math.max(max_x - min_x + 1 - 2 * border, 0)
    const height = Math.max(max_y - min_y + 1 - 2 * border, 0)
    const positions = width * height
    const excluded = hubExcludedPositionsBound(config)
    if (positions > 0 && excluded <= MAX_HUB_EXCLUSION_SHARE * positions) {
      return []
    }
    return [
      {
        file: FILE.map,
        path: ['station_spawn_rules', 'min_border_distance'],
        message:
          positions === 0
            ? `a distance of ${String(border)} from every side of the world leaves no position for a station`
            : `a distance of ${String(border)} from every side of the world leaves ${String(positions)} positions for stations, and the disks around the hubs can hold up to ${excluded.toFixed(0)} of them, more than ${String(MAX_HUB_EXCLUSION_SHARE)}`,
      },
    ]
  },
}

/** The tag that a resource needs to be requested by a contract (ADR-0011, section 3). */
export const CONTRACT_RESOURCE_TAG = 'advanced_component'

/**
 * Every template of `contracts.json` with its path, and the resource it names when that resource
 * exists. A rule that needs the resource skips a template without one: `contract-resources-exist`
 * reports it.
 */
function contractTemplates(config: GameConfig): {
  template: ContractTemplate
  path: PropertyKey[]
  resource: ResourceDefinition | undefined
}[] {
  const resourcesById = new Map(
    config.resources.resources.map((resource) => [resource.id, resource]),
  )
  return config.contracts.issuers.flatMap((issuer, issuerIndex) =>
    issuer.templates.map((template, templateIndex) => ({
      template,
      path: ['issuers', issuerIndex, 'templates', templateIndex],
      resource: resourcesById.get(template.resource_id),
    })),
  )
}

export const contractIssuersExist: ReferenceRule = {
  name: 'contract-issuers-exist',
  description: 'Every issuing hub of contracts.json names a hub of hubs.json.',
  check(config) {
    const hubs = new IdSet(
      'hub',
      FILE.hubs,
      config.hubs.hubs.map((hub) => hub.id),
    )
    return config.contracts.issuers.flatMap((issuer, index) =>
      hubs.has(issuer.hub_id)
        ? []
        : [
            {
              file: FILE.contracts,
              path: ['issuers', index, 'hub_id'],
              message: hubs.unknown(issuer.hub_id),
            },
          ],
    )
  },
}

export const contractResourcesExist: ReferenceRule = {
  name: 'contract-resources-exist',
  description: `Every template of contracts.json names a resource of resources.json that carries the tag ${CONTRACT_RESOURCE_TAG}.`,
  check(config) {
    const resources = resourceIds(config)
    return contractTemplates(config).flatMap(({ template, path, resource }): GameConfigIssue[] => {
      const issuePath = [...path, 'resource_id']
      if (resource === undefined) {
        return [
          {
            file: FILE.contracts,
            path: issuePath,
            message: resources.unknown(template.resource_id),
          },
        ]
      }
      if (!resource.tags.includes(CONTRACT_RESOURCE_TAG)) {
        return [
          {
            file: FILE.contracts,
            path: issuePath,
            message: `"${resource.id}" has no tag ${CONTRACT_RESOURCE_TAG} in ${FILE.resources}, and contracts request advanced components only`,
          },
        ]
      }
      return []
    })
  },
}

export const contractSeedPricesInRange: ReferenceRule = {
  name: 'contract-seed-prices-in-range',
  description:
    'Every template of contracts.json has a price range that holds a whole number of credits, and its seed_price_credits lies in it: from ceil(reference * min_price_permille / 1000) to floor(reference * max_price_permille / 1000), where the reference is the base_value_credits of the resource.',
  check(config) {
    return contractTemplates(config).flatMap(({ template, path, resource }) => {
      if (resource === undefined) {
        return []
      }
      const range = templatePriceRange(resource.base_value_credits, config.contracts)
      const seed = template.seed_price_credits
      if (seed >= range.minCredits && seed <= range.maxCredits) {
        return []
      }
      if (range.minCredits > range.maxCredits) {
        return [
          {
            file: FILE.contracts,
            path: [...path, 'resource_id'],
            message: `the price range of "${resource.id}" holds no whole number of credits (reference value ${String(resource.base_value_credits)}, from ${String(range.minCredits)} to ${String(range.maxCredits)})`,
          },
        ]
      }
      return [
        {
          file: FILE.contracts,
          path: [...path, 'seed_price_credits'],
          message: `${String(seed)} is outside the price range of "${resource.id}", ${String(range.minCredits)} to ${String(range.maxCredits)} credits (reference value ${String(resource.base_value_credits)})`,
        },
      ]
    })
  },
}

export const contractBudgetsFillTargetBand: ReferenceRule = {
  name: 'contract-budgets-fill-target-band',
  description:
    'Every base_budget_credits of contracts.json, times min_daily_active_players, buys at least ceil(1000 / (1000 - target_fill_permille)) units at the highest price of its template, so that the smallest contract has a whole demand in the target band.',
  check(config) {
    const { min_daily_active_players: minPlayers, target_fill_permille } = config.contracts
    const units = minUnitsInTargetBand(target_fill_permille)
    return contractTemplates(config).flatMap(({ template, path, resource }) => {
      if (resource === undefined) {
        return []
      }
      const { maxCredits } = templatePriceRange(resource.base_value_credits, config.contracts)
      const smallestBudget = template.base_budget_credits * minPlayers
      const needed = units * maxCredits
      if (smallestBudget >= needed) {
        return []
      }
      return [
        {
          file: FILE.contracts,
          path: [...path, 'base_budget_credits'],
          message: `the smallest budget, ${String(smallestBudget)} credits (base_budget_credits times min_daily_active_players ${String(minPlayers)}), buys fewer than ${String(units)} units at the highest price of "${resource.id}", ${String(maxCredits)} credits: it needs at least ${String(needed)}`,
        },
      ]
    })
  },
}

export const contractGateIsTradeDockLevel: ReferenceRule = {
  name: 'contract-gate-is-trade-dock-level',
  description:
    'min_trade_dock_level of contracts.json is a level the Trade Dock (the building with operational_rules.freighter) can reach.',
  check(config) {
    const level = config.contracts.min_trade_dock_level
    return freighterBuildingIndexes(config).flatMap((index) => {
      const dock = config.buildings.buildings[index]
      if (dock === undefined || level <= dock.max_level) {
        return []
      }
      return [
        {
          file: FILE.contracts,
          path: ['min_trade_dock_level'],
          message: `${String(level)} is above the max_level ${String(dock.max_level)} of the Trade Dock "${dock.id}", so no station could deliver`,
        },
      ]
    })
  },
}

export const freighterOutrunsCycler: ReferenceRule = {
  name: 'freighter-outruns-cycler',
  description:
    'The freighter of the Trade Dock is faster than the fastest cycler the map of map.json and the edge margin of contracts.json allow, so that a freighter always meets the cycler (ADR-0011, section 7).',
  check(config) {
    const { highestSpeedUnitsPerMin } = cyclerPathExtremes(
      config.map.world_bounds,
      config.contracts.cycler.edge_margin_permille,
    )
    return freighterBuildingIndexes(config).flatMap((index) => {
      const dock = config.buildings.buildings[index]
      const speed = dock?.operational_rules?.freighter?.move_speed_units_per_min
      if (dock === undefined || speed === undefined || speed > highestSpeedUnitsPerMin) {
        return []
      }
      return [
        {
          file: FILE.buildings,
          path: ['buildings', index, 'operational_rules', 'freighter', 'move_speed_units_per_min'],
          message: `${String(speed)} units per minute is not faster than the fastest cycler, ${highestSpeedUnitsPerMin.toFixed(4)} units per minute on the map of ${FILE.map}, so a freighter could never meet it`,
        },
      ]
    })
  },
}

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
      if (
        (goal.kind === 'building_built' || goal.kind === 'building_upgraded') &&
        goal.building_id !== undefined &&
        !buildings.has(goal.building_id)
      ) {
        return [
          {
            file: FILE.objectives,
            path: [...path, 'building_id'],
            message: buildings.unknown(goal.building_id),
          },
        ]
      }
      if (goal.kind === 'factory_batch_finished' && !blueprints.has(goal.blueprint_id)) {
        return [
          {
            file: FILE.objectives,
            path: [...path, 'blueprint_id'],
            message: blueprints.unknown(goal.blueprint_id),
          },
        ]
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
    const maxLevelById = new Map(config.buildings.buildings.map((b) => [b.id, b.max_level]))
    const highestMaxLevel = Math.max(...maxLevelById.values())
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
        goal.building_id === undefined ? highestMaxLevel : maxLevelById.get(goal.building_id)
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
    const buildingsById = new Map(
      config.buildings.buildings.map((building) => [building.id, building]),
    )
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
          needs = (
            buildingsById.get(goal.building_id)?.unlock_prereqs.buildings_required ?? []
          ).map(parseBuildingRequirement)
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
    const dockIds = new Set(
      freighterBuildingIndexes(config).flatMap((index) => {
        const dock = config.buildings.buildings[index]
        return dock === undefined ? [] : [dock.id]
      }),
    )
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

export const assetIdsUnique: ReferenceRule = {
  name: 'asset-ids-unique',
  description:
    'Icon ids and generated asset ids are unique across all files, as are asset output paths.',
  check(config) {
    type Owner = { file: string; path: PropertyKey[] }
    const sources: Array<{ file: string; key: string; entries: ReadonlyArray<{ icon: string }> }> =
      [
        { file: FILE.resources, key: 'resources', entries: config.resources.resources },
        { file: FILE.buildings, key: 'buildings', entries: config.buildings.buildings },
        { file: FILE.blueprints, key: 'blueprints', entries: config.blueprints.blueprints },
        {
          file: FILE.asteroids,
          key: 'asteroid_templates',
          entries: config.asteroids.asteroid_templates,
        },
      ]
    const assetLists = [
      { file: FILE.gameAssets, key: 'game_assets', assets: config.gameAssets.game_assets },
      { file: FILE.pageAssets, key: 'page_assets', assets: config.pageAssets.page_assets },
    ]

    const issues: GameConfigIssue[] = []
    const claim = (seen: Map<string, Owner>, value: string, owner: Owner, label: string) => {
      const first = seen.get(value)
      if (first === undefined) {
        seen.set(value, owner)
        return
      }
      // Duplicates inside one file are reported by that file's schema.
      if (first.file === owner.file) {
        return
      }
      issues.push({
        file: owner.file,
        path: owner.path,
        message: `${label} "${value}" is already used in ${first.file}`,
      })
    }

    const assetIds = new Map<string, Owner>()
    for (const source of sources) {
      source.entries.forEach((entry, index) =>
        claim(
          assetIds,
          entry.icon,
          { file: source.file, path: [source.key, index, 'icon'] },
          'asset id',
        ),
      )
    }
    const outputPaths = new Map<string, Owner>()
    for (const list of assetLists) {
      list.assets.forEach((asset, index) => {
        claim(assetIds, asset.id, { file: list.file, path: [list.key, index, 'id'] }, 'asset id')
        claim(
          outputPaths,
          asset.output_path,
          { file: list.file, path: [list.key, index, 'output_path'] },
          'output path',
        )
      })
    }
    return issues
  },
}

/** The lists of a bot strategy whose entries name a resource in `resource`. */
const BOT_STRATEGY_RESOURCE_LINES = ['produce', 'sell', 'buy'] as const

export const botStrategiesExist: ReferenceRule = {
  name: 'bot-strategies-exist',
  description:
    'Every default strategy in bots.json names known buildings, at levels they can reach, known resources, and the resources of contracts to deliver.',
  check(config) {
    const resources = resourceIds(config)
    const buildings = buildingIds(config)
    const maxLevelById = new Map(config.buildings.buildings.map((b) => [b.id, b.max_level]))
    const contractResources = new IdSet(
      'contract resource',
      FILE.contracts,
      config.contracts.issuers.flatMap((issuer) =>
        issuer.templates.map((template) => template.resource_id),
      ),
    )
    return Object.entries(config.bots.default_strategies).flatMap(([archetype, strategy]) => {
      const issue = (path: readonly PropertyKey[], message: string): GameConfigIssue => ({
        file: FILE.bots,
        path: ['default_strategies', archetype, ...path],
        message,
      })
      const unknownIn = (ids: IdSet, list: string, entries: readonly string[]) =>
        entries.flatMap((id, index) => (ids.has(id) ? [] : [issue([list, index], ids.unknown(id))]))
      return [
        ...strategy.build.flatMap(({ building, level }, index) => {
          if (!buildings.has(building)) {
            return [issue(['build', index, 'building'], buildings.unknown(building))]
          }
          const maxLevel = maxLevelById.get(building) ?? 0
          return level > maxLevel
            ? [issue(['build', index, 'level'], `level ${level} is above the maximum ${maxLevel}`)]
            : []
        }),
        ...BOT_STRATEGY_RESOURCE_LINES.flatMap((list) =>
          unknownIn(
            resources,
            list,
            strategy[list].map((line) => line.resource),
          ),
        ),
        ...unknownIn(resources, 'mine', strategy.mine),
        ...unknownIn(contractResources, 'deliver', strategy.deliver),
      ]
    })
  },
}

/** Every reference rule, in the order they run. */
export const REFERENCE_RULES: readonly ReferenceRule[] = [
  startupResourcesExist,
  startupBuildingsExist,
  startupBuildingPrerequisitesMet,
  asteroidCompositionResourcesExist,
  buildingResourcesExist,
  buildingPrerequisitesExist,
  buildingPrerequisitesAcyclic,
  blueprintBuildingsExist,
  blueprintResourcesExist,
  statReferencesExist,
  blueprintBuildingsScaleSpeed,
  buildingPowerKeysMatchRole,
  buildingHeatKeysMatchRole,
  generatorsConsumeAboveBaseline,
  launchBaselineCoversEssentialDemand,
  factoryLevelsWithinGate,
  statIncreaseCostsArePaid,
  buildingCostsHoldNoCredits,
  tradeDockDefined,
  tradeDockScalesItsStats,
  scanRangeGrows,
  stationScanGuaranteeFits,
  hubCommodityResourcesExist,
  hubPositionsInsideWorld,
  hubDistanceLeavesRoom,
  stationSpawnAreaHasRoom,
  contractIssuersExist,
  contractResourcesExist,
  contractSeedPricesInRange,
  contractBudgetsFillTargetBand,
  contractGateIsTradeDockLevel,
  freighterOutrunsCycler,
  objectiveReferencesExist,
  objectiveGoalsReachable,
  objectivesFollowPrerequisites,
  objectivesStayBelowContractGate,
  botStrategiesExist,
  assetIdsUnique,
]

/**
 * Runs reference rules on a schema-valid config.
 *
 * @param config Config whose files all passed their schema.
 * @param rules Rules to run. Defaults to {@link REFERENCE_RULES}.
 * @returns Every issue found by every rule.
 */
export function checkReferences(
  config: GameConfig,
  rules: readonly ReferenceRule[] = REFERENCE_RULES,
): GameConfigIssue[] {
  return rules.flatMap((rule) => rule.check(config))
}
