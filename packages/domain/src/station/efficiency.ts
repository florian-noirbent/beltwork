import { heatPermille, stationHeatBalance, type HeatBalance } from './heat.js'
import { isLifeSupportDry } from './life-support.js'
import { PERMILLE } from './permille.js'
import { powerPermille, stationPowerBalance, type PowerBalance } from './power.js'
import type { StationRules } from './rules.js'
import type { StationState } from './state.js'

/**
 * The station efficiency factor (ADR-0007, section 7), in whole thousandths. It fixes the duration
 * of every cycle that starts at an instant and never falls below the configured floor, so a cycle
 * always ends.
 */

/**
 * One reason at a time:
 *
 * - `no_water`: life support is dry.
 * - `low_power`: the power factor is at most the heat factor.
 * - `too_hot`: the heat factor is the lower one.
 */
export const SLOWDOWN_REASONS = ['low_power', 'too_hot', 'no_water'] as const

export type SlowdownReason = (typeof SLOWDOWN_REASONS)[number]

export interface StationFactors {
  readonly powerPermille: number
  readonly heatPermille: number
  /** Holds the station factor at the floor. */
  readonly lifeSupportDry: boolean
  readonly stationPermille: number
}

export interface StationEfficiency extends StationFactors {
  readonly power: PowerBalance
  readonly heat: HeatBalance
}

/**
 * Config keeps the floor a whole number of thousandths, so the rounding only removes the binary
 * error.
 */
export function efficiencyFloorPermille(floor: number): number {
  return Math.round(PERMILLE * floor)
}

/** The floor while life support is dry, otherwise `max(floor, min(power, heat))`. */
export function stationFactorPermille(
  power: number,
  heat: number,
  floorPermille: number,
  lifeSupportDry: boolean,
): number {
  return lifeSupportDry ? floorPermille : Math.max(floorPermille, Math.min(power, heat))
}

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

/** `null` at full speed. A dry station with a floor of 1000 runs at full speed too. */
export function stationSlowdownReason(factors: StationFactors): SlowdownReason | null {
  if (factors.stationPermille >= PERMILLE) {
    return null
  }
  if (factors.lifeSupportDry) {
    return 'no_water'
  }
  return factors.powerPermille <= factors.heatPermille ? 'low_power' : 'too_hot'
}
