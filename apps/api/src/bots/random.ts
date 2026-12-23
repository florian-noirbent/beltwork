import type { Random01 } from '@beltwork/bots'
import { randomBytes } from 'node:crypto'

/**
 * Random numbers in [0, 1) from the system's cryptographic source. The generators of names and
 * schedules are public code, so a bot could be told from a player if their random numbers could be
 * reproduced: these cannot.
 */
export const secureRandom01: Random01 = () => randomBytes(6).readUIntBE(0, 6) / 2 ** 48

/**
 * Draws a whole number of an inclusive range, each with the same chance.
 *
 * @param range The range.
 * @param random Random source.
 * @returns The number.
 */
export function drawInt(
  range: { readonly min: number; readonly max: number },
  random: Random01,
): number {
  return range.min + Math.floor(random() * (range.max - range.min + 1))
}

/**
 * Draws one item of a list, each with the same chance.
 *
 * @param items A list that is not empty.
 * @param random Random source.
 * @returns The item.
 */
export function drawItem<T>(items: readonly T[], random: Random01): T {
  return items[Math.floor(random() * items.length)]
}

/**
 * Draws one item of a list, each with a chance in proportion to its weight.
 *
 * @param items A list that is not empty, with weights above zero.
 * @param random Random source.
 * @returns The item.
 */
export function drawWeighted<T extends { readonly weight: number }>(
  items: readonly T[],
  random: Random01,
): T {
  let left = random() * items.reduce((sum, item) => sum + item.weight, 0)
  for (const item of items) {
    left -= item.weight
    if (left < 0) {
      return item
    }
  }
  return items[items.length - 1]
}

/**
 * Draws different items of a list, each with the same chance.
 *
 * @param items The list, which is not changed.
 * @param count How many to draw. A longer count than the list gives the whole list.
 * @param random Random source.
 * @returns The items drawn.
 */
export function drawSample<T>(items: readonly T[], count: number, random: Random01): T[] {
  const left = [...items]
  const drawn: T[] = []
  while (drawn.length < count && left.length > 0) {
    drawn.push(...left.splice(Math.floor(random() * left.length), 1))
  }
  return drawn
}
