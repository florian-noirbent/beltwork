import { buildingFactoryGate } from '../construction/factory-gate.js'
import { miningRigCargoForLevel } from '../mining/rig-cargo.js'
import { buildingDissipationMhps } from './heat.js'
import { buildingGenerationW } from './power.js'
import type { StationRules } from './rules.js'
import { buildingCapacityCm3 } from './storage.js'

/**
 * What a level of a building gives its station: the constraint stats (ADR-0007) that
 * `station_constraints` of `buildings.json` names and the cargo of the mining rigs, computed at a
 * level as the station rules and the launch count them. The station snapshot shows them on a building's next level, so that a panel can say what an
 * upgrade changes before the player orders it.
 *
 * - `power_generation_w`: the generation of a generator while it is supplied with water, in whole
 *   watts (section 4). A dry generator gives its baseline whatever its level.
 * - `heat_dissipation_mhps`: the heat that the building dissipates, in whole mhps (section 5).
 * - `storage_capacity_cm3`: the storage capacity that it gives, in whole cm3 (section 8).
 * - `factory_level_gate`: the highest factory level that it allows, the life support gate
 *   (`P4-05`).
 * - `rig_cargo_units`: the units each mining rig that it sends out carries home at most
 *   (`miningRigCargoForLevel`), the stat that `asteroids.json` `mining_rules.rig_cargo_stat` names.
 */
export const BUILDING_LEVEL_EFFECT_KINDS = [
  'power_generation_w',
  'heat_dissipation_mhps',
  'storage_capacity_cm3',
  'factory_level_gate',
  'rig_cargo_units',
] as const

/** A kind from `BUILDING_LEVEL_EFFECT_KINDS`. */
export type BuildingLevelEffectKind = (typeof BUILDING_LEVEL_EFFECT_KINDS)[number]

/** One stat that a building gives, at its current level and at the level after it. */
export interface BuildingLevelEffect {
  /** The stat. */
  readonly kind: BuildingLevelEffectKind
  /** Its value at the current level, 0 for a building under construction (level 0). */
  readonly current: number
  /** Its value at the next level. */
  readonly next: number
}

/** Whether a building type gives a stat, and its value at a level, for each effect kind. */
const EFFECT_RULES: Readonly<
  Record<
    BuildingLevelEffectKind,
    {
      readonly gives: (buildingType: string, rules: StationRules) => boolean
      readonly at: (buildingType: string, level: number, rules: StationRules) => number
    }
  >
> = {
  power_generation_w: {
    gives: (buildingType, rules) =>
      rules.power.buildings.get(buildingType)?.role.kind === 'generator',
    at: (buildingType, level, rules) => buildingGenerationW({ buildingType, level }, rules, true),
  },
  heat_dissipation_mhps: {
    gives: (buildingType, rules) => rules.heat.dissipationScaling.has(buildingType),
    at: (buildingType, level, rules) => buildingDissipationMhps({ buildingType, level }, rules),
  },
  storage_capacity_cm3: {
    gives: (buildingType, rules) => rules.storage.capacityScaling.has(buildingType),
    at: (buildingType, level, rules) => buildingCapacityCm3({ buildingType, level }, rules.storage),
  },
  factory_level_gate: {
    gives: (buildingType, rules) => rules.lifeSupport.gateScaling.has(buildingType),
    at: (buildingType, level, rules) =>
      buildingFactoryGate({ buildingType, level }, rules.lifeSupport.gateScaling),
  },
  rig_cargo_units: {
    gives: (buildingType, rules) => rules.rigCargoScaling.has(buildingType),
    at: (buildingType, level, rules) => {
      const scaling = rules.rigCargoScaling.get(buildingType)
      return scaling === undefined || level < 1 ? 0 : miningRigCargoForLevel(level, scaling)
    },
  },
}

/**
 * The stats that a building type gives, at a current level and at the next one, in the
 * order of {@link BUILDING_LEVEL_EFFECT_KINDS}. A type that gives none of them, such as a factory,
 * has no effect. Each value is the one the station rules count: the generation of
 * `buildingGenerationW` while supplied, the dissipation of `buildingDissipationMhps`, the capacity
 * of `buildingCapacityCm3`, the gate of `buildingFactoryGate` and the cargo of
 * `miningRigCargoForLevel`.
 *
 * @example
 * // The fusion reactor, 120 kW at level 1 and 1.28 times more per level.
 * buildingLevelEffects('fusion_reactor', 1, 2, rules)
 * // [{ kind: 'power_generation_w', current: 120_000, next: 153_600 }]
 * buildingLevelEffects('storage', 0, 1, rules) // under construction
 * // [{ kind: 'storage_capacity_cm3', current: 0, next: 60_000_000 }]
 *
 * @param buildingType The building's type.
 * @param currentLevel Its level, 0 while it is under construction.
 * @param nextLevel The level after it, at least 1.
 * @param rules The station rules.
 * @returns One entry per stat that the type gives.
 */
export function buildingLevelEffects(
  buildingType: string,
  currentLevel: number,
  nextLevel: number,
  rules: StationRules,
): BuildingLevelEffect[] {
  return BUILDING_LEVEL_EFFECT_KINDS.filter((kind) =>
    EFFECT_RULES[kind].gives(buildingType, rules),
  ).map((kind) => ({
    kind,
    current: EFFECT_RULES[kind].at(buildingType, currentLevel, rules),
    next: EFFECT_RULES[kind].at(buildingType, nextLevel, rules),
  }))
}
