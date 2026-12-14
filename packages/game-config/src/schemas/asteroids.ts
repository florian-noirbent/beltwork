import { z } from 'zod'
import {
  formulaTextSchema,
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
 * Mining balancing inputs. Only `rig_slot_stat` is read by name today; the formulas are
 * documentation and are not evaluated (see roadmap section 1.3).
 */
export const miningRulesSchema = z.strictObject({
  base_cycle_sec: positiveNumberSchema,
  base_yield_per_cycle: positiveNumberSchema,
  distance_time_penalty_formula: formulaTextSchema,
  distance_metric: idSchema,
  distance_formula: formulaTextSchema,
  dock_rate_formula: formulaTextSchema,
  /** Building `level_scaling` stat that gives the number of rigs a station can run. */
  rig_slot_stat: idSchema,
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
  /** Relative weight in the weighted random choice at spawn time. */
  spawn_weight: positiveNumberSchema,
  /** Shown for scanned asteroids. Not applied to the haul yet. */
  yield_multiplier: positiveNumberSchema,
  /** Units an asteroid of this template holds when it spawns. */
  depletion_units: positiveIntSchema,
  composition: compositionSchema,
})

/** How the scanner building will affect discovery. Descriptive: not used by code yet. */
export const scannerIntegrationSchema = z.strictObject({
  asteroid_list_size_semantics: textSchema,
  rare_asteroid_chance_semantics: textSchema,
  spawn_time_effect: idSchema,
  /** Templates that count as rare. */
  rare_profile_ids: z.array(idSchema),
  /** Building `level_scaling` stat that gives the rare template bonus. */
  rare_chance_stat: idSchema,
})

/** Schema of `gameconfig/asteroids.json`: asteroid templates and mining balancing inputs. */
export const asteroidsConfigSchema = z
  .strictObject({
    mining_rules: miningRulesSchema,
    asteroid_templates: z
      .array(asteroidTemplateSchema)
      .min(1, 'must define at least one asteroid template'),
    scanner_integration: scannerIntegrationSchema,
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
    reportDuplicates(
      ctx,
      config.scanner_integration.rare_profile_ids,
      (index) => ['scanner_integration', 'rare_profile_ids', index],
      'rare profile id',
    )
  })

export type MiningRules = z.infer<typeof miningRulesSchema>
export type AsteroidComposition = z.infer<typeof compositionSchema>
export type AsteroidTemplate = z.infer<typeof asteroidTemplateSchema>
export type ScannerIntegration = z.infer<typeof scannerIntegrationSchema>
export type AsteroidsConfig = z.infer<typeof asteroidsConfigSchema>
