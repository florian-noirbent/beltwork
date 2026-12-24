import type { Random01 } from '@beltwork/bots'
import type { BotProfileConfig } from '@beltwork/game-config'
import { drawInt } from './random.js'

const HOUR_MS = 60 * 60 * 1000
const DAY_MS = 24 * HOUR_MS

/** After this many days a bot plays, even when its profile skips every day. */
const MAX_DAYS_AHEAD = 30

type NextSessionInput = {
  readonly profile: Pick<
    BotProfileConfig,
    'sessions_per_day' | 'session_minutes' | 'active_hours_utc' | 'skip_day_permille'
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

  // The last day of the loop is never skipped, and a day in the future always has room.
  for (let day = 0; ; day += 1) {
    if (day > 0 && day < MAX_DAYS_AHEAD && random() * 1000 < profile.skip_day_permille) {
      continue
    }
    const played = day === 0 ? input.playedToday : 0
    const { min, max } = profile.sessions_per_day
    const planned = drawInt({ min: Math.max(min, played), max: Math.max(max, played) }, random)
    const startsAt = firstStart(
      activeWindows(profile.active_hours_utc, today + day * DAY_MS, earliest),
      planned - played,
      random,
    )
    if (startsAt !== null) {
      return { startsAt: new Date(startsAt), minutes: drawInt(profile.session_minutes, random) }
    }
  }
}

/** After an instant, in order. */
function activeWindows(
  hours: readonly number[],
  dayStart: number,
  earliest: number,
): { from: number; to: number }[] {
  return [...new Set(hours)]
    .sort((a, b) => a - b)
    .map((hour) => {
      const from = dayStart + hour * HOUR_MS
      return { from: Math.max(from, earliest), to: from + HOUR_MS }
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
