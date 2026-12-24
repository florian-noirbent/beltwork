import { buildingFactoryGate } from '../construction/factory-gate.js'
import { miningRigCargoForLevel } from '../mining/rig-cargo.js'
import { buildingDissipationMhps } from './heat.js'
import { buildingGenerationW } from './power.js'
import type { StationRules } from './rules.js'
import { buildingCapacityCm3 } from './storage.js'

/**
 * What a level of a building gives its station, computed as the station rules count it.
 *
 * - `power_generation_w`: the generation while supplied with water, in watts.
 * - `heat_dissipation_mhps`: in mhps.
 * - `storage_capacity_cm3`: in cm3.
 * - `factory_level_gate`: the highest factory level it allows.
 * - `rig_cargo_units`: the units each mining rig carries home at most.
 */
export const BUILDING_LEVEL_EFFECT_KINDS = [
  'power_generation_w',
  'heat_dissipation_mhps',
  'storage_capacity_cm3',
  'factory_level_gate',
  'rig_cargo_units',
] as const

type BuildingLevelEffectKind = (typeof BUILDING_LEVEL_EFFECT_KINDS)[number]

interface BuildingLevelEffect {
  readonly kind: BuildingLevelEffectKind
  /** 0 for a building under construction. */
  readonly current: number
  readonly next: number
}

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
 * In the order of {@link BUILDING_LEVEL_EFFECT_KINDS}. Empty for a type that gives none, such as a
 * factory.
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
