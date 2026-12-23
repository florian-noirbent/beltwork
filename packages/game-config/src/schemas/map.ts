import { z } from 'zod'
import { nonNegativeNumberSchema, positiveIntSchema, textSchema } from './common.js'

/** Rectangle that holds every station, hub and asteroid, in world units. */
export const worldBoundsSchema = z
  .strictObject({
    min_x: z.number().int(),
    max_x: z.number().int(),
    min_y: z.number().int(),
    max_y: z.number().int(),
  })
  .superRefine((bounds, ctx) => {
    if (bounds.min_x >= bounds.max_x) {
      ctx.addIssue({ code: 'custom', path: ['max_x'], message: 'must be greater than min_x' })
    }
    if (bounds.min_y >= bounds.max_y) {
      ctx.addIssue({ code: 'custom', path: ['max_y'], message: 'must be greater than min_y' })
    }
  })

export const spawnConstraintsSchema = z.strictObject({
  /** Minimum distance between a new asteroid and any station. */
  min_station_to_asteroid_distance: nonNegativeNumberSchema,
  /** Minimum distance between two asteroids. */
  min_asteroid_separation: nonNegativeNumberSchema,
  /**
   * Minimum distance between a hub of `hubs.json` and any new station or asteroid. A reference
   * rule checks that the hubs leave room for placement with it.
   */
  min_hub_distance: nonNegativeNumberSchema,
})

export const stationSpawnRulesSchema = z.strictObject({
  mode: z.literal('random'),
  /** Minimum distance between a new station and existing stations. */
  avoid_overlap_radius: nonNegativeNumberSchema,
  /**
   * Minimum distance between a new station and every side of the world, in whole world units, so
   * that little of its scan range lies outside the world. A reference rule checks that the area it
   * leaves has room for stations.
   */
  min_border_distance: z.number().int().nonnegative(),
})

/**
 * When a station counts as inactive: it leaves the map and frees its place until its player
 * connects again.
 */
export const inactiveStationsSchema = z.strictObject({
  /** Days without a connection of the player after which their station is hidden. */
  hide_after_days: positiveIntSchema,
})

/**
 * The station scan guarantee (roadmap item `P5-04`): when
 * `enabled`, every belt top-up first places new asteroids so that each station has at least
 * `min_asteroids` asteroids that are not depleted within the level 1 scan range of the scanner.
 */
export const stationScanGuaranteeSchema = z.strictObject({
  /** Whether the top-up keeps the guarantee. */
  enabled: z.boolean(),
  /** Asteroids that are not depleted that each station keeps within its level 1 scan range. */
  min_asteroids: positiveIntSchema,
})

export const asteroidSpawnRulesSchema = z.strictObject({
  template_selection: z.literal('weighted_random'),
  /**
   * Number of asteroids that are not depleted that every belt top-up (the world bootstrap and the
   * world-scoped event `world.asteroid_belt.top_up.v1`) brings the belt up to.
   */
  target_non_depleted_asteroids: positiveIntSchema,
  /** With the instant of a top-up, it seeds the random source that places its new asteroids. */
  seed: textSchema,
  /** Time between two scheduled top-ups, in seconds. A depletion also triggers one at once. */
  top_up_interval_sec: positiveIntSchema,
  station_scan_guarantee: stationScanGuaranteeSchema,
})

/** Schema of `gameconfig/map.json`: shared world bounds and spawn constraints. */
export const mapConfigSchema = z.strictObject({
  coordinate_system: z.literal('cartesian_2d'),
  world_bounds: worldBoundsSchema,
  spawn_constraints: spawnConstraintsSchema,
  station_spawn_rules: stationSpawnRulesSchema,
  inactive_stations: inactiveStationsSchema,
  asteroid_spawn_rules: asteroidSpawnRulesSchema,
})

export type WorldBoundsConfig = z.infer<typeof worldBoundsSchema>
export type SpawnConstraints = z.infer<typeof spawnConstraintsSchema>
export type StationSpawnRules = z.infer<typeof stationSpawnRulesSchema>
export type InactiveStations = z.infer<typeof inactiveStationsSchema>
export type AsteroidSpawnRules = z.infer<typeof asteroidSpawnRulesSchema>
export type StationScanGuarantee = z.infer<typeof stationScanGuaranteeSchema>
export type MapConfig = z.infer<typeof mapConfigSchema>
