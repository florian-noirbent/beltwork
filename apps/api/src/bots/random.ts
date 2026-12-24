import type { Random01 } from '@beltwork/bots'
import { randomBytes } from 'node:crypto'

/**
 * The generators of names and schedules are public code, so a reproducible source could tell a bot
 * from a player.
 */
export const secureRandom01: Random01 = () => randomBytes(6).readUIntBE(0, 6) / 2 ** 48

/** Inclusive. */
export function drawInt(
  range: { readonly min: number; readonly max: number },
  random: Random01,
): number {
  return range.min + Math.floor(random() * (range.max - range.min + 1))
}

export function drawItem<T>(items: readonly T[], random: Random01): T {
  return items[Math.floor(random() * items.length)]
}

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

export function drawSample<T>(items: readonly T[], count: number, random: Random01): T[] {
  const left = [...items]
  const drawn: T[] = []
  while (drawn.length < count && left.length > 0) {
    drawn.push(...left.splice(Math.floor(random() * left.length), 1))
  }
  return drawn
}
