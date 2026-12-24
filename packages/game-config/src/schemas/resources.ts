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
 * Keeps the rounding of a trade line, one credit at most, within one percent of a unit's value
 * (ADR-0009).
 */
export const MIN_BASE_VALUE_CREDITS = 100

/** `raw` resources come from asteroids, the others are produced. */
const resourceTagSchema = z.enum(['raw', 'component', 'advanced_component'])

/** Storage counts volumes in whole cm3. */
const CUBIC_CENTIMETRES_PER_CUBIC_METRE = 1_000_000

/** A decimal such as `0.0007` has no exact binary form. */
const WHOLE_CM3_TOLERANCE = 1e-6

export function isWholeCubicCentimetres(volumeM3: number): boolean {
  const cm3 = volumeM3 * CUBIC_CENTIMETRES_PER_CUBIC_METRE
  return Math.abs(cm3 - Math.round(cm3)) <= WHOLE_CM3_TOLERANCE
}

const resourceDefinitionSchema = z.strictObject({
  id: idSchema,
  name: textSchema,
  ...iconFieldsShape,
  tags: z.array(resourceTagSchema).min(1, 'must list at least one tag'),
  /** Descriptive: mass is not a storage constraint. */
  base_mass_kg: positiveNumberSchema,
  /** A whole number of cm3, given in m3 (ADR-0007, section 8). */
  base_volume_m3: positiveNumberSchema.refine(
    isWholeCubicCentimetres,
    'must be a whole number of cubic centimetres (a multiple of 0.000001 m3)',
  ),
  /** The reference value that hub prices, contract rewards and net worth are set around. */
  base_value_credits: z
    .number()
    .int()
    .min(MIN_BASE_VALUE_CREDITS, `must be at least ${String(MIN_BASE_VALUE_CREDITS)} credits`),
})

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
export type ResourceDefinition = z.infer<typeof resourceDefinitionSchema>
