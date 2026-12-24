import type { DeepReadonly, LevelScaling } from '@beltwork/game-config'
import { evaluateStat } from '../buildings/level-scaling.js'

/** Levels below 1 count as level 1, and fractional levels are rounded down. */
export function miningRateMultiplierForLevel(
  level: number,
  rateScaling: DeepReadonly<LevelScaling>,
): number {
  return evaluateStat(rateScaling, Math.max(1, Math.floor(level)))
}

interface MiningRateFactors {
  readonly rigSpeedUnitsPerMin: number
  readonly docksRateMultiplier: number
  /** `null` when the config no longer has the template. It then counts as 1. */
  readonly yieldMultiplier: number | null
}

const MILLIONTHS = 1_000_000

function toMillionths(rate: number): number {
  return Math.round(rate * MILLIONTHS) / MILLIONTHS
}

/**
 * Multiplies the docks' rate already rounded to the millionth, the one the station snapshot shows,
 * so the launch and a client's preview get the same rate to the last digit.
 */
export function miningRateAtAsteroid(
  docksRateUnitsPerMin: number,
  yieldMultiplier: number | null,
): number {
  return toMillionths(docksRateUnitsPerMin * (yieldMultiplier ?? 1))
}

/** Rounded to the millionth, after the docks' multiplier and again after the asteroid's. */
export function miningRateUnitsPerMin(factors: MiningRateFactors): number {
  return miningRateAtAsteroid(
    toMillionths(factors.rigSpeedUnitsPerMin * factors.docksRateMultiplier),
    factors.yieldMultiplier,
  )
}
