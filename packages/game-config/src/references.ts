import { GAME_CONFIG_FILES, type GameConfig } from './files.js'
import type { GameConfigIssue } from './issues.js'
import { parseBuildingRequirement } from './schemas/buildings.js'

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
  newStation: GAME_CONFIG_FILES.newStation.fileName,
  gameAssets: GAME_CONFIG_FILES.gameAssets.fileName,
  pageAssets: GAME_CONFIG_FILES.pageAssets.fileName,
} as const

/** Ids that a reference may point at, with a readable name for messages. */
class IdSet {
  private readonly ids: ReadonlySet<string>

  constructor(
    private readonly label: string,
    private readonly sourceFile: string,
    ids: Iterable<string>,
  ) {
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

export const buildingResourcesExist: ReferenceRule = {
  name: 'building-resources-exist',
  description: 'Every resource in a building build cost or upkeep is defined.',
  check(config) {
    const resources = resourceIds(config)
    return config.buildings.buildings.flatMap((building, index) => [
      ...checkResourceKeys(
        resources,
        FILE.buildings,
        ['buildings', index, 'base_build_cost'],
        building.base_build_cost,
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

export const rareAsteroidProfilesExist: ReferenceRule = {
  name: 'rare-asteroid-profiles-exist',
  description: 'Every rare profile id in scanner_integration names an asteroid template.',
  check(config) {
    const templates = new IdSet(
      'asteroid template',
      FILE.asteroids,
      config.asteroids.asteroid_templates.map((template) => template.id),
    )
    return config.asteroids.scanner_integration.rare_profile_ids.flatMap((templateId, index) =>
      templates.has(templateId)
        ? []
        : [
            {
              file: FILE.asteroids,
              path: ['scanner_integration', 'rare_profile_ids', index],
              message: templates.unknown(templateId),
            },
          ],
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
        path: ['scanner_integration', 'rare_chance_stat'],
        stat: config.asteroids.scanner_integration.rare_chance_stat,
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

export const hubDistanceLeavesRoom: ReferenceRule = {
  name: 'hub-distance-leaves-room',
  description:
    'The disks of radius min_hub_distance around the hubs, widened by half a grid cell diagonal, have areas that add up to at most half of the whole-number positions in the world bounds of map.json, overlaps counted twice.',
  check(config) {
    const { min_x, max_x, min_y, max_y } = config.map.world_bounds
    const radius = config.map.spawn_constraints.min_hub_distance
    // A distance of zero excludes nothing, not even the position of the hub.
    if (radius === 0) {
      return []
    }
    // The bounds are inclusive, so a side from 0 to 10 has 11 positions.
    const worldPositions = (max_x - min_x + 1) * (max_y - min_y + 1)
    // The sum is at least the number of positions the disks exclude, whatever the overlaps and
    // whatever part of a disk lies outside the world, so the bound is safe without more geometry.
    const widenedRadius = radius + HALF_CELL_DIAGONAL
    const excludedPositionsBound = config.hubs.hubs.length * Math.PI * widenedRadius * widenedRadius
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

/** Every reference rule, in the order they run. */
export const REFERENCE_RULES: readonly ReferenceRule[] = [
  startupResourcesExist,
  asteroidCompositionResourcesExist,
  buildingResourcesExist,
  buildingPrerequisitesExist,
  buildingPrerequisitesAcyclic,
  blueprintBuildingsExist,
  blueprintResourcesExist,
  rareAsteroidProfilesExist,
  statReferencesExist,
  blueprintBuildingsScaleSpeed,
  hubCommodityResourcesExist,
  hubPositionsInsideWorld,
  hubDistanceLeavesRoom,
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
