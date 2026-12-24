import { z } from 'zod'
import {
  formulaTextSchema,
  iconFamilyShape,
  iconFieldsShape,
  idSchema,
  nonNegativeNumberSchema,
  positiveIntSchema,
  positiveNumberSchema,
  reportDuplicates,
  textSchema,
} from './common.js'

const blueprintItemSchema = z.strictObject({
  resource_id: idSchema,
  amount: positiveIntSchema,
})

const blueprintDefinitionSchema = z.strictObject({
  id: idSchema,
  name: textSchema,
  ...iconFieldsShape,
  building_id: idSchema,
  description: textSchema,
  inputs: z.array(blueprintItemSchema).min(1, 'must list at least one input'),
  outputs: z.array(blueprintItemSchema).min(1, 'must list at least one output'),
  base_duration_sec: positiveNumberSchema,
  base_power_kw: nonNegativeNumberSchema,
  base_heat_hps: nonNegativeNumberSchema,
  unlock_prereqs: z.strictObject({
    building_level_min: positiveIntSchema,
  }),
})

/** The largest PostgreSQL `integer`, the type of the cycle counts of `factory_jobs`. */
const MAX_INT4 = 2_147_483_647

/** See ADR-0006. */
const blueprintGlobalRulesSchema = z.strictObject({
  /** Shortens a cycle. */
  speed_scaling_stat: idSchema,
  /** Raises the output of a cycle. A building that does not scale it has an efficiency of 1. */
  efficiency_scaling_stat: idSchema,
  /** Per batch job (ADR-0006, section 4). */
  max_batch_cycles: positiveIntSchema.max(MAX_INT4),
  /** Descriptive only (ADR-0006, section 2). */
  duration_formula: formulaTextSchema,
})

export const blueprintsConfigSchema = z
  .strictObject({
    blueprints: z.array(blueprintDefinitionSchema),
    global_rules: blueprintGlobalRulesSchema,
    ...iconFamilyShape,
  })
  .superRefine((config, ctx) => {
    reportDuplicates(
      ctx,
      config.blueprints.map((blueprint) => blueprint.id),
      (index) => ['blueprints', index, 'id'],
      'blueprint id',
    )
    config.blueprints.forEach((blueprint, blueprintIndex) => {
      for (const side of ['inputs', 'outputs'] as const) {
        reportDuplicates(
          ctx,
          blueprint[side].map((item) => item.resource_id),
          (index) => ['blueprints', blueprintIndex, side, index, 'resource_id'],
          `${side.slice(0, -1)} resource id`,
        )
      }
    })
  })
export type BlueprintDefinition = z.infer<typeof blueprintDefinitionSchema>
