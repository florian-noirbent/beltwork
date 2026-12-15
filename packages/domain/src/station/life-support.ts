import { allowedFactoryLevel, type FactoryGateScaling } from '../construction/factory-gate.js'
import type { BuildingLevels } from '../construction/prerequisites.js'
import type { StationRules } from './rules.js'
import type { StationBuildingState } from './state.js'
import { isBuildingSupplied, type ConsumptionRules, type FuelHolder } from './water.js'

/**
 * Life support (roadmap item `P4-05`, ADR-0007, sections 6 and 7): the building that scales the
 * stat that `station_constraints.factory_gate_stat` names. It does two things, and only these:
 *
 * - its level caps the level of the station's factories (the gate, `allowedFactoryLevel`), which
 *   the upgrade command checks; the gate reads the level only, never the water;
 * - it burns water like the reactor (`burnRates` in `water.ts` reads every building's
 *   `consumes_per_sec`), and while it is dry the station efficiency factor is the floor
 *   (`stationEfficiency`), so factories slow down and nothing stops (decision D17).
 */

/** The life support rules of a station. */
export interface LifeSupportRules {
  /** The gate stat of each building type that scales it: every life support building type. */
  readonly gateScaling: FactoryGateScaling
}

/**
 * The life support gate of a building type on a station: the highest level that the gate allows a
 * factory (`allowedFactoryLevel`) when the type is a factory, and `undefined` for any other type,
 * which the gate never caps. The upgrade command checks a factory's next level against it, and the
 * station snapshot shows it on a factory's next level.
 *
 * @example
 * // Life support at level 3, whose gate is 1 plus 1 per level.
 * factoryLevelGate('refinery', new Map([['life_support', 3]]), rules) // 3
 * factoryLevelGate('storage', new Map([['life_support', 3]]), rules) // undefined
 *
 * @param buildingType The building's type.
 * @param levels Built level of each building of the station, by building type.
 * @param rules The factory building types and the life support rules.
 * @returns A whole number of at least 0 for a factory, `undefined` otherwise.
 */
export function factoryLevelGate(
  buildingType: string,
  levels: BuildingLevels,
  rules: Pick<StationRules, 'factoryBuildings' | 'lifeSupport'>,
): number | undefined {
  return rules.factoryBuildings.has(buildingType)
    ? allowedFactoryLevel(levels, rules.lifeSupport.gateScaling)
    : undefined
}

/**
 * Whether a building is life support: built (level 1 or more) and of a type that scales the gate
 * stat. A building under construction does not exist for the station rules (ADR-0007, section 2).
 *
 * @param building A building of the station.
 * @param lifeSupport The life support rules.
 * @returns `true` for built life support.
 */
export function isBuiltLifeSupport(
  building: Pick<StationBuildingState, 'buildingType' | 'level'>,
  lifeSupport: LifeSupportRules,
): boolean {
  return building.level >= 1 && lifeSupport.gateScaling.has(building.buildingType)
}

/**
 * Whether the station's life support is dry (ADR-0007, sections 6 and 7): some built life support
 * building lacks a resource it consumes, that is, the resource's fuel (whole units and consumption
 * remainder) is zero. A station without built life support, or whose life support consumes
 * nothing, is never dry. While it is dry the station efficiency factor is the floor.
 *
 * @example
 * // Row f of example 1 of ADR-0007: water has run out.
 * isLifeSupportDry(station, rules) // true
 *
 * @param station The station, or any value with its buildings, inventory and remainders.
 * @param rules The life support and consumption rules.
 * @returns `true` while life support is dry.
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
