import { earliestChangeAt } from './next-change.js'
import type { StationRules } from './rules.js'
import { simulateStationWithTerms } from './simulate.js'
import type { StationState } from './state.js'
import { STATION_TERMS } from './station-terms.js'
import type { StationTerm } from './term.js'

/**
 * The wake look-ahead ends with the window after the current one. A station whose only changes are
 * quiet is then woken about every two windows, not once per cycle.
 */
export const STATION_WAKE_WINDOW_MS = 6 * 3_600_000

/** The same for every `at` of one window, so reads that change nothing do not move the wake row. */
export function wakeWindowEnd(at: number): number {
  return (Math.floor(at / STATION_WAKE_WINDOW_MS) + 2) * STATION_WAKE_WINDOW_MS
}

export function nextWakeAtWithTerms(
  terms: readonly StationTerm[],
  state: StationState,
  rules: StationRules,
): number | null {
  const next = earliestChangeAt(terms, state, rules)
  if (next === null || next <= state.lastSimulatedAt) {
    return next
  }
  const loud = earliestChangeAt(
    terms.filter((term) => term.quiet !== true),
    state,
    rules,
  )
  const windowEnd = wakeWindowEnd(state.lastSimulatedAt)
  const lookAheadEnd = loud === null ? windowEnd : Math.min(loud, windowEnd)
  const ahead = simulateStationWithTerms(
    terms,
    state,
    state.lastSimulatedAt,
    lookAheadEnd - 1,
    rules,
  )
  if (ahead.journal.length > 0) {
    return Math.min(...ahead.journal.map((entry) => entry.occurredAt))
  }
  return earliestChangeAt(terms, ahead.state, rules)
}

/**
 * The instant of the station's one wake event (ADR-0003, section 3): the first change that someone
 * outside the station may see, which is a change of a term that is not quiet, or one that writes a
 * journal entry. Every read settles first, so skipped changes are still on time.
 *
 * It simulates ahead at most to the end of the wake window (`wakeWindowEnd`). Without such a change
 * before it, the wake is due at the first change at or after it.
 */
export function nextWakeAt(state: StationState, rules: StationRules): number | null {
  return nextWakeAtWithTerms(STATION_TERMS, state, rules)
}
