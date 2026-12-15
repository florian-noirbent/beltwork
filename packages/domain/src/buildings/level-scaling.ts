import type { DeepReadonly, LevelScaling } from '@beltwork/game-config'
import { DomainError } from '../errors.js'

/**
 * Value of a building stat at a level, from one `level_scaling` entry of `buildings.json`. Level 1
 * has the `base` value, and each form grows from there:
 *
 * - `per_level_multiplier`: `base * per_level_multiplier ^ (level - 1)`.
 * - `per_level_add`: `base + per_level_add * (level - 1)`.
 * - `per_level_add_every_n_levels` with `add_value`:
 *   `base + add_value * floor((level - 1) / per_level_add_every_n_levels)`.
 *
 * The value is not rounded. A stepped stat counts whole things and its config values are whole
 * numbers, so its value is whole too.
 *
 * @param scaling One `level_scaling` entry.
 * @param level Building level, a whole number of at least 1.
 * @returns The stat value at that level.
 * @throws DomainError `invalid_level` when `level` is not a whole number of at least 1.
 */
export function evaluateStat(scaling: DeepReadonly<LevelScaling>, level: number): number {
  if (!Number.isInteger(level) || level < 1) {
    throw new DomainError(
      'invalid_level',
      `level must be a whole number of at least 1, got ${String(level)}`,
    )
  }

  const levelsAboveFirst = level - 1
  if ('per_level_multiplier' in scaling) {
    return scaling.base * scaling.per_level_multiplier ** levelsAboveFirst
  }
  if ('per_level_add' in scaling) {
    return scaling.base + scaling.per_level_add * levelsAboveFirst
  }
  return (
    scaling.base +
    scaling.add_value * Math.floor(levelsAboveFirst / scaling.per_level_add_every_n_levels)
  )
}

/**
 * Finds a building's `level_scaling` entry for a stat.
 *
 * @param levelScaling The building's `level_scaling` list.
 * @param stat Stat name, such as `max_active_rigs`.
 * @returns The entry, or `undefined` when the building does not scale that stat.
 */
export function findLevelScaling<Scaling extends DeepReadonly<LevelScaling>>(
  levelScaling: readonly Scaling[],
  stat: string,
): Scaling | undefined {
  return levelScaling.find((scaling) => scaling.stat === stat)
}
