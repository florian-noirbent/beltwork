import { isRestDay } from '@beltwork/bots'
import { describe, expect, it } from 'vitest'
import { seededRandom, testBotProfile } from '../test/botFixtures.js'
import { planNextSession } from './bot-schedule.js'

const HOUR_MS = 3_600_000
const DAY_MS = 24 * HOUR_MS
const MORNING = new Date('2026-12-14T00:30:00.000Z')

const PLAYER_ID = '00000000-0000-4000-8000-000000000001'

const profile = testBotProfile({
  sessions_per_day: { min: 1, max: 3 },
  session_minutes: { min: 20, max: 35 },
  active_hours_utc: [7, 12, 19, 20],
  rest_days_per_week: 0,
})

/** Returns the starts. */
function playDays(days: number, change: Partial<typeof profile> = {}, minBreakMs = HOUR_MS) {
  const random = seededRandom(3)
  const starts: Date[] = []
  let after = MORNING
  for (;;) {
    const day = after.toISOString().slice(0, 10)
    const playedToday = starts.filter((start) => start.toISOString().startsWith(day)).length
    const next = planNextSession({
      playerId: PLAYER_ID,
      profile: { ...profile, ...change },
      after,
      playedToday,
      minBreakMs,
      random,
    })
    if (next.startsAt.getTime() >= MORNING.getTime() + days * DAY_MS) {
      return starts
    }
    starts.push(next.startsAt)
    after = new Date(next.startsAt.getTime() + next.minutes * 60_000)
  }
}

function sessionsPerDay(starts: readonly Date[]): number[] {
  const counts = new Map<string, number>()
  for (const start of starts) {
    const day = start.toISOString().slice(0, 10)
    counts.set(day, (counts.get(day) ?? 0) + 1)
  }
  return [...counts.values()]
}

describe('planNextSession', () => {
  it('starts in the active hours, at irregular moments, for a length of the profile', () => {
    const random = seededRandom(1)
    const plans = Array.from({ length: 300 }, () =>
      planNextSession({
        playerId: PLAYER_ID,
        profile,
        after: MORNING,
        playedToday: 0,
        minBreakMs: 0,
        random,
      }),
    )
    for (const { startsAt, minutes } of plans) {
      expect(profile.active_hours_utc).toContain(startsAt.getUTCHours())
      expect(minutes).toBeGreaterThanOrEqual(20)
      expect(minutes).toBeLessThanOrEqual(35)
    }
    expect(new Set(plans.map(({ startsAt }) => startsAt.getUTCMinutes())).size).toBeGreaterThan(40)
    expect(new Set(plans.map(({ startsAt }) => startsAt.getUTCSeconds())).size).toBeGreaterThan(40)
  })

  it('plays between the least and the most sessions of a day, each number about as often', () => {
    const counts = sessionsPerDay(playDays(600, {}, 0))

    expect(counts).toHaveLength(600)
    for (const sessions of [1, 2, 3]) {
      const share = counts.filter((count) => count === sessions).length / counts.length
      expect(share).toBeGreaterThan(0.2)
      expect(share).toBeLessThan(0.47)
    }
  })

  it('stays away for the least break, also over midnight', () => {
    const starts = playDays(200, { active_hours_utc: [22, 23, 0, 1] }, 2 * HOUR_MS)

    for (let index = 1; index < starts.length; index += 1) {
      const gap = starts[index].getTime() - starts[index - 1].getTime()
      expect(gap).toBeGreaterThanOrEqual(2 * HOUR_MS)
    }
  })

  it('plays on every day of a week but the rest days', () => {
    const played = sessionsPerDay(playDays(70, { rest_days_per_week: 2 }))

    expect(played).toHaveLength(50)
  })

  it('ends the last session before a rest day by midnight', () => {
    const late = { active_hours_utc: [22, 23], rest_days_per_week: 2 }
    const starts = playDays(700, late)
    expect(starts.some((start) => start.getUTCHours() === 23)).toBe(true)
    for (const start of starts) {
      const latestEnd = start.getTime() + (profile.session_minutes.max + 1) * 60_000
      expect(isRestDay(PLAYER_ID, latestEnd - 1, 2)).toBe(false)
    }
  })

  it('starts no session on a rest day, also when it plans again on that day', () => {
    for (let day = 0; day < 14; day += 1) {
      const { startsAt } = planNextSession({
        playerId: PLAYER_ID,
        profile: { ...profile, rest_days_per_week: 2 },
        after: new Date(MORNING.getTime() + day * DAY_MS),
        playedToday: 0,
        minBreakMs: 0,
        random: seededRandom(day),
      })
      expect(isRestDay(PLAYER_ID, startsAt.getTime(), 2)).toBe(false)
    }
  })

  it('goes to the next day when the day is over or its sessions are played', () => {
    const plan = (after: string, playedToday: number) =>
      planNextSession({
        playerId: PLAYER_ID,
        profile,
        after: new Date(after),
        playedToday,
        minBreakMs: 0,
        random: seededRandom(5),
      }).startsAt.toISOString()

    expect(plan('2026-12-14T21:00:00.000Z', 0)).toMatch(/^2026-12-15/)
    expect(plan('2026-12-14T08:00:00.000Z', 3)).toMatch(/^2026-12-15/)
    expect(plan('2026-12-14T08:00:00.000Z', 9)).toMatch(/^2026-12-15/)
  })
})
