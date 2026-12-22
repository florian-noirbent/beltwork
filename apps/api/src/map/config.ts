import type { GameCatalog } from '@beltwork/game-config'
import {
  levelOneScanRangeUnits,
  scannerRulesFromCatalog,
  type Point,
  type SpawnDistances,
  type StationScanGuaranteeRule,
  type WorldBounds,
} from '@beltwork/domain'

const MS_PER_SECOND = 1000
const MS_PER_DAY = 24 * 60 * 60 * MS_PER_SECOND

/**
 * World map settings from `gameconfig/map.json`, with the hub positions of `gameconfig/hubs.json`,
 * in the camelCase shape that the placement code uses.
 */
export type MapRules = {
  worldBounds: WorldBounds
  spawnConstraints: {
    minStationToAsteroidDistance: number
    minAsteroidSeparation: number
    minHubDistance: number
  }
  stationSpawnRules: {
    avoidOverlapRadius: number
    /** Smallest distance between a new station and every side of the world. */
    minBorderDistance: number
  }
  /**
   * Time without a connection of its player after which a station is inactive, in milliseconds
   * (`isActiveStation`).
   */
  hideStationAfterMs: number
  asteroidSpawnRules: {
    targetNonDepletedAsteroids: number
    /** Seeds the belt top-ups, with the instant of each (`asteroidBeltTopUpSeed`). */
    seed: string
    /** Time between two scheduled belt top-ups, in milliseconds. */
    topUpIntervalMs: number
    /**
     * The station scan guarantee with its range, the level 1 scan range of the scanner rules
     * (`levelOneScanRangeUnits`), or `null` when it is off.
     */
    stationScanGuarantee: StationScanGuaranteeRule | null
  }
  /** Positions of the hubs, which new stations and asteroids keep `minHubDistance` from. */
  hubPoints: Point[]
}

/**
 * Reads the map settings from the catalog. Pure: the catalog is validated and loaded at boot.
 *
 * @param catalog Validated game catalog.
 * @returns Map settings and hub positions for station and asteroid placement.
 */
export function mapRules(catalog: GameCatalog): MapRules {
  const config = catalog.config.map
  return {
    worldBounds: {
      minX: config.world_bounds.min_x,
      maxX: config.world_bounds.max_x,
      minY: config.world_bounds.min_y,
      maxY: config.world_bounds.max_y,
    },
    spawnConstraints: {
      minStationToAsteroidDistance: config.spawn_constraints.min_station_to_asteroid_distance,
      minAsteroidSeparation: config.spawn_constraints.min_asteroid_separation,
      minHubDistance: config.spawn_constraints.min_hub_distance,
    },
    stationSpawnRules: {
      avoidOverlapRadius: config.station_spawn_rules.avoid_overlap_radius,
      minBorderDistance: config.station_spawn_rules.min_border_distance,
    },
    hideStationAfterMs: config.inactive_stations.hide_after_days * MS_PER_DAY,
    asteroidSpawnRules: {
      targetNonDepletedAsteroids: config.asteroid_spawn_rules.target_non_depleted_asteroids,
      seed: config.asteroid_spawn_rules.seed,
      topUpIntervalMs: config.asteroid_spawn_rules.top_up_interval_sec * MS_PER_SECOND,
      stationScanGuarantee: stationScanGuaranteeRule(catalog),
    },
    hubPoints: catalog.config.hubs.hubs.map((hub) => ({ x: hub.x, y: hub.y })),
  }
}

/**
 * The station scan guarantee of `map.json` as the belt top-up applies it: its count, and the
 * level 1 scan range of the scanner rules as its range.
 *
 * @param catalog Validated game catalog.
 * @returns The rule, or `null` when the guarantee is off or, which the config check
 *   `stat-references-exist` refuses, no building scans.
 */
function stationScanGuaranteeRule(catalog: GameCatalog): StationScanGuaranteeRule | null {
  const guarantee = catalog.config.map.asteroid_spawn_rules.station_scan_guarantee
  if (!guarantee.enabled) {
    return null
  }
  const rangeUnits = levelOneScanRangeUnits(scannerRulesFromCatalog(catalog))
  return rangeUnits === null ? null : { rangeUnits, minAsteroids: guarantee.min_asteroids }
}

/**
 * The minimum distances that placement keeps, in the shape of the domain spawn rules.
 *
 * @param rules Map settings from `mapRules`.
 * @returns The distances for `stationSpawnRules` and `asteroidSpawnRules`.
 */
export function spawnDistances(rules: MapRules): SpawnDistances {
  return {
    minHubDistance: rules.spawnConstraints.minHubDistance,
    stationOverlapRadius: rules.stationSpawnRules.avoidOverlapRadius,
    minStationToAsteroidDistance: rules.spawnConstraints.minStationToAsteroidDistance,
    minAsteroidSeparation: rules.spawnConstraints.minAsteroidSeparation,
  }
}
