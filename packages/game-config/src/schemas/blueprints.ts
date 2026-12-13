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

/** One input or output line of a blueprint. */
export const blueprintItemSchema = z.strictObject({
  resource_id: idSchema,
  amount: positiveIntSchema,
})

/** `continuous` repeats while inputs and capacity allow, `batch` runs once per request. */
export const blueprintModeSchema = z.enum(['continuous', 'batch'])

export const blueprintDefinitionSchema = z.strictObject({
  id: idSchema,
  name: textSchema,
  ...iconFieldsShape,
  /** Building that runs the blueprint. */
  building_id: idSchema,
  mode: blueprintModeSchema,
  description: textSchema,
  inputs: z.array(blueprintItemSchema).min(1, 'must list at least one input'),
  outputs: z.array(blueprintItemSchema).min(1, 'must list at least one output'),
  base_duration_sec: positiveNumberSchema,
  base_power_kw: nonNegativeNumberSchema,
  base_heat_hps: nonNegativeNumberSchema,
  unlock_prereqs: z.strictObject({
    /** Minimum level of the building named by `building_id`. */
    building_level_min: positiveIntSchema,
  }),
})

/** Production rules that apply to every blueprint. Descriptive: production is not built yet. */
export const blueprintGlobalRulesSchema = z.strictObject({
  continuous_blueprint_behavior: idSchema,
  batch_blueprint_behavior: idSchema,
  /** Building `level_scaling` stat that speeds production up. */
  speed_scaling_stat: idSchema,
  duration_formula: formulaTextSchema,
})

/** Schema of `gameconfig/blueprints.json`: the production graph. */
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

export type BlueprintItem = z.infer<typeof blueprintItemSchema>
export type BlueprintMode = z.infer<typeof blueprintModeSchema>
export type BlueprintDefinition = z.infer<typeof blueprintDefinitionSchema>
export type BlueprintGlobalRules = z.infer<typeof blueprintGlobalRulesSchema>
export type BlueprintsConfig = z.infer<typeof blueprintsConfigSchema>
