import { z } from 'zod'
import {
  iconFamilyShape,
  iconFieldsShape,
  idSchema,
  nonNegativeIntSchema,
  nonNegativeNumberSchema,
  positiveIntSchema,
  positiveNumberSchema,
  reportDuplicates,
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

/**
 * What a station needs before it may construct the building. There is no station level (decision
 * D5, ADR-0005): a building is gated only by the levels of the buildings it requires.
 */
export const buildingUnlockPrereqsSchema = z.strictObject({
  buildings_required: z.array(buildingRequirementSchema),
})

/**
 * Factor by which a level's cost or duration exceeds the previous level's. At least 1, so a level
 * never costs less or builds faster than the one below it.
 */
export const levelMultiplierSchema = z.number().min(1)

/**
 * How cost and duration grow with level: level `n` costs `base_build_cost * multiplier^(n - 1)`
 * per resource and takes `base_build_time_sec * multiplier^(n - 1)`, both rounded up to whole
 * units and whole seconds (`constructionCost` and `constructionDurationMs` in `@beltwork/domain`).
 * A building's `level_extra_costs` add to that cost from their own level on, and its
 * `stat_increase_costs` at the levels where a stat rises.
 */
export const upgradeCurveSchema = z.strictObject({
  cost_multiplier_per_level: levelMultiplierSchema,
  time_multiplier_per_level: levelMultiplierSchema,
})

/**
 * A cost that a building adds to its levels from `from_level` on (roadmap item `P3-09`), so that
 * higher levels need resources that level 1 does not, such as the assembler's `station_parts`.
 * Level `n`, from `from_level` on, adds `cost * cost_multiplier_per_level ^ (n - from_level)` per
 * resource, rounded up to a whole unit, to the cost that `base_build_cost` and `upgrade_curve` give
 * it (`constructionCost` in `@beltwork/domain`). `from_level` is at least 2, since level 1 costs
 * `base_build_cost` alone, and at most the building's `max_level`, which the buildings schema
 * checks.
 */
export const levelExtraCostSchema = z.strictObject({
  from_level: z.number().int().min(2),
  cost: resourceQuantityMapSchema.refine(
    (cost) => Object.keys(cost).length > 0,
    'must name at least one resource',
  ),
  cost_multiplier_per_level: levelMultiplierSchema,
})

/**
 * A cost that a building adds only to the levels at which one of its stats rises (roadmap item
 * `P5-07`), such as the `rig_kits` of each level of the mining docks that adds a rig slot. `stat`
 * names an entry of the building's own `level_scaling`, which the buildings schema checks. A level
 * `n` pays it when the stat is larger at `n` than at `n - 1`: the `k`-th such level, counted from
 * level 2, adds `cost * cost_multiplier_per_increase ^ (k - 1)` per resource, rounded up to a whole
 * unit (`constructionCost` in `@beltwork/domain`). Unlike the curve and `level_extra_costs`, it is
 * not paid by every level above the first one that pays it, so a level may cost less of its
 * resources than the level below (ADR-0005, section 3).
 */
export const statIncreaseCostSchema = z.strictObject({
  stat: idSchema,
  cost: resourceQuantityMapSchema.refine(
    (cost) => Object.keys(cost).length > 0,
    'must name at least one resource',
  ),
  cost_multiplier_per_increase: levelMultiplierSchema,
})

/**
 * Power draw in kW (ADR-0007, section 4). Every value is zero or more: generation is the stat that
 * `station_constraints.power_generation_stat` names, not a negative draw. Which keys a building
 * has depends on its role, which the reference rule `building-power-keys-match-role` checks:
 *
 * - every building has `idle_kw`, the draw of its idle state;
 * - a factory (a building that runs blueprints) has `active_kw_scale_per_level`, which scales the
 *   `base_power_kw` of the running blueprint, and no `active_kw`;
 * - a rig dock (a building with `operational_rules.rig`) has both and `active_kw_per_rig` (roadmap
 *   item `P5-07`): while `n` of the station's rigs are away, at least one, it draws
 *   `(active_kw + n * active_kw_per_rig) * active_kw_scale_per_level ^ (level - 1)`;
 * - a generator and every other building have none of them.
 */
export const powerRulesSchema = z.strictObject({
  idle_kw: nonNegativeNumberSchema,
  active_kw: nonNegativeNumberSchema.optional(),
  /** The draw that each rig away adds to the active draw of a rig dock, in kW at level 1. */
  active_kw_per_rig: nonNegativeNumberSchema.optional(),
  active_kw_scale_per_level: positiveNumberSchema.optional(),
})

/**
 * Heat produced in heat units per second (ADR-0007, section 5). Every value is zero or more:
 * dissipation is the stat that `station_constraints.heat_dissipation_stat` names, not a negative
 * heat. Which keys a building has depends on its role, which the reference rule
 * `building-heat-keys-match-role` checks:
 *
 * - every building has `idle_hps`, the heat of its idle state;
 * - a factory has `active_hps_scale_per_level`, which scales the `base_heat_hps` of the running
 *   blueprint, and no `active_hps`;
 * - a rig dock and a generator have both: a rig dock makes
 *   `active_hps * active_hps_scale_per_level ^ (level - 1)` while a rig is away, and a generator
 *   while it is supplied with what it consumes;
 * - every other building has neither.
 */
export const heatRulesSchema = z.strictObject({
  idle_hps: nonNegativeNumberSchema,
  active_hps: nonNegativeNumberSchema.optional(),
  active_hps_scale_per_level: positiveNumberSchema.optional(),
})

/**
 * Mining rig carried by a building (the mining docks). Used by the mining simulation. Its cargo is a
 * level stat of the building, named by `mining_rules.rig_cargo_stat` of `asteroids.json`.
 */
export const rigRulesSchema = z.strictObject({
  move_speed_units_per_min: positiveNumberSchema,
  mining_speed_units_per_min: positiveNumberSchema,
})

/**
 * The freighter of the Trade Dock (ADR-0009, sections 5 and 7). One freighter carries up to
 * `cargo_units` on each leg of a trip, out and back, and flies at `move_speed_units_per_min`. How
 * many freighters a station has and the commission on its sales are level stats of the building,
 * named by `freighter_slot_stat` and `commission_rate_stat` of `hubs.json`.
 */
export const freighterRulesSchema = z.strictObject({
  cargo_units: positiveIntSchema,
  move_speed_units_per_min: positiveNumberSchema,
})

/** Thousandths of a unit in one unit: a consumption rate is a whole number of them per second. */
export const THOUSANDTHS_PER_UNIT = 1000

/**
 * How far a rate in thousandths may lie from a whole number and still count as that whole number.
 * A decimal such as `0.03` has no exact binary form, so its product with
 * {@link THOUSANDTHS_PER_UNIT} can miss the whole number by a tiny amount.
 */
const WHOLE_THOUSANDTHS_TOLERANCE = 1e-9

/**
 * Whether a rate per second is a whole number of thousandths of a unit, such as `0.05` and unlike
 * `0.0005`. Such a rate burns a whole number of millionths of a unit per millisecond, which the
 * consumption remainder counts exactly (ADR-0007, section 6).
 *
 * @param ratePerSec Units per second.
 * @returns `true` when `ratePerSec * 1000` is a whole number.
 */
export function isWholeThousandths(ratePerSec: number): boolean {
  const thousandths = ratePerSec * THOUSANDTHS_PER_UNIT
  return Math.abs(thousandths - Math.round(thousandths)) <= WHOLE_THOUSANDTHS_TOLERANCE
}

/**
 * Continuous upkeep: resource id to units burned per second, each a positive whole number of
 * thousandths of a unit.
 */
export const consumptionRateMapSchema = z.record(
  idSchema,
  positiveNumberSchema.refine(
    isWholeThousandths,
    'must be a whole number of thousandths of a unit per second (a multiple of 0.001)',
  ),
)

export const operationalRulesSchema = z.strictObject({
  /**
   * Continuous upkeep (ADR-0007, section 6): every built building burns these resources at a
   * constant rate, whatever its load, until one runs out. Read by the station simulation.
   */
  consumes_per_sec: consumptionRateMapSchema.optional(),
  /**
   * The power a generator gives while a resource it consumes has run out, in kW: the baseline of
   * decision D17 (ADR-0007, section 4). Only a generator has it, which the reference rules check.
   */
  dry_power_kw: nonNegativeNumberSchema.optional(),
  rig: rigRulesSchema.optional(),
  /**
   * The freighter of the building that trades: the Trade Dock (ADR-0009, section 7). Exactly one
   * building has it, which the reference rule `trade-dock-defined` checks.
   */
  freighter: freighterRulesSchema.optional(),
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

/**
 * A look of a building's icon from a level on (`scripts/generate-assets-openai.mjs` writes it as
 * `<icon>_lv<from_level>.png`). The station page draws a built building with the look of the
 * highest `from_level` at or below its level whose image exists, and the base icon below the first.
 * The game rules do not read it.
 */
export const iconLevelVisualSchema = z.strictObject({
  /** The first level that shows this look. At least 2: level 1 is the base icon. */
  from_level: positiveIntSchema.min(2),
  /** What the building looks like from this level on, for the image prompt. */
  icon_visual_description: textSchema,
})

export const buildingDefinitionSchema = z.strictObject({
  id: idSchema,
  name: textSchema,
  ...iconFieldsShape,
  description: textSchema,
  max_level: positiveIntSchema,
  unlock_prereqs: buildingUnlockPrereqsSchema,
  /** Cost of level 1, which the build command takes. An upgrade takes the cost of its level. */
  base_build_cost: resourceQuantityMapSchema,
  /** Duration of level 1 construction. An upgrade lasts the time of its level. */
  base_build_time_sec: positiveNumberSchema,
  upgrade_curve: upgradeCurveSchema,
  /** Costs that higher levels add to the curve of `base_build_cost`. Absent means none. */
  level_extra_costs: z.array(levelExtraCostSchema).optional(),
  /** Costs that only the levels at which a stat rises add. Absent means none. */
  stat_increase_costs: z.array(statIncreaseCostSchema).optional(),
  power_rules: powerRulesSchema,
  heat_rules: heatRulesSchema,
  operational_rules: operationalRulesSchema.optional(),
  level_scaling: z.array(levelScalingSchema),
  /** Looks of the icon at higher levels, by ascending `from_level`. Absent means one look. */
  icon_level_visuals: z.array(iconLevelVisualSchema).optional(),
  /** Whether players may build it. */
  enabled: z.boolean(),
})

/** Values a building inherits when it does not set its own. Descriptive only for now. */
export const buildingDefaultsSchema = z.strictObject({
  max_level: positiveIntSchema,
  upgrade_cost_multiplier_per_level: levelMultiplierSchema,
  upgrade_time_multiplier_per_level: levelMultiplierSchema,
})

/**
 * The station-wide constraint rules of ADR-0007 (section 11). The `_stat` keys name a building
 * `level_scaling` stat, the way `asteroids.json` names `rig_slot_stat`, so no building id is written
 * in code.
 */
export const stationConstraintsSchema = z.strictObject({
  /**
   * The stat that gives a station its storage capacity, in m3 (ADR-0007, section 8). The capacity
   * is the sum of this stat over the station's buildings at their level, so a station without a
   * building that scales it has none.
   */
  storage_capacity_stat: idSchema,
  /**
   * The stat that gives a station its power generation, in kW, while the building that scales it
   * is supplied with what it consumes (ADR-0007, section 4). A building that scales it is a
   * generator.
   */
  power_generation_stat: idSchema,
  /**
   * Whether a mining launch is refused with `insufficient_power` when the station's generation is
   * below the demand of its buildings other than the factories, with the new rig away (decision
   * D34, ADR-0007, section 10). While it is true, the reference rules also check that the dry
   * baseline of every generator covers that demand. The balancing pass (roadmap item `P7-12`)
   * decides its value.
   */
  launch_power_check: z.boolean(),
  /**
   * The stat that gives a station its heat dissipation, in heat units per second (ADR-0007,
   * section 5). The dissipation is the sum of this stat over the station's buildings at their
   * level, so a station without a building that scales it dissipates nothing.
   */
  heat_dissipation_stat: idSchema,
  /**
   * The lowest station efficiency factor (ADR-0007, section 7): however short of power or however
   * hot a station is, its factories run at least this fast, so a cycle always ends. A whole number
   * of thousandths above 0 and at most 1. Its working value is 0.25, which roadmap item `P4-08`
   * tunes.
   */
  efficiency_floor: z
    .number()
    .gt(0)
    .max(1)
    .refine(isWholeThousandths, 'must be a whole number of thousandths (a multiple of 0.001)'),
  /**
   * The stat that caps the level of a station's factories (ADR-0007, section 7, and roadmap item
   * `P4-05`). A building that scales it is life support: no factory may be upgraded above this stat
   * at the life support's level, rounded down, and while what life support consumes is dry the
   * station's factories run at the efficiency floor.
   */
  factory_gate_stat: idSchema,
})

/**
 * A visual tier of a station (`P8` art plan): a station whose built buildings add up to at least
 * `min_total_levels` levels shows the station image of this tier on the map and in the menu. It is
 * cosmetic: no rule reads it, and there is still no station level (decision D5, ADR-0005).
 */
export const stationTierSchema = z.strictObject({
  /** 1 for the first tier, then 2, 3 and so on, in the order of the list. */
  tier: positiveIntSchema,
  /** Name shown to the player, such as `Outpost`. */
  name: textSchema,
  /** The least sum of built building levels that reaches the tier. 0 for the first tier. */
  min_total_levels: nonNegativeIntSchema,
})

/** Schema of `gameconfig/buildings.json`: station building definitions and scaling. */
export const buildingsConfigSchema = z
  .strictObject({
    defaults: buildingDefaultsSchema,
    station_constraints: stationConstraintsSchema,
    buildings: z.array(buildingDefinitionSchema).min(1, 'must define at least one building'),
    station_tiers: z.array(stationTierSchema).min(1, 'must define at least one station tier'),
    ...iconFamilyShape,
  })
  .superRefine((config, ctx) => {
    config.station_tiers.forEach((stationTier, tierIndex) => {
      if (stationTier.tier !== tierIndex + 1) {
        ctx.addIssue({
          code: 'custom',
          path: ['station_tiers', tierIndex, 'tier'],
          message: `must be ${String(tierIndex + 1)}: tiers are numbered from 1 in list order`,
        })
      }
      const previous = config.station_tiers[tierIndex - 1]
      if (
        previous === undefined
          ? stationTier.min_total_levels !== 0
          : stationTier.min_total_levels <= previous.min_total_levels
      ) {
        ctx.addIssue({
          code: 'custom',
          path: ['station_tiers', tierIndex, 'min_total_levels'],
          message:
            previous === undefined
              ? 'must be 0, so every station has a tier'
              : `must be above ${String(previous.min_total_levels)}, the threshold of the tier before`,
        })
      }
    })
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
      building.level_extra_costs?.forEach((extraCost, extraIndex) => {
        if (extraCost.from_level > building.max_level) {
          ctx.addIssue({
            code: 'custom',
            path: ['buildings', buildingIndex, 'level_extra_costs', extraIndex, 'from_level'],
            message: `${String(extraCost.from_level)} is above max_level ${String(building.max_level)}, so no level would pay this cost`,
          })
        }
      })
      building.icon_level_visuals?.forEach((visual, visualIndex) => {
        const previous = building.icon_level_visuals?.[visualIndex - 1]
        const path = ['buildings', buildingIndex, 'icon_level_visuals', visualIndex, 'from_level']
        if (visual.from_level > building.max_level) {
          ctx.addIssue({
            code: 'custom',
            path,
            message: `${String(visual.from_level)} is above max_level ${String(building.max_level)}, so no level would show this look`,
          })
        } else if (previous !== undefined && visual.from_level <= previous.from_level) {
          ctx.addIssue({
            code: 'custom',
            path,
            message: `must be above ${String(previous.from_level)}: looks are listed by ascending from_level`,
          })
        }
      })
      const scaledStats = new Set(building.level_scaling.map((scaling) => scaling.stat))
      building.stat_increase_costs?.forEach((increaseCost, increaseIndex) => {
        if (!scaledStats.has(increaseCost.stat)) {
          ctx.addIssue({
            code: 'custom',
            path: ['buildings', buildingIndex, 'stat_increase_costs', increaseIndex, 'stat'],
            message: `${increaseCost.stat} is not in the level_scaling of ${building.id}, so no level would pay this cost`,
          })
        }
      })
    })
  })

export type IconLevelVisual = z.infer<typeof iconLevelVisualSchema>
export type StationTier = z.infer<typeof stationTierSchema>
export type BuildingUnlockPrereqs = z.infer<typeof buildingUnlockPrereqsSchema>
export type UpgradeCurve = z.infer<typeof upgradeCurveSchema>
export type LevelExtraCost = z.infer<typeof levelExtraCostSchema>
export type StatIncreaseCost = z.infer<typeof statIncreaseCostSchema>
export type PowerRules = z.infer<typeof powerRulesSchema>
export type HeatRules = z.infer<typeof heatRulesSchema>
export type RigRules = z.infer<typeof rigRulesSchema>
export type FreighterRules = z.infer<typeof freighterRulesSchema>
export type OperationalRules = z.infer<typeof operationalRulesSchema>
export type MultiplicativeLevelScaling = z.infer<typeof multiplicativeLevelScalingSchema>
export type AdditiveLevelScaling = z.infer<typeof additiveLevelScalingSchema>
export type SteppedLevelScaling = z.infer<typeof steppedLevelScalingSchema>
export type LevelScaling = z.infer<typeof levelScalingSchema>
export type BuildingDefinition = z.infer<typeof buildingDefinitionSchema>
export type BuildingDefaults = z.infer<typeof buildingDefaultsSchema>
export type StationConstraints = z.infer<typeof stationConstraintsSchema>
export type BuildingsConfig = z.infer<typeof buildingsConfigSchema>
