import { describe, expect, it } from 'vitest'
import { isRestDay } from './restDays.js'

const DAY_MS = 24 * 60 * 60 * 1000
const MONDAY = Date.parse('2026-12-14T00:00:00.000Z')

function restDaysOfWeek(botId: string, week: number): number[] {
  return Array.from({ length: 7 }, (_, weekday) => weekday).filter((weekday) =>
    isRestDay(botId, MONDAY + (7 * week + weekday) * DAY_MS, 2),
  )
}

describe('isRestDay', () => {
  it('gives every bot exactly its rest days in every week from Monday to Sunday', () => {
    for (let bot = 0; bot < 50; bot += 1) {
      for (let week = 0; week < 10; week += 1) {
        expect(restDaysOfWeek(`bot-${String(bot)}`, week)).toHaveLength(2)
      }
    }
  })

  it('spreads the rest days evenly over the week, so that about as many bots play every day', () => {
    const counts = Array.from({ length: 7 }, () => 0)
    for (let bot = 0; bot < 700; bot += 1) {
      for (const weekday of restDaysOfWeek(`bot-${String(bot)}`, 0)) {
        counts[weekday] = (counts[weekday] ?? 0) + 1
      }
    }
    for (const count of counts) {
      expect(count).toBeGreaterThan(160)
      expect(count).toBeLessThan(240)
    }
  })

  it('changes the days from week to week', () => {
    const weeks = Array.from({ length: 10 }, (_, week) => restDaysOfWeek('bot', week).join())
    expect(new Set(weeks).size).toBeGreaterThan(3)
  })

  it('is the same all day, and never with no rest days', () => {
    for (let day = 0; day < 14; day += 1) {
      const start = MONDAY + day * DAY_MS
      expect(isRestDay('bot', start + DAY_MS - 1, 2)).toBe(isRestDay('bot', start, 2))
      expect(isRestDay('bot', start, 0)).toBe(false)
    }
  })
})
