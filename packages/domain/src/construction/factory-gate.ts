import type { DeepReadonly, LevelScaling } from '@beltwork/game-config'
import { evaluateStat } from '../buildings/level-scaling.js'
import type { BuildingLevels } from './prerequisites.js'

/**
 * The `level_scaling` entry of the life support gate stat, by building type (ADR-0007, section 7).
 */
export type FactoryGateScaling = ReadonlyMap<string, DeepReadonly<LevelScaling>>

/**
 * The factory level that one building allows through the gate: 0 while it is under construction or
 * when its type does not scale the gate.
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
 * The highest level the life support gate allows a factory of a station. It depends on the levels
 * only: dry life support still allows its level.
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
