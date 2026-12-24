import { allowedFactoryLevel, type FactoryGateScaling } from '../construction/factory-gate.js'
import type { BuildingLevels } from '../construction/prerequisites.js'
import type { StationRules } from './rules.js'
import type { StationBuildingState } from './state.js'
import { isBuildingSupplied, type ConsumptionRules, type FuelHolder } from './water.js'

export interface LifeSupportRules {
  /** Every building type that scales the gate stat is life support. */
  readonly gateScaling: FactoryGateScaling
}

/** `undefined` for a type that is no factory, which the gate never caps. */
export function factoryLevelGate(
  buildingType: string,
  levels: BuildingLevels,
  rules: Pick<StationRules, 'factoryBuildings' | 'lifeSupport'>,
): number | undefined {
  return rules.factoryBuildings.has(buildingType)
    ? allowedFactoryLevel(levels, rules.lifeSupport.gateScaling)
    : undefined
}

/** A building under construction does not exist for the station rules. */
export function isBuiltLifeSupport(
  building: Pick<StationBuildingState, 'buildingType' | 'level'>,
  lifeSupport: LifeSupportRules,
): boolean {
  return building.level >= 1 && lifeSupport.gateScaling.has(building.buildingType)
}

/**
 * Some built life support building lacks a resource it consumes (ADR-0007, section 6). A station
 * without life support is never dry.
 */
export function isLifeSupportDry(
  station: FuelHolder & { readonly buildings: readonly StationBuildingState[] },
  rules: { readonly lifeSupport: LifeSupportRules; readonly consumption: ConsumptionRules },
): boolean {
  return station.buildings.some(
    (building) =>
      isBuiltLifeSupport(building, rules.lifeSupport) &&
      !isBuildingSupplied(station, building.buildingType, rules.consumption),
  )
}
