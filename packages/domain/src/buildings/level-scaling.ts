import type { DeepReadonly, LevelScaling } from '@beltwork/game-config'
import { assertBuildingLevel } from './level.js'

/**
 * Value of a building stat at a level, from one `level_scaling` entry of `buildings.json`.
 *
 * - `per_level_multiplier`: `base * per_level_multiplier ^ (level - 1)`.
 * - `per_level_add`: `base + per_level_add * (level - 1)`.
 *   With `per_level_add_growth`, each level adds that much more than the level below it added.
 * - `per_level_add_every_n_levels` with `add_value`: `base + add_value * floor((level - 1) /
 *   per_level_add_every_n_levels)`.
 */
export function evaluateStat(scaling: DeepReadonly<LevelScaling>, level: number): number {
  assertBuildingLevel(level)

  const levelsAboveFirst = level - 1
  if ('per_level_multiplier' in scaling) {
    return scaling.base * scaling.per_level_multiplier ** levelsAboveFirst
  }
  if ('per_level_add' in scaling) {
    const growths = (levelsAboveFirst * (levelsAboveFirst - 1)) / 2
    return (
      scaling.base +
      scaling.per_level_add * levelsAboveFirst +
      (scaling.per_level_add_growth ?? 0) * growths
    )
  }
  return (
    scaling.base +
    scaling.add_value * Math.floor(levelsAboveFirst / scaling.per_level_add_every_n_levels)
  )
}

export function findLevelScaling<Scaling extends DeepReadonly<LevelScaling>>(
  levelScaling: readonly Scaling[],
  stat: string,
): Scaling | undefined {
  return levelScaling.find((scaling) => scaling.stat === stat)
}
