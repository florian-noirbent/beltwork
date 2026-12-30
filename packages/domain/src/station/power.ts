import type { DeepReadonly, LevelScaling } from '@beltwork/game-config'
import { evaluateStat } from '../buildings/level-scaling.js'
import { factoryJobRules } from './factory.js'
import { coveragePermille } from './permille.js'
import type { StationRules } from './rules.js'
import { stationRigsAway, type StationBuildingState, type StationState } from './state.js'
import { isBuildingSupplied, type FuelHolder } from './water.js'

/**
 * Power (ADR-0007, sections 2 to 4 and 10) in whole watts. It is a balance computed from the state,
 * with no instant of its own.
 */

/** Config gives power in kW. */
const WATTS_PER_KILOWATT = 1000

/**
 * What decides the draw and the generation of a building type (ADR-0007, section 2).
 *
 * - `factory`: while its job runs a cycle it draws the blueprint's `base_power_kw`, scaled to its
 *   level.
 * - `rig_dock`: while `n` rigs are away it draws `activeKw + n * activeKwPerRig`, scaled to its
 *   level.
 * - `generator`: it generates its stat while supplied, and `dry_power_kw` otherwise. It always
 *   draws its idle draw.
 * - `thruster`: it always draws its idle draw. While the station moves it makes its active heat.
 * - `passive`: it is always idle.
 */
export type BuildingPowerRole =
  | { readonly kind: 'factory'; readonly activeScalePerLevel: number }
  | {
      readonly kind: 'rig_dock'
      readonly activeKw: number
      /** In kW at level 1. */
      readonly activeKwPerRig: number
      readonly activeScalePerLevel: number
    }
  | {
      readonly kind: 'generator'
      readonly generation: DeepReadonly<LevelScaling>
      readonly dryKw: number
    }
  | { readonly kind: 'thruster' }
  | { readonly kind: 'passive' }

export interface BuildingPowerRules {
  /** In kW. An active draw replaces it. */
  readonly idleKw: number
  readonly role: BuildingPowerRole
}

export interface PowerRules {
  /** By building type. A type without one draws nothing. */
  readonly buildings: ReadonlyMap<string, BuildingPowerRules>
  /**
   * Refuses a mining launch when generation is below the essential demand with the new rig away
   * (ADR-0007, section 10).
   */
  readonly launchPowerCheck: boolean
}

export interface PowerBalance {
  readonly generationW: number
  readonly demandW: number
}

/** Rounded half up, once, after scaling to the level (ADR-0007, section 3). */
export function wholeWatts(kilowatts: number): number {
  return Math.round(kilowatts * WATTS_PER_KILOWATT)
}

/** `value * scalePerLevel ^ (level - 1)` */
export function scaledToLevel(value: number, scalePerLevel: number, level: number): number {
  return value * scalePerLevel ** (level - 1)
}

/**
 * A factory that runs a cycle, a rig dock with a rig away, a generator that is supplied, or the
 * thrusters while the station moves (ADR-0007, section 2). It decides both the draw and the heat.
 */
export function isBuildingActive(
  building: StationBuildingState,
  station: FuelHolder & Pick<StationState, 'course'>,
  rules: StationRules,
  rigsAway: number,
): boolean {
  const role = rules.power.buildings.get(building.buildingType)?.role
  if (building.level < 1 || role === undefined) {
    return false
  }
  switch (role.kind) {
    case 'factory':
      return building.job?.status === 'running'
    case 'rig_dock':
      return rigsAway > 0
    case 'generator':
      return isBuildingSupplied(station, building.buildingType, rules.consumption)
    case 'thruster':
      return station.course !== null && station.course.startedAt !== null
    case 'passive':
      return false
  }
}

/** A building under construction draws nothing. One being upgraded draws at its current level. */
export function buildingDrawW(
  building: StationBuildingState,
  rules: StationRules,
  active: boolean,
  rigsAway: number,
): number {
  const power = rules.power.buildings.get(building.buildingType)
  if (building.level < 1 || power === undefined) {
    return 0
  }
  const { role } = power
  if (active && role.kind === 'factory') {
    const { blueprint } = factoryJobRules(building, activeFactoryJob(building), rules)
    return wholeWatts(
      scaledToLevel(blueprint.basePowerKw, role.activeScalePerLevel, building.level),
    )
  }
  if (active && role.kind === 'rig_dock') {
    const activeKw = role.activeKw + rigsAway * role.activeKwPerRig
    return wholeWatts(scaledToLevel(activeKw, role.activeScalePerLevel, building.level))
  }
  return wholeWatts(power.idleKw)
}

/** Throws when the factory has no job: only a factory with a job can be active. */
export function activeFactoryJob(
  building: StationBuildingState,
): NonNullable<StationBuildingState['job']> {
  if (building.job === null) {
    throw new Error(`the factory ${building.id} has no job, so it cannot be active`)
  }
  return building.job
}

/** The generation stat while supplied, and the dry baseline otherwise. */
export function buildingGenerationW(
  building: Pick<StationBuildingState, 'buildingType' | 'level'>,
  rules: StationRules,
  active: boolean,
): number {
  const role = rules.power.buildings.get(building.buildingType)?.role
  if (building.level < 1 || role?.kind !== 'generator') {
    return 0
  }
  return active ? wholeWatts(evaluateStat(role.generation, building.level)) : wholeWatts(role.dryKw)
}

export function stationPowerBalance(station: StationState, rules: StationRules): PowerBalance {
  const rigsAway = stationRigsAway(station)
  let generationW = 0
  let demandW = 0
  for (const building of station.buildings) {
    const active = isBuildingActive(building, station, rules, rigsAway)
    generationW += buildingGenerationW(building, rules, active)
    demandW += buildingDrawW(building, rules, active, rigsAway)
  }
  return { generationW, demandW }
}

/** `min(1000, floor(1000 * G / D))`, and 1000 when nothing draws (ADR-0007, section 4). */
export function powerPermille(balance: PowerBalance): number {
  return coveragePermille(balance.generationW, balance.demandW)
}

/**
 * The draw of every building that is not a factory, with one more rig away (ADR-0007, section 10).
 */
export function essentialDemandWithNewRigW(station: StationState, rules: StationRules): number {
  const rigsAway = stationRigsAway(station) + 1
  let demandW = 0
  for (const building of station.buildings) {
    if (rules.power.buildings.get(building.buildingType)?.role.kind !== 'factory') {
      demandW += buildingDrawW(
        building,
        rules,
        isBuildingActive(building, station, rules, rigsAway),
        rigsAway,
      )
    }
  }
  return demandW
}

/**
 * Config keeps the dry baseline of a generator above the essential demand of one rig, so a station
 * with a built generator can always launch its first rig, with or without water.
 */
export function isLaunchUnderpowered(station: StationState, rules: StationRules): boolean {
  if (!rules.power.launchPowerCheck) {
    return false
  }
  return (
    stationPowerBalance(station, rules).generationW < essentialDemandWithNewRigW(station, rules)
  )
}
