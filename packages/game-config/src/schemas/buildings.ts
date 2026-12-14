import { z } from 'zod'
import {
  iconFamilyShape,
  iconFieldsShape,
  idSchema,
  nonNegativeIntSchema,
  positiveIntSchema,
  positiveNumberSchema,
  reportDuplicates,
  resourceAmountMapSchema,
  resourceQuantityMapSchema,
  textSchema,
} from './common.js'

/**
 * A building prerequisite written as `<building_id>:<level>`, such as `life_support:2`.
 * {@link parseBuildingRequirement} turns it into a structured value.
 */
export const buildingRequirementSchema = z
  .string()
  .regex(
    /^[a-z][a-z0-9_]*:[1-9][0-9]*$/,
    'must have the form "<building_id>:<level>", such as "life_support:2"',
  )

export type BuildingRequirement = {
  buildingId: string
  level: number
}

/**
 * Splits a validated `<building_id>:<level>` prerequisite.
 *
 * @param requirement A string that matched {@link buildingRequirementSchema}.
 * @returns Required building id and minimum level.
 */
export function parseBuildingRequirement(requirement: string): BuildingRequirement {
  const separatorIndex = requirement.lastIndexOf(':')
  return {
    buildingId: requirement.slice(0, separatorIndex),
    level: Number(requirement.slice(separatorIndex + 1)),
  }
}

export const buildingUnlockPrereqsSchema = z.strictObject({
  /** Station level needed to build. Station level is not implemented yet. */
  station_level_min: positiveIntSchema,
  buildings_required: z.array(buildingRequirementSchema),
})

export const upgradeCurveSchema = z.strictObject({
  cost_multiplier_per_level: positiveNumberSchema,
  time_multiplier_per_level: positiveNumberSchema,
})

/** Power draw in kW. A negative value is generation. Not simulated yet. */
export const powerRulesSchema = z.strictObject({
  idle_kw: z.number(),
  active_kw: z.number(),
  active_kw_scale_per_level: positiveNumberSchema,
})

/** Heat in heat-units per second. A negative value is dissipation. Not simulated yet. */
export const heatRulesSchema = z.strictObject({
  idle_hps: z.number(),
  active_hps: z.number(),
  active_hps_scale_per_level: positiveNumberSchema,
})

/** Mining rig carried by a building (the mining docks). Used by the mining simulation. */
export const rigRulesSchema = z.strictObject({
  cargo_units: positiveIntSchema,
  move_speed_units_per_min: positiveNumberSchema,
  mining_speed_units_per_min: positiveNumberSchema,
})

export const operationalRulesSchema = z.strictObject({
  /** Upkeep in units per second while the building runs. Not simulated yet. */
  consumes_per_sec: resourceAmountMapSchema.optional(),
  rig: rigRulesSchema.optional(),
})

const levelScalingBaseShape = {
  stat: idSchema,
  base: z.number(),
  /** Note on what the stat means, written as a snake_case phrase. For readers only. */
  semantics: idSchema.optional(),
} as const

/** A stat that grows by a factor of `per_level_multiplier` per level. */
export const multiplicativeLevelScalingSchema = z.strictObject({
  ...levelScalingBaseShape,
  per_level_multiplier: positiveNumberSchema,
})

/** A stat that grows by `per_level_add` per level. */
export const additiveLevelScalingSchema = z.strictObject({
  ...levelScalingBaseShape,
  per_level_add: z.number(),
})

/**
 * A stat that grows by `add_value` once every `per_level_add_every_n_levels` levels. Stepped
 * stats count discrete things, such as rig or queue slots, so `base` is a whole number that may be
 * zero and `add_value` a whole number of at least one.
 */
export const steppedLevelScalingSchema = z.strictObject({
  ...levelScalingBaseShape,
  base: nonNegativeIntSchema,
  per_level_add_every_n_levels: positiveIntSchema,
  add_value: positiveIntSchema,
})

/**
 * How one building stat grows with level. The variant is told apart by its growth field:
 * `per_level_multiplier`, `per_level_add`, or `per_level_add_every_n_levels` with `add_value`.
 */
export const levelScalingSchema = z.union([
  multiplicativeLevelScalingSchema,
  additiveLevelScalingSchema,
  steppedLevelScalingSchema,
])

export const buildingDefinitionSchema = z.strictObject({
  id: idSchema,
  name: textSchema,
  ...iconFieldsShape,
  description: textSchema,
  max_level: positiveIntSchema,
  unlock_prereqs: buildingUnlockPrereqsSchema,
  /** Cost of level 1. Not charged yet. */
  base_build_cost: resourceQuantityMapSchema,
  /** Duration of level 1 construction. Not applied yet. */
  base_build_time_sec: positiveNumberSchema,
  upgrade_curve: upgradeCurveSchema,
  power_rules: powerRulesSchema,
  heat_rules: heatRulesSchema,
  operational_rules: operationalRulesSchema.optional(),
  level_scaling: z.array(levelScalingSchema),
  /** Whether players may build it. */
  enabled: z.boolean(),
})

/** Values a building inherits when it does not set its own. Descriptive only for now. */
export const buildingDefaultsSchema = z.strictObject({
  max_level: positiveIntSchema,
  upgrade_cost_multiplier_per_level: positiveNumberSchema,
  upgrade_time_multiplier_per_level: positiveNumberSchema,
})

/** Schema of `gameconfig/buildings.json`: station building definitions and scaling. */
export const buildingsConfigSchema = z
  .strictObject({
    defaults: buildingDefaultsSchema,
    buildings: z.array(buildingDefinitionSchema).min(1, 'must define at least one building'),
    ...iconFamilyShape,
  })
  .superRefine((config, ctx) => {
    reportDuplicates(
      ctx,
      config.buildings.map((building) => building.id),
      (index) => ['buildings', index, 'id'],
      'building id',
    )
    config.buildings.forEach((building, buildingIndex) => {
      reportDuplicates(
        ctx,
        building.level_scaling.map((scaling) => scaling.stat),
        (index) => ['buildings', buildingIndex, 'level_scaling', index, 'stat'],
        'level_scaling stat',
      )
    })
  })

export type BuildingUnlockPrereqs = z.infer<typeof buildingUnlockPrereqsSchema>
export type UpgradeCurve = z.infer<typeof upgradeCurveSchema>
export type PowerRules = z.infer<typeof powerRulesSchema>
export type HeatRules = z.infer<typeof heatRulesSchema>
export type RigRules = z.infer<typeof rigRulesSchema>
export type OperationalRules = z.infer<typeof operationalRulesSchema>
export type MultiplicativeLevelScaling = z.infer<typeof multiplicativeLevelScalingSchema>
export type AdditiveLevelScaling = z.infer<typeof additiveLevelScalingSchema>
export type SteppedLevelScaling = z.infer<typeof steppedLevelScalingSchema>
export type LevelScaling = z.infer<typeof levelScalingSchema>
export type BuildingDefinition = z.infer<typeof buildingDefinitionSchema>
export type BuildingDefaults = z.infer<typeof buildingDefaultsSchema>
export type BuildingsConfig = z.infer<typeof buildingsConfigSchema>
