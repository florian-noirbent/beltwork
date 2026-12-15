import type { DeepReadonly, LevelScaling } from '@beltwork/game-config'
import { evaluateStat } from '../buildings/level-scaling.js'

/**
 * The mining rate (roadmap item `P5-02`): how many units a rig mines in one minute at an asteroid.
 * It is the product of three config values:
 *
 * - the rig's `mining_speed_units_per_min` (`buildings.json`, the docks' `operational_rules.rig`);
 * - the docks' rate multiplier at their level, the stat that `asteroids.json`
 *   `mining_rules.mining_rate_stat` names (`miningRateMultiplierForLevel`);
 * - the `yield_multiplier` of the asteroid's template (`asteroids.json`).
 *
 * The launch computes it once and stores it on the operation (`MiningOperation.miningRateUnitsPerMin`),
 * so the mining phase lasts as long as it would have at launch, even if the docks are upgraded
 * while the rig is away. The haul does not change: a richer asteroid or better docks fill the
 * reserved cargo sooner, they do not add units to it (ADR-0010, section 5).
 */

/**
 * The docks' rate multiplier at a docks level, from the docks' `level_scaling` entry for the rate
 * stat. Like `miningRigCapacityForLevel`, it accepts any level: levels below 1 count as level 1
 * and fractional levels are rounded down.
 *
 * @param level Mining docks level.
 * @param rateScaling The docks' `level_scaling` entry for the rate stat.
 * @returns The multiplier: `base` at level 1, then as the entry's growth form gives.
 */
export function miningRateMultiplierForLevel(
  level: number,
  rateScaling: DeepReadonly<LevelScaling>,
): number {
  return evaluateStat(rateScaling, Math.max(1, Math.floor(level)))
}

/** The three factors of a mining rate. */
export interface MiningRateFactors {
  /** The rig's mining speed from the config, in units per minute, greater than zero. */
  readonly rigSpeedUnitsPerMin: number
  /** The docks' rate multiplier at their level (`miningRateMultiplierForLevel`). */
  readonly docksRateMultiplier: number
  /**
   * The `yield_multiplier` of the asteroid's template, or `null` when the config no longer has the
   * template. A rig then mines at the docks' rate, as if the multiplier were 1; its cargo is lost
   * at the return anyway (`returnHome`).
   */
  readonly yieldMultiplier: number | null
}

/** Millionths in one unit: the precision of a mining rate. */
const MILLIONTHS = 1_000_000

/**
 * Units a rig mines in one minute: rig speed times docks multiplier times yield multiplier,
 * rounded to the nearest millionth of a unit, so that the rate an operation stores and the API
 * shows is a short decimal (`71.286`, not the `71.28600000000002` of the floating point product).
 *
 * @example
 * // A 60 units per minute rig, docks at level 3 (1.09 ^ 2), at a metal-rich fragment (1.15):
 * miningRateUnitsPerMin({ rigSpeedUnitsPerMin: 60, docksRateMultiplier: 1.1881, yieldMultiplier: 1.15 })
 * // 81.9789
 *
 * @param factors Rig speed, docks multiplier and yield multiplier.
 * @returns The rate in units per minute, greater than zero when every factor is and their product
 *   is at least half a millionth.
 */
export function miningRateUnitsPerMin(factors: MiningRateFactors): number {
  const exact =
    factors.rigSpeedUnitsPerMin * factors.docksRateMultiplier * (factors.yieldMultiplier ?? 1)
  return Math.round(exact * MILLIONTHS) / MILLIONTHS
}
