import type { GameCatalog } from '@beltwork/game-config'
import type { Point, SpawnDistances, WorldBounds } from '@beltwork/domain'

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
  }
  asteroidSpawnRules: {
    targetNonDepletedAsteroids: number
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
    },
    asteroidSpawnRules: {
      targetNonDepletedAsteroids: config.asteroid_spawn_rules.target_non_depleted_asteroids,
    },
    hubPoints: catalog.config.hubs.hubs.map((hub) => ({ x: hub.x, y: hub.y })),
  }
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
