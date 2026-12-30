import { z } from 'zod'
import { nonNegativeNumberSchema, positiveIntSchema, textSchema } from './common.js'

const worldBoundsSchema = z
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

const spawnConstraintsSchema = z.strictObject({
  /** Between a new asteroid and any station. */
  min_station_to_asteroid_distance: nonNegativeNumberSchema,
  min_asteroid_separation: nonNegativeNumberSchema,
  /** Between a hub and any new station or asteroid. */
  min_hub_distance: nonNegativeNumberSchema,
})

const stationSpawnRulesSchema = z.strictObject({
  mode: z.literal('random'),
  /** Between a new station and existing stations. */
  avoid_overlap_radius: nonNegativeNumberSchema,
  /**
   * Between a new station and every side of the world, so that little of its scan range lies
   * outside.
   */
  min_border_distance: z.number().int().nonnegative(),
})

/** An inactive station leaves the map until its player connects again. */
const inactiveStationsSchema = z.strictObject({
  /** Days without a connection. */
  hide_after_days: positiveIntSchema,
})

/**
 * Every belt top-up first gives each station `min_asteroids` asteroids within the level 1 scan
 * range. The top-up that the creation of a station asks for gives that station
 * `min_asteroids_at_creation`.
 */
const stationScanGuaranteeSchema = z
  .strictObject({
    enabled: z.boolean(),
    min_asteroids: positiveIntSchema,
    min_asteroids_at_creation: positiveIntSchema,
  })
  .refine((guarantee) => guarantee.min_asteroids_at_creation >= guarantee.min_asteroids, {
    path: ['min_asteroids_at_creation'],
    message: 'must be at least min_asteroids',
  })

/** In map units per hour. Zero for both leaves the new asteroids where they appear. */
const driftSpeedSchema = z
  .strictObject({ min: nonNegativeNumberSchema, max: nonNegativeNumberSchema })
  .superRefine((speed, ctx) => {
    if (speed.min > speed.max) {
      ctx.addIssue({ code: 'custom', path: ['max'], message: 'must be at least min' })
    }
  })

const asteroidSpawnRulesSchema = z.strictObject({
  template_selection: z.literal('weighted_random'),
  /** What every belt top-up brings the belt up to. */
  target_non_depleted_asteroids: positiveIntSchema,
  /** With the instant of a top-up, it seeds the placement of the new asteroids. */
  seed: textSchema,
  /** A depletion also triggers a top-up at once. */
  top_up_interval_sec: positiveIntSchema,
  /** Each new asteroid draws its speed in this range, and any direction. */
  drift_speed_units_per_hour: driftSpeedSchema,
  station_scan_guarantee: stationScanGuaranteeSchema,
})

export const mapConfigSchema = z.strictObject({
  coordinate_system: z.literal('cartesian_2d'),
  world_bounds: worldBoundsSchema,
  spawn_constraints: spawnConstraintsSchema,
  station_spawn_rules: stationSpawnRulesSchema,
  inactive_stations: inactiveStationsSchema,
  asteroid_spawn_rules: asteroidSpawnRulesSchema,
})

export type WorldBoundsConfig = z.infer<typeof worldBoundsSchema>
