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

/** Absorbs the floating-point error of the JSON values. */
const COMPOSITION_SUM_TOLERANCE = 1e-6

/**
 * The stats of the mining docks that mining reads. The mining rate is the rig's speed times
 * `mining_rate_stat` times the asteroid's `yield_multiplier`.
 */
const miningRulesSchema = z.strictObject({
  /** The number of rigs a station can run. */
  rig_slot_stat: idSchema,
  mining_rate_stat: idSchema,
  /** The units a rig carries home at most. */
  rig_cargo_stat: idSchema,
})

/** Fractions in [0, 1] that sum to 1. */
const compositionSchema = z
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

const asteroidTemplateSchema = z.strictObject({
  id: idSchema,
  name: textSchema,
  ...iconFieldsShape,
  /**
   * How many images the template has (`<icon>_v1.png` to `<icon>_v<n>.png`). The map picks one per
   * asteroid. Absent means `<icon>.png`.
   */
  icon_variants: positiveIntSchema.optional(),
  spawn_weight: positiveNumberSchema,
  /** Multiplies the mining speed of a rig. */
  yield_multiplier: positiveNumberSchema,
  /** Units an asteroid holds when it spawns. */
  depletion_units: positiveIntSchema,
  composition: compositionSchema,
})

const scanRulesSchema = z.strictObject({
  /** The stat that gives the scan range, in map units. */
  scan_range_stat: idSchema,
})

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
export type AsteroidTemplate = z.infer<typeof asteroidTemplateSchema>
