import type { DailyGiftConfig, DeepReadonly } from '@beltwork/game-config'
import { randomIntInRange, type Random01 } from '../map/placement.js'

const HOUR_MS = 3_600_000
const DAY_MS = 24 * HOUR_MS

export type DailyGiftRules = DeepReadonly<Omit<DailyGiftConfig, 'unlock_objective_id'>>

export type DailyGift =
  | { readonly kind: 'credits'; readonly amount: number }
  | { readonly kind: 'resource'; readonly resourceId: string; readonly amount: number }

/** The last reset at or before `at` and the next one, the same instants for every player. */
export function dailyGiftPeriod(
  at: number,
  resetHourUtc: number,
): { readonly startsAt: number; readonly endsAt: number } {
  const offset = resetHourUtc * HOUR_MS
  const startsAt = Math.floor((at - offset) / DAY_MS) * DAY_MS + offset
  return { startsAt, endsAt: startsAt + DAY_MS }
}

/**
 * Every whole amount worth `min_value_credits` to `max_value_credits` is equally likely.
 *
 * @throws Error when a resource has no value in `baseValues`.
 */
export function drawDailyGift(
  rules: DailyGiftRules,
  baseValues: ReadonlyMap<string, number>,
  random01: Random01,
): DailyGift {
  const { min_value_credits: min, max_value_credits: max, resource_keys: resources } = rules
  if (random01() * 1000 < rules.credits_chance_permille) {
    return { kind: 'credits', amount: randomIntInRange(min, max, random01) }
  }
  const resourceId = resources[randomIntInRange(0, resources.length - 1, random01)]
  const value = resourceId === undefined ? undefined : baseValues.get(resourceId)
  if (resourceId === undefined || value === undefined) {
    throw new Error(`the daily gift has no value for the resource ${String(resourceId)}`)
  }
  const amount = randomIntInRange(Math.ceil(min / value), Math.floor(max / value), random01)
  return { kind: 'resource', resourceId, amount }
}
