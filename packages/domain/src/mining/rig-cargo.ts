import type { DeepReadonly, LevelScaling } from '@beltwork/game-config'
import { evaluateStat } from '../buildings/level-scaling.js'

/**
 * Units a rig launched from docks at a level carries home at most. It is the rig cargo stat of the
 * docks (named by `asteroids.json` `mining_rules.rig_cargo_stat`), rounded down to a whole unit.
 * The first docks send a small rig on short trips, and every upgrade gives a larger one.
 *
 * The launch stores the cargo on the operation (`MiningOperation.cargoCapacity`), so an upgrade
 * changes the next launch and not a rig that is away. Like `miningRigCapacityForLevel`, it accepts
 * any level: levels below 1 count as level 1 and fractional levels are rounded down.
 *
 * @param level Mining docks level.
 * @param rigCargoScaling The docks' `level_scaling` entry for the rig cargo stat, in any growth
 *   form.
 * @returns Whole units.
 */
export function miningRigCargoForLevel(
  level: number,
  rigCargoScaling: DeepReadonly<LevelScaling>,
): number {
  return Math.floor(evaluateStat(rigCargoScaling, Math.max(1, Math.floor(level))))
}
