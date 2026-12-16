import { z } from 'zod'
import {
  iconFamilyShape,
  iconFieldsShape,
  idSchema,
  positiveNumberSchema,
  reportDuplicates,
  textSchema,
} from './common.js'

/**
 * The least `base_value_credits` of any resource. Credits are whole numbers (D3, D8) and the
 * price of a trade line is rounded by at most one credit, so with a unit worth at least 100
 * credits that rounding is at most one percent of the reference value of one unit (roadmap `P6-10a`, ADR-0009).
 */
export const MIN_BASE_VALUE_CREDITS = 100

/** Category tags of a resource. `raw` resources come from asteroids, the others are produced. */
export const resourceTagSchema = z.enum(['raw', 'component', 'advanced_component'])

/** Cubic centimetres in one cubic metre. Storage counts volumes in whole cm3 (ADR-0007, section 3). */
export const CUBIC_CENTIMETRES_PER_CUBIC_METRE = 1_000_000

/**
 * How far a volume in cm3 may lie from a whole number and still count as that whole number. A
 * decimal such as `0.0007` has no exact binary form, so its product with
 * {@link CUBIC_CENTIMETRES_PER_CUBIC_METRE} can miss the whole number by a tiny amount.
 */
const WHOLE_CM3_TOLERANCE = 1e-6

/**
 * Whether a volume in cubic metres is a whole number of cubic centimetres, such as `0.0007` (700
 * cm3) and unlike `0.0000015` (1.5 cm3).
 *
 * @param volumeM3 A volume in cubic metres.
 * @returns `true` when `volumeM3 * 1 000 000` is a whole number.
 */
export function isWholeCubicCentimetres(volumeM3: number): boolean {
  const cm3 = volumeM3 * CUBIC_CENTIMETRES_PER_CUBIC_METRE
  return Math.abs(cm3 - Math.round(cm3)) <= WHOLE_CM3_TOLERANCE
}

export const resourceDefinitionSchema = z.strictObject({
  id: idSchema,
  name: textSchema,
  ...iconFieldsShape,
  tags: z.array(resourceTagSchema).min(1, 'must list at least one tag'),
  /** Mass of one unit. Descriptive: mass is not a storage constraint (ADR-0007, section 8). */
  base_mass_kg: positiveNumberSchema,
  /**
   * Room one unit takes in storage, a whole number of cubic centimetres given in m3 (ADR-0007,
   * section 8). Read by the storage rules of the domain.
   */
  base_volume_m3: positiveNumberSchema.refine(
    isWholeCubicCentimetres,
    'must be a whole number of cubic centimetres (a multiple of 0.000001 m3)',
  ),
  /**
   * Reference value of one unit, in whole credits, at least {@link MIN_BASE_VALUE_CREDITS}. Hub
   * base prices and contract rewards are set around it. The creation of a contract week reads it as
   * the reference value of a template's price range, and the net worth leaderboard as the value of
   * one unit (ADR-0012).
   */
  base_value_credits: z
    .number()
    .int()
    .min(MIN_BASE_VALUE_CREDITS, `must be at least ${String(MIN_BASE_VALUE_CREDITS)} credits`),
})

/** Schema of `gameconfig/resources.json`: the item and resource catalog. */
export const resourcesConfigSchema = z
  .strictObject({
    resources: z.array(resourceDefinitionSchema).min(1, 'must define at least one resource'),
    ...iconFamilyShape,
  })
  .superRefine((config, ctx) => {
    reportDuplicates(
      ctx,
      config.resources.map((resource) => resource.id),
      (index) => ['resources', index, 'id'],
      'resource id',
    )
    config.resources.forEach((resource, resourceIndex) => {
      reportDuplicates(
        ctx,
        resource.tags,
        (index) => ['resources', resourceIndex, 'tags', index],
        'tag',
      )
    })
  })

export type ResourceTag = z.infer<typeof resourceTagSchema>
export type ResourceDefinition = z.infer<typeof resourceDefinitionSchema>
export type ResourcesConfig = z.infer<typeof resourcesConfigSchema>
