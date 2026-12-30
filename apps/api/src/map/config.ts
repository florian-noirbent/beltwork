import type { GameCatalog } from '@beltwork/game-config'
import {
  levelOneScanRangeUnits,
  scannerRulesFromCatalog,
  type DriftSpeedRange,
  type Point,
  type SpawnDistances,
  type StationScanGuaranteeRule,
  type WorldBounds,
} from '@beltwork/domain'

const MS_PER_SECOND = 1000
const MS_PER_DAY = 24 * 60 * 60 * MS_PER_SECOND

/** From `gameconfig/map.json`, with the hub positions of `gameconfig/hubs.json`. */
export type MapRules = {
  worldBounds: WorldBounds
  spawnConstraints: {
    minStationToAsteroidDistance: number
    minAsteroidSeparation: number
    minHubDistance: number
  }
  stationSpawnRules: {
    avoidOverlapRadius: number
    minBorderDistance: number
  }
  /** See `isActiveStation`. */
  hideStationAfterMs: number
  asteroidSpawnRules: {
    targetNonDepletedAsteroids: number
    seed: string
    topUpIntervalMs: number
    /** In map units per hour. */
    driftSpeed: DriftSpeedRange
    /** `null` when it is off. */
    stationScanGuarantee: StationScanGuaranteeRule | null
  }
  /** New stations and asteroids keep `minHubDistance` from them. */
  hubPoints: Point[]
}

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
      driftSpeed: config.asteroid_spawn_rules.drift_speed_units_per_hour,
      stationScanGuarantee: stationScanGuaranteeRule(catalog),
    },
    hubPoints: catalog.config.hubs.hubs.map((hub) => ({ x: hub.x, y: hub.y })),
  }
}

function stationScanGuaranteeRule(catalog: GameCatalog): StationScanGuaranteeRule | null {
  const guarantee = catalog.config.map.asteroid_spawn_rules.station_scan_guarantee
  if (!guarantee.enabled) {
    return null
  }
  const rangeUnits = levelOneScanRangeUnits(scannerRulesFromCatalog(catalog))
  return rangeUnits === null
    ? null
    : {
        rangeUnits,
        minAsteroids: guarantee.min_asteroids,
        minAsteroidsAtCreation: guarantee.min_asteroids_at_creation,
      }
}

export function spawnDistances(rules: MapRules): SpawnDistances {
  return {
    minHubDistance: rules.spawnConstraints.minHubDistance,
    stationOverlapRadius: rules.stationSpawnRules.avoidOverlapRadius,
    minStationToAsteroidDistance: rules.spawnConstraints.minStationToAsteroidDistance,
    minAsteroidSeparation: rules.spawnConstraints.minAsteroidSeparation,
  }
}
