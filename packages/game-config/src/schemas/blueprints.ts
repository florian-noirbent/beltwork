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

export const blueprintDefinitionSchema = z.strictObject({
  id: idSchema,
  name: textSchema,
  ...iconFieldsShape,
  /** Building that runs the blueprint. */
  building_id: idSchema,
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

/**
 * Largest value of a PostgreSQL `integer` (`int4`), the type of the cycle counts of
 * `factory_jobs` (`target_cycles`, `cycles_completed`).
 */
export const MAX_INT4 = 2_147_483_647

/**
 * Production rules that apply to every blueprint (ADR-0006). The player chooses continuous or
 * batch mode when starting a job, so a blueprint has no mode of its own.
 */
export const blueprintGlobalRulesSchema = z.strictObject({
  /** Building `level_scaling` stat that shortens a cycle. Every factory building scales it. */
  speed_scaling_stat: idSchema,
  /**
   * Building `level_scaling` stat that raises the output of a cycle. A factory building that does
   * not scale it has an output efficiency of 1.
   */
  efficiency_scaling_stat: idSchema,
  /**
   * Largest number of cycles a player may order for one batch job (ADR-0006, section 4). The
   * production command refuses a larger batch. It is at most `MAX_INT4`, so that every batch
   * target fits the `factory_jobs` columns.
   */
  max_batch_cycles: positiveIntSchema.max(MAX_INT4),
  /** The cycle duration formula of ADR-0006, section 2, as text. Descriptive. */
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
export type BlueprintDefinition = z.infer<typeof blueprintDefinitionSchema>
export type BlueprintGlobalRules = z.infer<typeof blueprintGlobalRulesSchema>
export type BlueprintsConfig = z.infer<typeof blueprintsConfigSchema>
