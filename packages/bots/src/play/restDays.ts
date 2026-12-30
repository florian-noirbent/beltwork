import { seededRandom01 } from '@beltwork/domain'

const DAY_MS = 24 * 60 * 60 * 1000
const DAYS_PER_WEEK = 7
/** 1970-01-01 was a Thursday. */
const DAYS_FROM_MONDAY_TO_EPOCH = 3

/**
 * Whether a bot stays away on the UTC day of `at`. The days are drawn per bot and week, Monday to
 * Sunday, from nothing but the arguments: every week has exactly `daysPerWeek` of them, they differ
 * from bot to bot, and a restart or a new plan changes none.
 */
export function isRestDay(botId: string, at: number, daysPerWeek: number): boolean {
  const day = Math.floor(at / DAY_MS) + DAYS_FROM_MONDAY_TO_EPOCH
  const week = Math.floor(day / DAYS_PER_WEEK)
  const random = seededRandom01(`bot-rest/${botId}/${String(week)}`)
  const weekdays = Array.from({ length: DAYS_PER_WEEK }, (_, weekday) => ({
    weekday,
    order: random(),
  })).sort((left, right) => left.order - right.order)
  return weekdays
    .slice(0, daysPerWeek)
    .some(({ weekday }) => weekday === day - week * DAYS_PER_WEEK)
}
