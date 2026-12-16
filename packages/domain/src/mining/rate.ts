import type { DeepReadonly, LevelScaling } from '@beltwork/game-config'
import { evaluateStat } from '../buildings/level-scaling.js'

/**
 * The mining rate (roadmap item `P5-02`): how many units a rig mines in one minute at an asteroid.
 * It is the product of three config values (the docks' rate, the first two, is rounded to the
 * millionth before the third multiplies it, `miningRateUnitsPerMin`):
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

/** Rounds a rate to the nearest millionth of a unit. */
function toMillionths(rate: number): number {
  return Math.round(rate * MILLIONTHS) / MILLIONTHS
}

/**
 * Units a rig launched from docks mines in one minute at an asteroid: the docks' rate times the
 * asteroid's yield multiplier, rounded to the nearest millionth of a unit.
 *
 * The docks' rate is the one the station snapshot shows (`docks_mining_rate_units_per_min`),
 * itself rounded to the millionth. The launch and a client that previews it both multiply that
 * rounded rate here, so they get the same rate to the last digit: the product of the three exact
 * factors can round to another millionth (docks at level 5 and a yield of 1.15 give 97.399131
 * that way, and 97.399132 from the docks' rate 84.694897).
 *
 * @param docksRateUnitsPerMin The docks' rate: `miningRateUnitsPerMin` with a yield multiplier
 *   of 1.
 * @param yieldMultiplier The `yield_multiplier` of the asteroid's template, or `null` when the
 *   config no longer has the template, which counts as 1.
 * @returns The rate in units per minute.
 */
export function miningRateAtAsteroid(
  docksRateUnitsPerMin: number,
  yieldMultiplier: number | null,
): number {
  return toMillionths(docksRateUnitsPerMin * (yieldMultiplier ?? 1))
}

/**
 * Units a rig mines in one minute: the docks' rate (rig speed times docks multiplier, rounded to
 * the nearest millionth of a unit) times the yield multiplier, rounded to the millionth again
 * (`miningRateAtAsteroid`). The rate an operation stores and the API shows is therefore a short
 * decimal (`71.286`, not the `71.28600000000002` of the floating point product), and it is the
 * rate a client computes from the docks' rate the station snapshot shows.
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
  return miningRateAtAsteroid(
    toMillionths(factors.rigSpeedUnitsPerMin * factors.docksRateMultiplier),
    factors.yieldMultiplier,
  )
}
