import { z } from 'zod'
import type { DeepReadonly } from '../catalog.js'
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

/** `<building_id>:<level>`, such as `life_support:2`. */
const buildingRequirementSchema = z
  .string()
  .regex(
    /^[a-z][a-z0-9_]*:[1-9][0-9]*$/,
    'must have the form "<building_id>:<level>", such as "life_support:2"',
  )

export type BuildingRequirement = {
  buildingId: string
  level: number
}

export function parseBuildingRequirement(requirement: string): BuildingRequirement {
  const separatorIndex = requirement.lastIndexOf(':')
  return {
    buildingId: requirement.slice(0, separatorIndex),
    level: Number(requirement.slice(separatorIndex + 1)),
  }
}

/** There is no station level: a building is gated only by other buildings (ADR-0005). */
const buildingUnlockPrereqsSchema = z.strictObject({
  buildings_required: z.array(buildingRequirementSchema),
})

/**
 * What `from_level` and every level above it require, on top of `unlock_prereqs`. When two entries
 * name one building, the higher level counts.
 */
const upgradePrereqSchema = z.strictObject({
  from_level: z.number().int().min(2),
  buildings_required: z.array(buildingRequirementSchema).min(1, 'must name at least one building'),
})

/** At least 1, so a level never costs less than the one below it. */
const levelMultiplierSchema = z.number().min(1)

/**
 * Level `n` costs `base_build_cost * multiplier^(n - 1)` and takes `base_build_time_sec *
 * multiplier^(n - 1)`, both rounded up.
 */
const upgradeCurveSchema = z.strictObject({
  cost_multiplier_per_level: levelMultiplierSchema,
  time_multiplier_per_level: levelMultiplierSchema,
})

/**
 * A cost added to every level from `from_level` on: level `n` adds `cost *
 * cost_multiplier_per_level ^ (n - from_level)`, rounded up.
 */
const levelExtraCostSchema = z.strictObject({
  from_level: z.number().int().min(2),
  cost: resourceQuantityMapSchema.refine(
    (cost) => Object.keys(cost).length > 0,
    'must name at least one resource',
  ),
  cost_multiplier_per_level: levelMultiplierSchema,
})

/**
 * A cost added only to the levels at which `stat` rises: the `k`-th such level, counted from level
 * 2, adds `cost * cost_multiplier_per_increase ^ (k - 1)`, rounded up (ADR-0005, section 3).
 */
const statIncreaseCostSchema = z.strictObject({
  stat: idSchema,
  cost: resourceQuantityMapSchema.refine(
    (cost) => Object.keys(cost).length > 0,
    'must name at least one resource',
  ),
  cost_multiplier_per_increase: levelMultiplierSchema,
})

/**
 * Power draw in kW (ADR-0007, section 4). The reference rule `building-power-keys-match-role`
 * checks which keys a building has:
 *
 * - every building has `idle_kw`;
 * - a factory has `active_kw_scale_per_level`, which scales the `base_power_kw` of its blueprint;
 * - a rig dock has all of them: while `n` rigs are away it draws `(active_kw + n *
 *   active_kw_per_rig) * active_kw_scale_per_level ^ (level - 1)`.
 */
const powerRulesSchema = z.strictObject({
  idle_kw: nonNegativeNumberSchema,
  active_kw: nonNegativeNumberSchema.optional(),
  active_kw_per_rig: nonNegativeNumberSchema.optional(),
  active_kw_scale_per_level: positiveNumberSchema.optional(),
})

/**
 * Heat in heat units per second (ADR-0007, section 5). The reference rule
 * `building-heat-keys-match-role` checks which keys a building has:
 *
 * - every building has `idle_hps`;
 * - a factory has `active_hps_scale_per_level`, which scales the `base_heat_hps` of its blueprint;
 * - a rig dock, a generator and the thrusters have both, and make `active_hps * active_hps_scale_per_level ^
 *   (level - 1)` while active.
 */
const heatRulesSchema = z.strictObject({
  idle_hps: nonNegativeNumberSchema,
  active_hps: nonNegativeNumberSchema.optional(),
  active_hps_scale_per_level: positiveNumberSchema.optional(),
})

/**
 * The rig's cargo is a level stat of the building (`mining_rules.rig_cargo_stat` of
 * `asteroids.json`).
 */
const rigRulesSchema = z.strictObject({
  move_speed_units_per_min: positiveNumberSchema,
  mining_speed_units_per_min: positiveNumberSchema,
})

/**
 * The freighter of the Trade Dock (ADR-0009, section 5). It carries `cargo_units` on each leg. The
 * number of freighters and the commission are level stats of the building.
 */
const freighterRulesSchema = z.strictObject({
  cargo_units: positiveIntSchema,
  move_speed_units_per_min: positiveNumberSchema,
})

/**
 * What moves the station (ADR-0020). `speed_stat` names a `level_scaling` stat of the building, in
 * map units per hour.
 */
const thrusterRulesSchema = z.strictObject({
  speed_stat: idSchema,
  /**
   * Burned per map unit on the way. The simulation burns a whole number of millionths of a unit
   * per millisecond, so the real use is the closest such rate. One resource only: of two, a waiting
   * station would go on burning the one that is left.
   */
  consumes_per_unit: resourceQuantityMapSchema.refine(
    (rates) => Object.keys(rates).length === 1,
    'must name one resource',
  ),
  /** The longest course, in days of drifting. */
  max_course_days: positiveNumberSchema,
})

/** A consumption rate is a whole number of thousandths per second. */
const THOUSANDTHS_PER_UNIT = 1000

/** A decimal such as `0.03` has no exact binary form. */
const WHOLE_THOUSANDTHS_TOLERANCE = 1e-9

/** The consumption remainder counts such a rate exactly (ADR-0007, section 6). */
export function isWholeThousandths(ratePerSec: number): boolean {
  const thousandths = ratePerSec * THOUSANDTHS_PER_UNIT
  return Math.abs(thousandths - Math.round(thousandths)) <= WHOLE_THOUSANDTHS_TOLERANCE
}

const consumptionRateMapSchema = z.record(
  idSchema,
  positiveNumberSchema.refine(
    isWholeThousandths,
    'must be a whole number of thousandths of a unit per second (a multiple of 0.001)',
  ),
)

const operationalRulesSchema = z.strictObject({
  /** Units burned per second by every built building, whatever its load (ADR-0007, section 6). */
  consumes_per_sec: consumptionRateMapSchema.optional(),
  /** What a generator gives while it is dry (ADR-0007, section 4). Only a generator has it. */
  dry_power_kw: nonNegativeNumberSchema.optional(),
  rig: rigRulesSchema.optional(),
  /** Only the Trade Dock has it, which the reference rule `trade-dock-defined` checks. */
  freighter: freighterRulesSchema.optional(),
  /** At most one building has it, which the reference rule `station-thrusters-defined` checks. */
  thruster: thrusterRulesSchema.optional(),
})

const levelScalingBaseShape = {
  stat: idSchema,
  base: z.number(),
  /** For readers only. */
  semantics: idSchema.optional(),
} as const

const multiplicativeLevelScalingSchema = z.strictObject({
  ...levelScalingBaseShape,
  per_level_multiplier: positiveNumberSchema,
})

const additiveLevelScalingSchema = z
  .strictObject({
    ...levelScalingBaseShape,
    per_level_add: z.number(),
    /** What each level adds more than the level below it added. */
    per_level_add_growth: positiveNumberSchema.optional(),
  })
  // The stat would fall first and rise later, and the rules count on one direction.
  .refine((scaling) => scaling.per_level_add_growth === undefined || scaling.per_level_add >= 0, {
    path: ['per_level_add'],
    message: 'must be zero or more with per_level_add_growth',
  })

/** For discrete things, such as rig or queue slots. */
export const steppedLevelScalingSchema = z.strictObject({
  ...levelScalingBaseShape,
  base: nonNegativeIntSchema,
  /** The first level that adds `add_value`. Without it, `per_level_add_every_n_levels` + 1. */
  first_add_level: positiveIntSchema.min(2).optional(),
  per_level_add_every_n_levels: positiveIntSchema,
  add_value: positiveIntSchema,
})

/** The growth field tells the variants apart. */
export const levelScalingSchema = z.union([
  multiplicativeLevelScalingSchema,
  additiveLevelScalingSchema,
  steppedLevelScalingSchema,
])

/**
 * The icon from a level on (`<icon>_lv<from_level>.png`). The station page draws the highest look
 * at or below the level whose image exists.
 */
const iconLevelVisualSchema = z.strictObject({
  /** Level 1 is the base icon. */
  from_level: positiveIntSchema.min(2),
  /** For the image prompt. */
  icon_visual_description: textSchema,
})

const buildingDefinitionSchema = z.strictObject({
  id: idSchema,
  name: textSchema,
  ...iconFieldsShape,
  description: textSchema,
  max_level: positiveIntSchema,
  unlock_prereqs: buildingUnlockPrereqsSchema,
  upgrade_prereqs: z.array(upgradePrereqSchema).optional(),
  /** Cost of level 1. */
  base_build_cost: resourceQuantityMapSchema,
  /** Duration of level 1. */
  base_build_time_sec: positiveNumberSchema,
  upgrade_curve: upgradeCurveSchema,
  level_extra_costs: z.array(levelExtraCostSchema).optional(),
  stat_increase_costs: z.array(statIncreaseCostSchema).optional(),
  power_rules: powerRulesSchema,
  heat_rules: heatRulesSchema,
  operational_rules: operationalRulesSchema.optional(),
  level_scaling: z.array(levelScalingSchema),
  icon_level_visuals: z.array(iconLevelVisualSchema).optional(),
  enabled: z.boolean(),
})

/** Descriptive only for now. */
const buildingDefaultsSchema = z.strictObject({
  max_level: positiveIntSchema,
  upgrade_cost_multiplier_per_level: levelMultiplierSchema,
  upgrade_time_multiplier_per_level: levelMultiplierSchema,
})

/**
 * The station-wide constraint rules (ADR-0007, section 11). The `_stat` keys name a `level_scaling`
 * stat, so that no building id is written in code.
 */
const stationConstraintsSchema = z.strictObject({
  /** In m3, summed over the station's buildings (ADR-0007, section 8). */
  storage_capacity_stat: idSchema,
  /** In kW, while supplied (ADR-0007, section 4). A building that scales it is a generator. */
  power_generation_stat: idSchema,
  /**
   * Refuses a mining launch with `insufficient_power` when generation is below the demand without
   * the factories (ADR-0007, section 10). While true, the reference rules check that the dry
   * baseline of every generator covers that demand.
   */
  launch_power_check: z.boolean(),
  /** In heat units per second, summed over the station's buildings (ADR-0007, section 5). */
  heat_dissipation_stat: idSchema,
  /**
   * The lowest efficiency factor, a fraction with at most three decimals (ADR-0007, section 7), so
   * that a cycle always ends.
   */
  efficiency_floor: z
    .number()
    .gt(0)
    .max(1)
    .refine(isWholeThousandths, 'must be a whole number of thousandths (a multiple of 0.001)'),
  /**
   * The stat that caps the level of the factories (ADR-0007, section 7). A building that scales it
   * is life support.
   */
  factory_gate_stat: idSchema,
})

/**
 * A station whose built levels add up to at least `min_total_levels` shows this tier's image.
 * Cosmetic: no rule reads it.
 */
const stationTierSchema = z.strictObject({
  /** From 1, in the order of the list. */
  tier: positiveIntSchema,
  name: textSchema,
  /** 0 for the first tier. */
  min_total_levels: nonNegativeIntSchema,
})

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
      building.upgrade_prereqs?.forEach((prereq, prereqIndex) => {
        if (prereq.from_level > building.max_level) {
          ctx.addIssue({
            code: 'custom',
            path: ['buildings', buildingIndex, 'upgrade_prereqs', prereqIndex, 'from_level'],
            message: `must be at most max_level ${String(building.max_level)}, or no level would require it`,
          })
        }
      })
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
export type StatIncreaseCost = z.infer<typeof statIncreaseCostSchema>
export type SteppedLevelScaling = z.infer<typeof steppedLevelScalingSchema>
export type LevelScaling = z.infer<typeof levelScalingSchema>
export type BuildingDefinition = z.infer<typeof buildingDefinitionSchema>

/** The unlock prerequisites and the upgrade prerequisites that a level has. */
export function requirementsOfLevel(
  building: DeepReadonly<Pick<BuildingDefinition, 'unlock_prereqs' | 'upgrade_prereqs'>>,
  level: number,
): string[] {
  return [
    ...building.unlock_prereqs.buildings_required,
    ...(building.upgrade_prereqs ?? [])
      .filter((prereq) => prereq.from_level <= level)
      .flatMap((prereq) => prereq.buildings_required),
  ]
}
