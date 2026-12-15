import type { DeepReadonly, LevelScaling } from '@beltwork/game-config'
import { evaluateStat } from '../buildings/level-scaling.js'
import type { BuildingLevels } from './prerequisites.js'

/**
 * The life support gate (roadmap item `P4-05`, ADR-0007, section 7): the `level_scaling` entry of
 * the stat that `station_constraints.factory_gate_stat` names (`max_factory_level_gate`), by the
 * building type that scales it. A building that scales it is life support.
 */
export type FactoryGateScaling = ReadonlyMap<string, DeepReadonly<LevelScaling>>

/**
 * The factory level that one building allows through the life support gate: the gate stat at its
 * level, rounded down, for a built building whose type scales it, and 0 otherwise. A building under
 * construction (level 0) allows nothing.
 *
 * @example
 * // Life support, whose gate is 1 plus 1 per level.
 * buildingFactoryGate({ buildingType: 'life_support', level: 3 }, gateScaling) // 3
 * buildingFactoryGate({ buildingType: 'storage', level: 3 }, gateScaling) // 0
 *
 * @param building A building, or any value with its type and level.
 * @param gateScaling The gate stat of each building type that scales it.
 * @returns A whole number of at least 0.
 */
export function buildingFactoryGate(
  building: { readonly buildingType: string; readonly level: number },
  gateScaling: FactoryGateScaling,
): number {
  const scaling = gateScaling.get(building.buildingType)
  if (building.level < 1 || scaling === undefined) {
    return 0
  }
  return Math.floor(evaluateStat(scaling, building.level))
}

/**
 * The highest level that the life support gate allows a factory of a station: the gate of each
 * built building that scales the gate stat ({@link buildingFactoryGate}), and the largest of
 * those. A building under construction (level 0) allows nothing, and one being upgraded counts at
 * its current level, as every stat does (ADR-0007, section 2). The gate depends on the levels only,
 * not on water: dry life support still allows its level.
 *
 * @example
 * // Life support at level 3, whose gate is 1 plus 1 per level.
 * allowedFactoryLevel(new Map([['life_support', 3]]), gateScaling) // 3
 * allowedFactoryLevel(new Map([['storage', 2]]), gateScaling) // 0, no life support
 *
 * @param levels Built level of each building of the station, by building type.
 * @param gateScaling The gate stat of each building type that scales it.
 * @returns A whole number of at least 0: a factory may reach this level and no higher.
 */
export function allowedFactoryLevel(
  levels: BuildingLevels,
  gateScaling: FactoryGateScaling,
): number {
  let allowed = 0
  for (const buildingType of gateScaling.keys()) {
    allowed = Math.max(
      allowed,
      buildingFactoryGate({ buildingType, level: levels.get(buildingType) ?? 0 }, gateScaling),
    )
  }
  return allowed
}
