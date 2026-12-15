import type { DeepReadonly, SteppedLevelScaling } from '@beltwork/game-config'
import { evaluateStat } from '../buildings/level-scaling.js'

/**
 * Number of rigs the mining docks can have out at once, at a docks level. It is the rig slot stat
 * of the docks (named by `asteroids.json` `mining_rules.rig_slot_stat`), which uses the stepped
 * form of `level_scaling`.
 *
 * Unlike `evaluateStat`, it accepts any level: levels below 1 count as level 1 and fractional
 * levels are rounded down.
 *
 * @param level Mining docks level.
 * @param rigSlotScaling The docks' `level_scaling` entry for the rig slot stat.
 * @returns Rig slots, a whole number. It never decreases when the level grows.
 */
export function miningRigCapacityForLevel(
  level: number,
  rigSlotScaling: DeepReadonly<SteppedLevelScaling>,
): number {
  return evaluateStat(rigSlotScaling, Math.max(1, Math.floor(level)))
}
