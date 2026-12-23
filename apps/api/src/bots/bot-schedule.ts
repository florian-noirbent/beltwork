import type { Random01 } from '@beltwork/bots'
import type { BotProfileConfig } from '@beltwork/game-config'
import { drawInt } from './random.js'

const HOUR_MS = 60 * 60 * 1000
const DAY_MS = 24 * HOUR_MS

/** A profile that skips every day would never play: after this many days in a row it does. */
const MAX_DAYS_AHEAD = 30

/** What the plan of a bot's next session depends on. */
export type NextSessionInput = {
  readonly profile: Pick<
    BotProfileConfig,
    'sessions_per_day' | 'session_minutes' | 'active_hours_utc' | 'skip_day_permille'
  >
  /** The session starts after this instant: the end of the one before, or the present. */
  readonly after: Date
  /** Sessions the bot has started on the UTC day of `after`. */
  readonly playedToday: number
  /** The least time between `after` and the start (`min_minutes_between_sessions`). */
  readonly minBreakMs: number
  readonly random: Random01
}

/** When a session starts, and how long it lasts. */
export type PlannedSession = { readonly startsAt: Date; readonly minutes: number }

/**
 * Plans the next session of a bot, day by day from the day of `after`:
 *
 * - A later day is skipped with the chance `skip_day_permille`.
 * - The number of sessions of the day is drawn from `sessions_per_day`. For the day of `after` the
 *   draw is limited to the values that agree with what the bot has played already, so planning one
 *   session at a time gives the same distribution as drawing the whole day at once.
 * - The sessions still to play are spread evenly at random over what is left of the day's
 *   `active_hours_utc`, to the millisecond, and the first of them is the plan. A day with none left
 *   passes to the next.
 *
 * @param input The profile, the last session and the random source.
 * @returns The start and the length of the next session.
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

/** The parts of a day's active hours that lie after an instant, in order. */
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

/** The earliest of `count` instants drawn over the windows, or `null` when there is none. */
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
