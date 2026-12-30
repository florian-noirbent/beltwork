import type { DeepReadonly, LevelScaling } from '@beltwork/game-config'
import { evaluateStat } from '../buildings/level-scaling.js'
import { factoryJobRules } from './factory.js'
import { coveragePermille } from './permille.js'
import { activeFactoryJob, isBuildingActive, scaledToLevel } from './power.js'
import type { StationRules } from './rules.js'
import { stationRigsAway, type StationBuildingState, type StationState } from './state.js'

const MILLI_HPS_PER_HPS = 1000

/**
 * The heat of an active building, scaled by `scalePerLevel ^ (level - 1)` (ADR-0007, section 5). A
 * factory (`blueprint`) starts from its blueprint's `base_heat_hps`, a rig dock, a generator or the
 * thrusters (`building`) from `activeHps`.
 */
export type BuildingActiveHeat =
  | { readonly source: 'blueprint'; readonly scalePerLevel: number }
  | { readonly source: 'building'; readonly activeHps: number; readonly scalePerLevel: number }

export interface BuildingHeatRules {
  /** An active heat replaces it. */
  readonly idleHps: number
  /** `null` for a building type that is never active. */
  readonly active: BuildingActiveHeat | null
}

export interface HeatRules {
  /** By building type. A type without one makes no heat. */
  readonly buildings: ReadonlyMap<string, BuildingHeatRules>
  /** The dissipation stat of each building type that scales it. */
  readonly dissipationScaling: ReadonlyMap<string, DeepReadonly<LevelScaling>>
}

export interface HeatBalance {
  readonly productionMhps: number
  readonly dissipationMhps: number
}

/** Rounded half up, once, after scaling to the level (ADR-0007, section 3). */
export function wholeMilliHps(hps: number): number {
  return Math.round(hps * MILLI_HPS_PER_HPS)
}

/**
 * A building under construction produces none. One being upgraded produces at its current level.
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

/** 0 for a building that is not built or does not scale the stat. */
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

/** `min(1000, floor(1000 * R / H))`, and 1000 when nothing produces heat (ADR-0007, section 5). */
export function heatPermille(balance: HeatBalance): number {
  return coveragePermille(balance.dissipationMhps, balance.productionMhps)
}
