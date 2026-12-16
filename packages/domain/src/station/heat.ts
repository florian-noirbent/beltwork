import type { DeepReadonly, LevelScaling } from '@beltwork/game-config'
import { evaluateStat } from '../buildings/level-scaling.js'
import { factoryJobRules } from './factory.js'
import { coveragePermille } from './permille.js'
import { activeFactoryJob, isBuildingActive, scaledToLevel } from './power.js'
import type { StationRules } from './rules.js'
import { stationRigsAway, type StationBuildingState, type StationState } from './state.js'

/**
 * Heat (ADR-0007, sections 3 and 5): what a station's buildings produce and what its radiators
 * dissipate, in whole thousandths of a heat unit per second (mhps), at one instant. Heat is a
 * steady-state balance like power: nothing accumulates, and it changes only when a level, a
 * building's state or the supply changes, all at instants the simulation already processes.
 * Whether a building is active is the state of section 2 (`isBuildingActive` in `power.ts`), which
 * decides its draw and its heat together.
 */

/** Thousandths of a heat unit per second in one heat unit per second. */
export const MILLI_HPS_PER_HPS = 1000

/**
 * The heat that one building type produces while it is active (ADR-0007, section 5).
 *
 * - `blueprint`: a factory. It produces the `base_heat_hps` of its job's blueprint scaled by
 *   `scalePerLevel ^ (level - 1)`.
 * - `building`: a rig dock or a generator. It produces `activeHps * scalePerLevel ^ (level - 1)`.
 */
export type BuildingActiveHeat =
  | { readonly source: 'blueprint'; readonly scalePerLevel: number }
  | { readonly source: 'building'; readonly activeHps: number; readonly scalePerLevel: number }

/** The heat values of one building type. */
export interface BuildingHeatRules {
  /** Heat while idle, in heat units per second (`heat_rules.idle_hps`). An active heat replaces it. */
  readonly idleHps: number
  /** Heat while active, or `null` for a building type that is never active. */
  readonly active: BuildingActiveHeat | null
}

/** The heat rules of a station, part of `StationRules`. */
export interface HeatRules {
  /** The heat values of each building type, by building type. A type without one makes no heat. */
  readonly buildings: ReadonlyMap<string, BuildingHeatRules>
  /**
   * The `level_scaling` entry of the stat that `station_constraints.heat_dissipation_stat` names,
   * of each building type that scales it, by building type. Only the radiators do today.
   */
  readonly dissipationScaling: ReadonlyMap<string, DeepReadonly<LevelScaling>>
}

/** Heat produced and dissipated by a station at one instant, in whole mhps. */
export interface HeatBalance {
  /** Heat production `H`: the sum over all buildings of their heat (ADR-0007, section 5). */
  readonly productionMhps: number
  /** Dissipation `R`: the sum over all buildings of the dissipation stat at their level. */
  readonly dissipationMhps: number
}

/**
 * A heat in heat units per second as whole mhps, rounded half up (ADR-0007, section 3). Every figure
 * is computed in heat units per second at the building's level first and rounded once.
 *
 * @example
 * wholeMilliHps(3.6 * 1.18 ** 2) // 5_013
 *
 * @param hps A heat in heat units per second, zero or more.
 * @returns Whole mhps.
 */
export function wholeMilliHps(hps: number): number {
  return Math.round(hps * MILLI_HPS_PER_HPS)
}

/**
 * The heat that one building produces in a state, in whole mhps (ADR-0007, section 5). A building
 * under construction produces none. An active heat replaces the idle heat: an active factory
 * produces the `base_heat_hps` of its job's blueprint scaled to its level, and an active rig dock
 * or generator its scaled `active_hps`. A building whose upgrade is running produces at its
 * current level.
 *
 * @example
 * // A refinery at level 1 whose job runs Metal Plating (1.6 hps).
 * buildingHeatMhps(refinery, rules, true) // 1_600
 * buildingHeatMhps(refinery, rules, false) // 500
 *
 * @param building A building of the station. An active factory must have a job.
 * @param rules The station rules.
 * @param active Whether the building is active (`isBuildingActive`).
 * @returns Whole mhps.
 * @throws DomainError `invalid_station_state` when the job's blueprint is one the rules do not run
 *   in the building (see `removeUnrunnableFactoryJobs`).
 * @throws Error when an active factory has no job, which is a bug of the caller.
 */
export function buildingHeatMhps(
  building: StationBuildingState,
  rules: StationRules,
  active: boolean,
): number {
  const heat = rules.heat.buildings.get(building.buildingType)
  if (building.level < 1 || heat === undefined) {
    return 0
  }
  if (!active || heat.active === null) {
    return wholeMilliHps(heat.idleHps)
  }
  const activeHps =
    heat.active.source === 'blueprint'
      ? factoryJobRules(building, activeFactoryJob(building), rules).blueprint.baseHeatHps
      : heat.active.activeHps
  return wholeMilliHps(scaledToLevel(activeHps, heat.active.scalePerLevel, building.level))
}

/**
 * The heat that one building dissipates, in whole mhps (ADR-0007, section 5): the dissipation stat
 * at its level, for a built building whose type scales it, and 0 otherwise.
 *
 * @example
 * buildingDissipationMhps(radiatorsAtLevel3, rules) // 5_013
 *
 * @param building A building of the station, or any value with its type and level.
 * @param rules The station rules.
 * @returns Whole mhps.
 */
export function buildingDissipationMhps(
  building: Pick<StationBuildingState, 'buildingType' | 'level'>,
  rules: Pick<StationRules, 'heat'>,
): number {
  const scaling = rules.heat.dissipationScaling.get(building.buildingType)
  if (building.level < 1 || scaling === undefined) {
    return 0
  }
  return wholeMilliHps(evaluateStat(scaling, building.level))
}

/**
 * The heat produced and dissipated by a station at the instant of its state (ADR-0007, section 5).
 *
 * @example
 * // Row a of example 1 of ADR-0007: a supplied reactor, storage, life support, scanner, docks and
 * // radiators at level 1, and a refinery running Metal Plating.
 * stationHeatBalance(station, rules) // { productionMhps: 5_000, dissipationMhps: 3_600 }
 *
 * @param station The station.
 * @param rules The station rules.
 * @returns Whole mhps.
 */
export function stationHeatBalance(station: StationState, rules: StationRules): HeatBalance {
  const rigsAway = stationRigsAway(station)
  let productionMhps = 0
  let dissipationMhps = 0
  for (const building of station.buildings) {
    const active = isBuildingActive(building, station, rules, rigsAway)
    productionMhps += buildingHeatMhps(building, rules, active)
    dissipationMhps += buildingDissipationMhps(building, rules)
  }
  return { productionMhps, dissipationMhps }
}

/**
 * The heat factor in whole thousandths (ADR-0007, section 5): `min(1000, floor(1000 * R / H))`,
 * and 1000 when nothing produces heat.
 *
 * @example
 * heatPermille({ productionMhps: 6_500, dissipationMhps: 3_600 }) // 553
 *
 * @param balance Heat produced and dissipated.
 * @returns A whole number from 0 to 1000.
 */
export function heatPermille(balance: HeatBalance): number {
  return coveragePermille(balance.dissipationMhps, balance.productionMhps)
}
