import { earliestChangeAt } from './next-change.js'
import type { StationRules } from './rules.js'
import { simulateStationWithTerms } from './simulate.js'
import type { StationState } from './state.js'
import { STATION_TERMS } from './station-terms.js'
import type { StationTerm } from './term.js'

/**
 * Length of one wake window: the wake of a station looks ahead to the end of the window after the
 * one that holds the station's `lastSimulatedAt`, so more than one window and at most two
 * (`wakeWindowEnd`). A station whose only changes are quiet, such as a continuous factory job
 * with enough inputs, then has a wake about every two windows instead of one per cycle: the wake
 * falls at the start of a window, and the look-ahead from there ends two windows later.
 */
export const STATION_WAKE_WINDOW_MS = 6 * 3_600_000

/**
 * The end of the wake look-ahead for a station simulated up to `at`: the end of the window of
 * {@link STATION_WAKE_WINDOW_MS} after the one that holds `at`, the windows counted from the epoch.
 * It is more than one window after `at`, and the same for every `at` of one window, so the reads
 * of one window that change nothing find the same wake instant and do not move the wake row.
 *
 * @param at An instant in whole milliseconds since the epoch.
 * @returns The end of the look-ahead, later than `at + STATION_WAKE_WINDOW_MS`.
 */
export function wakeWindowEnd(at: number): number {
  return (Math.floor(at / STATION_WAKE_WINDOW_MS) + 2) * STATION_WAKE_WINDOW_MS
}

/**
 * {@link nextWakeAt} with a given list of terms. Tests use it to run the rule with terms of their
 * own, such as the terms without a fast path; the game uses `STATION_TERMS` through `nextWakeAt`.
 *
 * @param terms Terms of the simulation.
 * @param state The station.
 * @param rules The station rules.
 * @returns An instant in whole milliseconds since the epoch, or `null`.
 */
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
 * The instant at which the station's one wake event is due (ADR-0003, section 3), or `null` when
 * the station has no next change. The settle sequence keeps the wake row at this instant, and
 * deletes it when there is none.
 *
 * The wake is due at the first change that someone outside the station may see before the station
 * is settled again: a change of a term that is not quiet (`StationTerm.quiet`: an upgrade or a
 * construction that completes, a mining phase that ends, a trade trip that arrives or returns), or
 * a change that writes a journal entry (a batch that finishes, or a watched condition that begins
 * or whose record closes with an entry, roadmap item `P4-07`: a job that becomes blocked, a
 * throttle, storage over capacity, a burned resource that runs dry). The changes of the quiet terms
 * before it that write no entry are skipped: the cycle ends of a factory job that goes on, the
 * start of a job that unblocks, a condition that comes back within its hold, the fits instant of
 * the burn, and the close of a record that writes no entry. A continuous job with enough inputs
 * thus causes no wake per cycle (ADR-0006, Consequences). Every read settles
 * first, so a skipped change is applied on time for anyone who asks the server.
 *
 * The rule looks ahead up to the end of the wake window (`wakeWindowEnd`): when nothing of the
 * kinds above happens before it, the wake is due at the first change at or after it, so a station
 * that changes quietly for days, and that nothing else settles, is woken about every two windows. A change that is overdue (at or
 * before `lastSimulatedAt`, possible only in a state stored before the settle sequence) is the
 * wake at once, as in `nextChangeAt`.
 *
 * The wake is never before `nextChangeAt(state, rules)`, the instant at which the state changes
 * next and at which a client that holds a snapshot refreshes it. It is that instant whenever the
 * next change is a wake change.
 *
 * It simulates the station ahead to the first change of a term that is not quiet or to the end of
 * the window, with the fast path of the cycle ends, so its cost is that of a settle of at most two
 * windows. It reads the instants of the terms that are not quiet on `state`, so the changes of the
 * quiet terms must not move them (`StationTerm.quiet`).
 *
 * @example
 * // A refinery runs a continuous job of 60-second cycles from 0, with inputs for 90 cycles.
 * nextChangeAt(station, stationRules) // 60_000, the end of the first cycle
 * nextWakeAt(station, stationRules) // 5_400_000: the start pass after the 90th cycle blocks it
 *
 * @param state The station.
 * @param rules The station rules.
 * @returns An instant in whole milliseconds since the epoch, or `null` when nothing will change
 * without a command.
 */
export function nextWakeAt(state: StationState, rules: StationRules): number | null {
  return nextWakeAtWithTerms(STATION_TERMS, state, rules)
}
