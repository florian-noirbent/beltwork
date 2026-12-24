import { heatPermille, stationHeatBalance, type HeatBalance } from './heat.js'
import { isLifeSupportDry } from './life-support.js'
import { PERMILLE } from './permille.js'
import { powerPermille, stationPowerBalance, type PowerBalance } from './power.js'
import type { StationRules } from './rules.js'
import type { StationState } from './state.js'

/**
 * The station efficiency factor (ADR-0007, section 7): how fast a station's factories run the
 * cycles that start at an instant, in whole thousandths. It combines the power factor and the heat
 * factor and never falls below the configured floor, so a cycle always ends, and it is the floor
 * while life support is dry (decision D17). The station factor
 * term (`terms/station-factor.ts`) reads it in step `station_factor` of an instant and fixes the
 * duration of every cycle that started at that instant with it.
 */

/**
 * Why a station runs its factories' cycles below full speed (ADR-0007, section 7), one reason at
 * a time:
 *
 * - `no_water`: life support is dry, which holds the factor at the floor;
 * - `low_power`: generation covers less of the demand than dissipation covers of the heat, or
 *   exactly as much;
 * - `too_hot`: dissipation covers less of the heat than generation covers of the demand.
 */
export const SLOWDOWN_REASONS = ['low_power', 'too_hot', 'no_water'] as const

/** A reason from `SLOWDOWN_REASONS`. */
export type SlowdownReason = (typeof SLOWDOWN_REASONS)[number]

/** The factors of a station at one instant. */
export interface StationFactors {
  /** The power factor in whole thousandths (ADR-0007, section 4). */
  readonly powerPermille: number
  /** The heat factor in whole thousandths (ADR-0007, section 5). */
  readonly heatPermille: number
  /** Whether life support is dry, which holds the station factor at the floor (section 7). */
  readonly lifeSupportDry: boolean
  /** The station efficiency factor in whole thousandths (ADR-0007, section 7). */
  readonly stationPermille: number
}

/** Generation and demand, heat and dissipation, and the factors of a station at one instant. */
export interface StationEfficiency extends StationFactors {
  /** Generation and demand, in whole watts. */
  readonly power: PowerBalance
  /** Heat produced and dissipated, in whole mhps. */
  readonly heat: HeatBalance
}

/**
 * The efficiency floor of `station_constraints.efficiency_floor` in whole thousandths:
 * `round(1000 * floor)` (ADR-0007, section 7). Config keeps the floor a whole number of thousandths
 * above 0 and at most 1, so the rounding only removes the binary error of the decimal value.
 *
 * @example
 * efficiencyFloorPermille(0.25) // 250
 *
 * @param floor The floor, above 0 and at most 1.
 * @returns A whole number from 1 to 1000.
 */
export function efficiencyFloorPermille(floor: number): number {
  return Math.round(PERMILLE * floor)
}

/**
 * The station efficiency factor from the power and heat factors (ADR-0007, section 7): the floor
 * while life support is dry, and `max(floor, min(power, heat))` otherwise.
 *
 * @example
 * stationFactorPermille(1000, 553, 250, false) // 553
 * stationFactorPermille(1000, 0, 250, false) // 250, row e of example 1: no radiators
 * stationFactorPermille(1000, 1000, 250, true) // 250, row f of example 1: water has run out
 *
 * @param power The power factor in whole thousandths.
 * @param heat The heat factor in whole thousandths.
 * @param floorPermille The efficiency floor in whole thousandths.
 * @param lifeSupportDry Whether life support is dry (`isLifeSupportDry`).
 * @returns A whole number from `floorPermille` to 1000.
 */
export function stationFactorPermille(
  power: number,
  heat: number,
  floorPermille: number,
  lifeSupportDry: boolean,
): number {
  return lifeSupportDry ? floorPermille : Math.max(floorPermille, Math.min(power, heat))
}

/**
 * The factors that a station's balances and life support give (ADR-0007, sections 4 to 7).
 *
 * @param power Generation and demand.
 * @param heat Heat produced and dissipated.
 * @param lifeSupportDry Whether life support is dry (`isLifeSupportDry`).
 * @param floorPermille The efficiency floor in whole thousandths.
 * @returns The factors.
 */
export function stationFactors(
  power: PowerBalance,
  heat: HeatBalance,
  lifeSupportDry: boolean,
  floorPermille: number,
): StationFactors {
  const powerFactor = powerPermille(power)
  const heatFactor = heatPermille(heat)
  return {
    powerPermille: powerFactor,
    heatPermille: heatFactor,
    lifeSupportDry,
    stationPermille: stationFactorPermille(powerFactor, heatFactor, floorPermille, lifeSupportDry),
  }
}

/**
 * The power and heat balances of a station at the instant of its state, whether its life support
 * is dry, and its three factors (ADR-0007, sections 4 to 7).
 *
 * @example
 * // Row b of example 1 of ADR-0007: row a with a rig away.
 * stationEfficiency(station, rules)
 * // { power: { generationW: 120_000, demandW: 49_000 },
 * //   heat: { productionMhps: 6_500, dissipationMhps: 3_600 },
 * //   powerPermille: 1000, heatPermille: 553, lifeSupportDry: false, stationPermille: 553 }
 *
 * @param station The station.
 * @param rules The station rules.
 * @returns The balances and the factors.
 * @throws DomainError `invalid_station_state` when a running job's blueprint is one the rules do
 *   not run in the building (see `removeUnrunnableFactoryJobs`).
 */
export function stationEfficiency(station: StationState, rules: StationRules): StationEfficiency {
  const power = stationPowerBalance(station, rules)
  const heat = stationHeatBalance(station, rules)
  const lifeSupportDry = isLifeSupportDry(station, rules)
  return {
    power,
    heat,
    ...stationFactors(power, heat, lifeSupportDry, rules.efficiencyFloorPermille),
  }
}

/**
 * The one reason why a station runs below full speed (ADR-0007, section 7): none while the station
 * factor is full speed, otherwise `no_water` while life support is dry, `low_power` while the power
 * factor is not above the heat factor, and `too_hot` while it is. A dry station with a floor of
 * 1000 runs at full speed, so it has no reason.
 *
 * @example
 * // Row g of example 1 of ADR-0007: power 636, heat 882.
 * stationSlowdownReason({ powerPermille: 636, heatPermille: 882, lifeSupportDry: false, stationPermille: 636 })
 * // 'low_power'
 *
 * @param factors The factors of the station.
 * @returns The reason, or `null` at full speed.
 */
export function stationSlowdownReason(factors: StationFactors): SlowdownReason | null {
  if (factors.stationPermille >= PERMILLE) {
    return null
  }
  if (factors.lifeSupportDry) {
    return 'no_water'
  }
  return factors.powerPermille <= factors.heatPermille ? 'low_power' : 'too_hot'
}
