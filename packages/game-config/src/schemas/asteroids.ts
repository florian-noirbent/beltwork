import { z } from 'zod'
import {
  iconFamilyShape,
  iconFieldsShape,
  idSchema,
  positiveIntSchema,
  positiveNumberSchema,
  reportDuplicates,
  textSchema,
} from './common.js'

/** Tolerance on the sum of a composition, to absorb floating point error in the JSON values. */
export const COMPOSITION_SUM_TOLERANCE = 1e-6

/**
 * The building stats that mining reads by name. A rig mines at the rig's
 * `mining_speed_units_per_min` times the `mining_rate_stat` of the docks at their level times the
 * asteroid template's `yield_multiplier` (roadmap item `P5-02`). It carries the `rig_cargo_stat` of
 * the docks at their level, rounded down to a whole unit.
 */
export const miningRulesSchema = z.strictObject({
  /** Building `level_scaling` stat that gives the number of rigs a station can run. */
  rig_slot_stat: idSchema,
  /** Building `level_scaling` stat that multiplies the mining speed of the docks' rig. */
  mining_rate_stat: idSchema,
  /** Building `level_scaling` stat that gives the units the docks' rig carries home at most. */
  rig_cargo_stat: idSchema,
})

/** Fraction of each resource in an asteroid's haul. Fractions are in [0, 1] and sum to 1. */
export const compositionSchema = z
  .record(idSchema, z.number().min(0).max(1))
  .superRefine((composition, ctx) => {
    const entries = Object.values(composition)
    if (entries.length === 0) {
      ctx.addIssue({ code: 'custom', message: 'must name at least one resource' })
      return
    }
    const sum = entries.reduce((total, fraction) => total + fraction, 0)
    if (Math.abs(sum - 1) > COMPOSITION_SUM_TOLERANCE) {
      ctx.addIssue({ code: 'custom', message: `fractions must sum to 1, got ${sum}` })
    }
  })

export const asteroidTemplateSchema = z.strictObject({
  id: idSchema,
  name: textSchema,
  ...iconFieldsShape,
  /**
   * How many looks the template's scanned asteroids have (`<icon>_v1.png` to `<icon>_v<n>.png`,
   * written by `scripts/generate-assets-openai.mjs`). The map picks one per asteroid from a hash of
   * its id. Absent means the one image `<icon>.png`. The game rules do not read it.
   */
  icon_variants: positiveIntSchema.optional(),
  /** Relative weight in the weighted random choice at spawn time. */
  spawn_weight: positiveNumberSchema,
  /**
   * Multiplies the mining speed of a rig at an asteroid of this template. Shown for scanned
   * asteroids.
   */
  yield_multiplier: positiveNumberSchema,
  /** Units an asteroid of this template holds when it spawns. */
  depletion_units: positiveIntSchema,
  composition: compositionSchema,
})

/**
 * The building stat that scanning reads by name (decision D18, roadmap item `P5-03`). A station
 * scans the asteroids within this stat of its built scanner, at the scanner's level, in map units.
 */
export const scanRulesSchema = z.strictObject({
  /** Building `level_scaling` stat that gives a station its scan range, in map units. */
  scan_range_stat: idSchema,
})

/** Schema of `gameconfig/asteroids.json`: asteroid templates and mining balancing inputs. */
export const asteroidsConfigSchema = z
  .strictObject({
    mining_rules: miningRulesSchema,
    asteroid_templates: z
      .array(asteroidTemplateSchema)
      .min(1, 'must define at least one asteroid template'),
    scan_rules: scanRulesSchema,
    ...iconFamilyShape,
  })
  .superRefine((config, ctx) => {
    const templateIds = config.asteroid_templates.map((template) => template.id)
    reportDuplicates(
      ctx,
      templateIds,
      (index) => ['asteroid_templates', index, 'id'],
      'template id',
    )
  })

export type MiningRules = z.infer<typeof miningRulesSchema>
export type AsteroidComposition = z.infer<typeof compositionSchema>
export type AsteroidTemplate = z.infer<typeof asteroidTemplateSchema>
export type ScanRules = z.infer<typeof scanRulesSchema>
export type AsteroidsConfig = z.infer<typeof asteroidsConfigSchema>
