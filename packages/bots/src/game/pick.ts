import type { Random01 } from '@beltwork/domain'
import { permille } from './units.js'

/**
 * Picks at random among the options close to the best, so that two bots do not always choose alike.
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

export function drawInteger(
  range: { readonly min: number; readonly max: number },
  random: Random01,
): number {
  return range.min + Math.floor(random() * (range.max - range.min + 1))
}
