import type { GameCatalog } from '@beltwork/game-config'
import type { WorldBounds } from '@beltwork/domain'

/**
 * World map settings from `gameconfig/map.json`, in the camelCase shape that the placement code
 * uses.
 */
export type MapRules = {
  worldBounds: WorldBounds
  spawnConstraints: {
    minStationToAsteroidDistance: number
    minAsteroidSeparation: number
  }
  stationSpawnRules: {
    avoidOverlapRadius: number
  }
  asteroidSpawnRules: {
    targetNonDepletedAsteroids: number
  }
}

/**
 * Reads the map settings from the catalog. Pure: the catalog is validated and loaded at boot.
 *
 * @param catalog Validated game catalog.
 * @returns Map settings for station and asteroid placement.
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
    },
    stationSpawnRules: {
      avoidOverlapRadius: config.station_spawn_rules.avoid_overlap_radius,
    },
    asteroidSpawnRules: {
      targetNonDepletedAsteroids: config.asteroid_spawn_rules.target_non_depleted_asteroids,
    },
  }
}
