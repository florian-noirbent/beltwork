import type { DeepReadonly, LevelScaling } from '@beltwork/game-config'
import { evaluateStat } from '../buildings/level-scaling.js'

/** Rounded down to a whole unit. It accepts any level, like `miningRigCapacityForLevel`. */
export function miningRigCargoForLevel(
  level: number,
  rigCargoScaling: DeepReadonly<LevelScaling>,
): number {
  return Math.floor(evaluateStat(rigCargoScaling, Math.max(1, Math.floor(level))))
}
