import type { GameConfig } from '../files.js'
import type { GameConfigIssue } from '../issues.js'
import { buildingIssue, buildingsScaling, FILE, resourceIds, type ReferenceRule } from './shared.js'

export const asteroidCompositionResourcesExist: ReferenceRule = {
  name: 'asteroid-composition-resources-exist',
  description: 'Every resource in an asteroid template composition is defined.',
  check(config) {
    const resources = resourceIds(config)
    return config.asteroids.asteroid_templates.flatMap((template, index) =>
      resources.checkKeys(template.composition, FILE.asteroids, [
        'asteroid_templates',
        index,
        'composition',
      ]),
    )
  },
}

export const scanRangeGrows: ReferenceRule = {
  name: 'scan-range-grows',
  description:
    'An enabled building scales the stat that asteroids.json scan_rules.scan_range_stat names, when any building does, and every building that scales it gives a range above 0 at level 1 that never falls with the level (decision D18).',
  check(config) {
    const stat = config.asteroids.scan_rules.scan_range_stat
    const scanners = buildingsScaling(config, stat)
    const issues: GameConfigIssue[] = scanners.flatMap(({ index, scaling }) => {
      if (!(scaling.base > 0)) {
        return [
          buildingIssue(
            index,
            ['level_scaling'],
            `"${stat}" is ${String(scaling.base)} at level 1, so the scanner would scan nothing`,
          ),
        ]
      }
      const falls =
        ('per_level_multiplier' in scaling && scaling.per_level_multiplier < 1) ||
        ('per_level_add' in scaling && scaling.per_level_add < 0)
      return falls
        ? [
            buildingIssue(
              index,
              ['level_scaling'],
              `"${stat}" falls with the level, and an upgrade must never shrink the scan range`,
            ),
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
    const levelOneRanges = buildingsScaling(config, stat).map(({ scaling }) => scaling.base)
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
        resources.check(commodity.resource_id, FILE.hubs, [
          'hubs',
          hubIndex,
          'commodities',
          commodityIndex,
          'resource_id',
        ]),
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
 * exclude. Overlaps count twice, and parts of a disk outside the world count too.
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
