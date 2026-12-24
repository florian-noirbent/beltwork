import type { Point } from '../geometry/point.js'
import type { DistanceRule, WorldBounds } from './placement.js'

export type SpawnDistances = {
  minHubDistance: number
  stationOverlapRadius: number
  minStationToAsteroidDistance: number
  minAsteroidSeparation: number
}

type OccupiedMap = {
  hubs: readonly Point[]
  stations: readonly Point[]
  asteroids: readonly Point[]
}

/**
 * The world without a strip along each side, so that a new station keeps most of its scan range
 * inside the world.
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

/** The distance from the hubs is required. The other distances may be dropped on a crowded map. */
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

/** Every rule is required: an asteroid that cannot be placed is not created. */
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
