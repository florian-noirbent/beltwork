import type { StationRules } from './rules.js'
import type { StationState } from './state.js'
import { STATION_TERMS } from './station-terms.js'
import type { StationTerm } from './term.js'

/**
 * The earliest instant that any of the given terms reports, or `null` when none reports one.
 *
 * @param terms Terms of the simulation.
 * @param state The station.
 * @param rules The station rules.
 * @returns An instant in whole milliseconds since the epoch, or `null`.
 */
export function earliestChangeAt(
  terms: readonly StationTerm[],
  state: StationState,
  rules: StationRules,
): number | null {
  let earliest: number | null = null
  for (const term of terms) {
    const at = term.nextChangeAt(state, rules)
    if (at !== null && (earliest === null || at < earliest)) {
      earliest = at
    }
  }
  return earliest
}

/**
 * The earliest instant at which a station changes by itself, without a command: the minimum over
 * every term of `STATION_TERMS` (the finish of a running upgrade, the end of a running factory
 * cycle, the arrival or the return of a trade trip, the instant a burned resource runs dry, the
 * instant burning brings an over-capacity station to capacity, and the end of the hold of a
 * cleared condition record, roadmap item `P4-07`). `simulateStation` stops at it,
 * and the station snapshot of the API sends it as `next_change_at`: the instant at which what a
 * client shows goes stale, so the web client refreshes then.
 *
 * Every cycle end counts. The station's wake event is a second instant, `nextWakeAt` (`wake.ts`,
 * roadmap item `P3-08`): it is never earlier than this one, and may be later when the changes
 * before it are seen by no one outside the station (ADR-0003, section 3), so a running factory
 * does not wake its station at each cycle end.
 *
 * For a state that `simulateStation` returned, the instant is later than its `lastSimulatedAt`.
 * Simulating the station to any earlier instant changes nothing but `lastSimulatedAt` and the
 * continuous burn: the amounts and remainders of the resources it consumes. A state
 * stored before the settle sequence existed can hold an overdue change, and then the instant is at
 * or before `lastSimulatedAt`: the wake event is due at once.
 *
 * @example
 * // A refinery whose upgrade finishes at 61 000, and docks with no upgrade.
 * nextChangeAt(station, stationRules) // 61_000
 *
 * @param state The station.
 * @param rules The station rules.
 * @returns An instant in whole milliseconds since the epoch, or `null` when nothing will change
 * without a command.
 */
export function nextChangeAt(state: StationState, rules: StationRules): number | null {
  return earliestChangeAt(STATION_TERMS, state, rules)
}
