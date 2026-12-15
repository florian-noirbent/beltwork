import type { DeepReadonly, LevelScaling } from '@beltwork/game-config'
import { evaluateStat } from '../buildings/level-scaling.js'
import { factoryJobRules } from './factory.js'
import type { StationRules } from './rules.js'
import { stationRigsAway, type StationBuildingState, type StationState } from './state.js'
import { isBuildingSupplied } from './water.js'

/**
 * Power (ADR-0007, sections 2 to 4 and 10): what a station generates and what its buildings draw,
 * in whole watts, at one instant. Power is a steady-state balance: it is computed from the state
 * and has no instant of its own. It changes only when a level, a building's state or the supply
 * changes, which all happen at instants the simulation already processes.
 */

/** Watts in one kilowatt: config gives power in kW, the rules count whole watts. */
export const WATTS_PER_KILOWATT = 1000

/** Thousandths in one: the scale of the power factor. */
const PERMILLE = 1000

/**
 * What decides the draw and the generation of a building type (ADR-0007, section 2).
 *
 * - `factory`: a building that some blueprint runs in. While its job runs a cycle it is active and
 *   draws the blueprint's `base_power_kw` scaled by `activeScalePerLevel ^ (level - 1)`.
 * - `rig_dock`: a building with a mining rig. While a rig of the station is away it is active and
 *   draws `activeKw * activeScalePerLevel ^ (level - 1)`.
 * - `generator`: a building that scales `station_constraints.power_generation_stat`. While it is
 *   supplied with what it consumes it generates that stat at its level, and otherwise its
 *   `dry_power_kw`, the baseline of D17. It draws its idle draw either way.
 * - `passive`: any other building. It is always idle.
 */
export type BuildingPowerRole =
  | { readonly kind: 'factory'; readonly activeScalePerLevel: number }
  | { readonly kind: 'rig_dock'; readonly activeKw: number; readonly activeScalePerLevel: number }
  | {
      readonly kind: 'generator'
      readonly generation: DeepReadonly<LevelScaling>
      readonly dryKw: number
    }
  | { readonly kind: 'passive' }

/** The power values of one building type. */
export interface BuildingPowerRules {
  /** Draw while idle, in kW (`power_rules.idle_kw`). An active draw replaces it. */
  readonly idleKw: number
  /** The role that decides its active draw and its generation. */
  readonly role: BuildingPowerRole
}

/** The power rules of a station, part of `StationRules`. */
export interface PowerRules {
  /** The power values of each building type, by building type. A type without one draws nothing. */
  readonly buildings: ReadonlyMap<string, BuildingPowerRules>
  /**
   * Whether a mining launch is refused when generation is below the essential demand with the new
   * rig away (`station_constraints.launch_power_check`, D34, ADR-0007, section 10).
   */
  readonly launchPowerCheck: boolean
}

/** Generation and demand of a station at one instant, in whole watts. */
export interface PowerBalance {
  /** Generation `G`: the sum over the generators of their output (ADR-0007, section 4). */
  readonly generationW: number
  /** Demand `D`: the sum over all buildings of their draw. */
  readonly demandW: number
}

/**
 * A power in kW as whole watts, rounded half up (ADR-0007, section 3). Every figure is computed in
 * kW at the building's level first and rounded once.
 *
 * @example
 * wholeWatts(18 * 1.11 ** 9) // 46_045
 *
 * @param kilowatts A power in kW, zero or more.
 * @returns Whole watts.
 */
export function wholeWatts(kilowatts: number): number {
  return Math.round(kilowatts * WATTS_PER_KILOWATT)
}

/** An active value in kW scaled to a level: `kw * scalePerLevel ^ (level - 1)`. */
function scaledToLevel(kilowatts: number, scalePerLevel: number, level: number): number {
  return kilowatts * scalePerLevel ** (level - 1)
}

/**
 * The draw of one building of a station, in whole watts (ADR-0007, section 4). A building under
 * construction draws nothing. An active draw replaces the idle draw: a factory is active while its
 * job runs a cycle, and a rig dock while `rigsAway` is above 0. A building whose upgrade is running
 * draws at its current level.
 *
 * @example
 * // A refinery at level 1 running Metal Plating (16 kW).
 * buildingDrawW(refinery, rules, stationRigsAway(station)) // 16_000
 *
 * @param building A building of the station.
 * @param rules The station rules.
 * @param rigsAway The rigs of the station that are away.
 * @returns Whole watts.
 * @throws DomainError `invalid_station_state` when a running job's blueprint is one the rules do
 *   not run in the building (see `removeUnrunnableFactoryJobs`).
 */
export function buildingDrawW(
  building: StationBuildingState,
  rules: StationRules,
  rigsAway: number,
): number {
  const power = rules.power.buildings.get(building.buildingType)
  if (building.level < 1 || power === undefined) {
    return 0
  }
  const { role } = power
  if (role.kind === 'factory' && building.job?.status === 'running') {
    const { blueprint } = factoryJobRules(building, building.job, rules)
    return wholeWatts(
      scaledToLevel(blueprint.basePowerKw, role.activeScalePerLevel, building.level),
    )
  }
  if (role.kind === 'rig_dock' && rigsAway > 0) {
    return wholeWatts(scaledToLevel(role.activeKw, role.activeScalePerLevel, building.level))
  }
  return wholeWatts(power.idleKw)
}

/**
 * The generation of one building of a station, in whole watts (ADR-0007, section 4): for a built
 * generator, the generation stat at its level while it is supplied with what it consumes, and its
 * dry baseline while it is not. Any other building, and a generator under construction, generates
 * nothing.
 *
 * @param building A building of the station.
 * @param station The station, for the fuel of what the building consumes.
 * @param rules The station rules.
 * @returns Whole watts.
 */
export function buildingGenerationW(
  building: StationBuildingState,
  station: StationState,
  rules: StationRules,
): number {
  const role = rules.power.buildings.get(building.buildingType)?.role
  if (building.level < 1 || role?.kind !== 'generator') {
    return 0
  }
  return isBuildingSupplied(station, building.buildingType, rules.consumption)
    ? wholeWatts(evaluateStat(role.generation, building.level))
    : wholeWatts(role.dryKw)
}

/**
 * The generation and the demand of a station at the instant of its state (ADR-0007, section 4).
 *
 * @example
 * // Row a of example 1 of ADR-0007: a supplied reactor, storage, life support, scanner, docks and
 * // radiators at level 1, and a refinery running Metal Plating.
 * stationPowerBalance(station, rules) // { generationW: 120_000, demandW: 35_000 }
 *
 * @param station The station.
 * @param rules The station rules.
 * @returns Whole watts.
 */
export function stationPowerBalance(station: StationState, rules: StationRules): PowerBalance {
  const rigsAway = stationRigsAway(station)
  let generationW = 0
  let demandW = 0
  for (const building of station.buildings) {
    generationW += buildingGenerationW(building, station, rules)
    demandW += buildingDrawW(building, rules, rigsAway)
  }
  return { generationW, demandW }
}

/**
 * The power factor in whole thousandths (ADR-0007, section 4): `min(1000, floor(1000 * G / D))`,
 * and 1000 when nothing draws.
 *
 * @example
 * powerPermille({ generationW: 120_000, demandW: 188_606 }) // 636
 *
 * @param balance Generation and demand.
 * @returns A whole number from 0 to 1000.
 */
export function powerPermille(balance: PowerBalance): number {
  if (balance.demandW === 0) {
    return PERMILLE
  }
  return Math.min(PERMILLE, Math.floor((PERMILLE * balance.generationW) / balance.demandW))
}

/**
 * The essential demand of a station with one more rig away (ADR-0007, section 10): the draw of
 * every building that is not a factory, with the rig dock active. It is what a mining launch adds
 * its rig to.
 *
 * @param station The station.
 * @param rules The station rules.
 * @returns Whole watts.
 */
export function essentialDemandWithNewRigW(station: StationState, rules: StationRules): number {
  const rigsAway = stationRigsAway(station) + 1
  let demandW = 0
  for (const building of station.buildings) {
    if (rules.power.buildings.get(building.buildingType)?.role.kind !== 'factory') {
      demandW += buildingDrawW(building, rules, rigsAway)
    }
  }
  return demandW
}

/**
 * Whether a mining launch is refused for power (D34, ADR-0007, section 10): the check of
 * `station_constraints.launch_power_check` is on, and the station's generation is below its
 * essential demand with the new rig away. While the check is off, power refuses no launch.
 *
 * Config keeps the dry baseline of a generator above the largest essential demand that one rig away
 * can cause, so a station with a built generator can always launch its first rig, with water or
 * without. A station without a generator generates nothing and launches no rig while the check is
 * on.
 *
 * @example
 * // A dry reactor (80 kW), storage, scanner, life support, radiators and docks at level 1.
 * isLaunchUnderpowered(station, rules) // false: 80 000 W against 33 000 W
 *
 * @param station The station, settled to the instant of the launch.
 * @param rules The station rules.
 * @returns `true` when the launch must be refused with `insufficient_power`.
 */
export function isLaunchUnderpowered(station: StationState, rules: StationRules): boolean {
  if (!rules.power.launchPowerCheck) {
    return false
  }
  return (
    stationPowerBalance(station, rules).generationW < essentialDemandWithNewRigW(station, rules)
  )
}
