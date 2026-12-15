import { z } from 'zod'
import { nonNegativeNumberSchema, positiveIntSchema } from './common.js'

/** Rectangle that holds every station and asteroid, in world units. */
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
})

export const asteroidSpawnRulesSchema = z.strictObject({
  template_selection: z.literal('weighted_random'),
  /**
   * Descriptive: no code reads it. The game has no in-game replenishment of depleted asteroids
   * (roadmap item P5-04 adds it and removes this field), but the world bootstrap
   * (`npm run world:bootstrap`) tops the belt up to `target_non_depleted_asteroids` on every run,
   * so asteroids depleted since the last run are replaced then.
   */
  spawn_once: z.boolean(),
  /** Number of live asteroids that the world bootstrap (`npm run world:bootstrap`) tops up to. */
  target_non_depleted_asteroids: positiveIntSchema,
})

/** Schema of `gameconfig/map.json`: shared world bounds and spawn constraints. */
export const mapConfigSchema = z.strictObject({
  coordinate_system: z.literal('cartesian_2d'),
  world_bounds: worldBoundsSchema,
  spawn_constraints: spawnConstraintsSchema,
  station_spawn_rules: stationSpawnRulesSchema,
  asteroid_spawn_rules: asteroidSpawnRulesSchema,
})

export type WorldBoundsConfig = z.infer<typeof worldBoundsSchema>
export type SpawnConstraints = z.infer<typeof spawnConstraintsSchema>
export type StationSpawnRules = z.infer<typeof stationSpawnRulesSchema>
export type AsteroidSpawnRules = z.infer<typeof asteroidSpawnRulesSchema>
export type MapConfig = z.infer<typeof mapConfigSchema>
