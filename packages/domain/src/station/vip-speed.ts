import type { StationState } from './state.js'
import { isVip } from './vip.js'

export interface VipRules {
  /** At least 1. It divides the time of a construction or an upgrade. */
  readonly buildSpeedMultiplier: number
  /** At least 1. For the flights of rigs and freighters. */
  readonly shipSpeedMultiplier: number
}

/** Of a job that starts at `at`, which keeps it to its end. */
export function stationBuildSpeed(
  station: Pick<StationState, 'vipUntil'>,
  at: number,
  rules: VipRules,
): number {
  return isVip(station, at) ? rules.buildSpeedMultiplier : 1
}

/** The craft as it flies when the station launches it at `at`. A trip keeps the speed it left with. */
export function launchedCraft<Craft extends { readonly moveSpeedUnitsPerMin: number }>(
  craft: Craft,
  station: Pick<StationState, 'vipUntil'>,
  at: number,
  rules: VipRules,
): Craft {
  return isVip(station, at)
    ? { ...craft, moveSpeedUnitsPerMin: craft.moveSpeedUnitsPerMin * rules.shipSpeedMultiplier }
    : craft
}
