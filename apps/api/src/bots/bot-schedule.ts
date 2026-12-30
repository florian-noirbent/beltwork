import { isRestDay, type Random01 } from '@beltwork/bots'
import type { BotProfileConfig } from '@beltwork/game-config'
import { drawInt } from './random.js'

const MINUTE_MS = 60 * 1000
const HOUR_MS = 60 * MINUTE_MS
const DAY_MS = 24 * HOUR_MS

type NextSessionInput = {
  readonly playerId: string
  readonly profile: Pick<
    BotProfileConfig,
    'sessions_per_day' | 'session_minutes' | 'active_hours_utc' | 'rest_days_per_week'
  >
  /** The end of the previous session, or the present. */
  readonly after: Date
  /** Sessions started on the UTC day of `after`. */
  readonly playedToday: number
  /** The least time between `after` and the start. */
  readonly minBreakMs: number
  readonly random: Random01
}

type PlannedSession = { readonly startsAt: Date; readonly minutes: number }

/**
 * Plans the next session of a bot, day by day from the day of `after`. For that day the number of
 * sessions is drawn among the values that agree with what the bot has played already, so planning
 * one session at a time gives the same distribution as drawing the whole day at once.
 */
export function planNextSession(input: NextSessionInput): PlannedSession {
  const { profile, random } = input
  const today = Math.floor(input.after.getTime() / DAY_MS) * DAY_MS
  const earliest = input.after.getTime() + input.minBreakMs

  // A week always has a day to play (`rest_days_per_week` is at most 6), and a day in the future has room,
  // unless its only hours are the last before a rest day.
  for (let day = 0; ; day += 1) {
    if (isRestDay(input.playerId, today + day * DAY_MS, profile.rest_days_per_week)) {
      continue
    }
    const played = day === 0 ? input.playedToday : 0
    const { min, max } = profile.sessions_per_day
    const planned = drawInt({ min: Math.max(min, played), max: Math.max(max, played) }, random)
    const dayStart = today + day * DAY_MS
    const dayEnd = dayStart + DAY_MS
    // The day before a rest day ends its last session before midnight.
    const latest = isRestDay(input.playerId, dayEnd, profile.rest_days_per_week)
      ? dayEnd - (profile.session_minutes.max + 1) * MINUTE_MS
      : dayEnd
    const startsAt = firstStart(
      activeWindows(profile.active_hours_utc, dayStart, earliest, latest),
      planned - played,
      random,
    )
    if (startsAt !== null) {
      return { startsAt: new Date(startsAt), minutes: drawInt(profile.session_minutes, random) }
    }
  }
}

/** Between two instants, in order. */
function activeWindows(
  hours: readonly number[],
  dayStart: number,
  earliest: number,
  latest: number,
): { from: number; to: number }[] {
  return [...new Set(hours)]
    .sort((a, b) => a - b)
    .map((hour) => {
      const from = dayStart + hour * HOUR_MS
      return { from: Math.max(from, earliest), to: Math.min(from + HOUR_MS, latest) }
    })
    .filter((window) => window.from < window.to)
}

/** `null` when there is no window. */
function firstStart(
  windows: readonly { from: number; to: number }[],
  count: number,
  random: Random01,
): number | null {
  const total = windows.reduce((sum, window) => sum + window.to - window.from, 0)
  if (count <= 0 || total === 0) {
    return null
  }
  let offset = Math.floor(Math.min(...Array.from({ length: count }, () => random())) * total)
  for (const window of windows) {
    const length = window.to - window.from
    if (offset < length) {
      return window.from + offset
    }
    offset -= length
  }
  return null
}
