import type { Random01 } from '@beltwork/domain'
import { permille } from './units.js'

/**
 * Picks at random among the options that score close to the best, so that two bots with the same
 * choice do not always make it alike.
 *
 * @param scoreOf The score of an option. Only options above zero are picked.
 * @param slackPermille How far below the best a score may lie, in thousandths of it.
 * @returns The option, or `null` when none scores above zero.
 */
export function pickNearBest<Option>(
  options: readonly Option[],
  scoreOf: (option: Option) => number,
  slackPermille: number,
  random: Random01,
): Option | null {
  const scored = options.map((option) => ({ option, score: scoreOf(option) }))
  const best = Math.max(0, ...scored.map(({ score }) => score))
  const close = scored.filter(
    ({ score }) => score > 0 && score >= best * (1 - permille(slackPermille)),
  )
  return close[Math.floor(random() * close.length)]?.option ?? null
}

/** A whole number of a range, both ends included. */
export function drawInteger(
  range: { readonly min: number; readonly max: number },
  random: Random01,
): number {
  return range.min + Math.floor(random() * (range.max - range.min + 1))
}
