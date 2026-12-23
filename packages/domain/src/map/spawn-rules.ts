import type { Point } from '../geometry/point.js'
import type { DistanceRule, WorldBounds } from './placement.js'

/** The minimum distances of `gameconfig/map.json` that placement keeps, in world units. */
export type SpawnDistances = {
  /** Between a hub and any new station or asteroid (`spawn_constraints.min_hub_distance`). */
  minHubDistance: number
  /** Between a new station and an existing station (`station_spawn_rules.avoid_overlap_radius`). */
  stationOverlapRadius: number
  /** Between a station and an asteroid (`spawn_constraints.min_station_to_asteroid_distance`). */
  minStationToAsteroidDistance: number
  /** Between two asteroids (`spawn_constraints.min_asteroid_separation`). */
  minAsteroidSeparation: number
}

/** What is already on the map, which a new station or asteroid keeps its distance from. */
export type OccupiedMap = {
  hubs: readonly Point[]
  stations: readonly Point[]
  asteroids: readonly Point[]
}

/**
 * The part of the world where a new station may stand: the world bounds without the strip along
 * each side that is closer to it than the border distance. A station there keeps most of its scan
 * range inside the world, and none starts in a corner. Pass it to `findPointWithFallback` as its
 * bounds, so the fallback keeps the distance too.
 *
 * @param worldBounds Whole-number bounds of the world.
 * @param minBorderDistance Smallest distance from every side
 *   (`station_spawn_rules.min_border_distance`), a whole number that leaves at least one position,
 *   which the config check `station-spawn-area-has-room` requires.
 * @returns The bounds of the area. Its edge is exactly `minBorderDistance` from the sides.
 */
export function stationSpawnBounds(
  worldBounds: WorldBounds,
  minBorderDistance: number,
): WorldBounds {
  return {
    minX: worldBounds.minX + minBorderDistance,
    maxX: worldBounds.maxX - minBorderDistance,
    minY: worldBounds.minY + minBorderDistance,
    maxY: worldBounds.maxY - minBorderDistance,
  }
}

/**
 * The rules that place a new station, in the shape `findPointWithFallback` takes. The distance
 * from the hubs is required, so no station starts next to a hub even when the map is too crowded
 * for the other rules. The distances from stations and from asteroids may be dropped then.
 *
 * @param distances Minimum distances from the map config.
 * @param occupied Hubs, stations and asteroids already on the map.
 * @returns The required rules and the rules the fallback may drop.
 */
export function stationSpawnRules(
  distances: SpawnDistances,
  occupied: OccupiedMap,
): { requiredRules: DistanceRule[]; rules: DistanceRule[] } {
  return {
    requiredRules: [{ points: occupied.hubs, minDistance: distances.minHubDistance }],
    rules: [
      { points: occupied.stations, minDistance: distances.stationOverlapRadius },
      { points: occupied.asteroids, minDistance: distances.minStationToAsteroidDistance },
    ],
  }
}

/**
 * The rules that place a new asteroid, for `findConstrainedPoint`: away from the hubs, from the
 * stations and from the other asteroids. Every rule is required: an asteroid that cannot be placed
 * is not created.
 *
 * @param distances Minimum distances from the map config.
 * @param occupied Hubs, stations and asteroids already on the map, new asteroids included.
 * @returns The rules, all of which a position must meet.
 */
export function asteroidSpawnRules(
  distances: SpawnDistances,
  occupied: OccupiedMap,
): DistanceRule[] {
  return [
    { points: occupied.hubs, minDistance: distances.minHubDistance },
    { points: occupied.stations, minDistance: distances.minStationToAsteroidDistance },
    { points: occupied.asteroids, minDistance: distances.minAsteroidSeparation },
  ]
}
