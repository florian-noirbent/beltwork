import type { DeepReadonly, SteppedLevelScaling } from '@beltwork/game-config'
import { evaluateStat } from '../buildings/level-scaling.js'

/**
 * The rigs the docks can have out at once. Unlike `evaluateStat`, it accepts any level: levels
 * below 1 count as level 1, and fractional levels are rounded down.
 */
export function miningRigCapacityForLevel(
  level: number,
  rigSlotScaling: DeepReadonly<SteppedLevelScaling>,
): number {
  return evaluateStat(rigSlotScaling, Math.max(1, Math.floor(level)))
}
