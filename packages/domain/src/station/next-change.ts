import type { StationState } from './state.js'
import { STATION_TERMS } from './station-terms.js'
import type { StationTerm } from './term.js'

/**
 * The earliest instant that any of the given terms reports, or `null` when none reports one.
 *
 * @param terms Terms of the simulation.
 * @param state The station.
 * @returns An instant in whole milliseconds since the epoch, or `null`.
 */
export function earliestChangeAt(
  terms: readonly StationTerm[],
  state: StationState,
): number | null {
  let earliest: number | null = null
  for (const term of terms) {
    const at = term.nextChangeAt(state)
    if (at !== null && (earliest === null || at < earliest)) {
      earliest = at
    }
  }
  return earliest
}

/**
 * The earliest instant at which a station changes by itself, without a command: the minimum over
 * every term of `STATION_TERMS` (today the finish of a running upgrade). The settle sequence keeps
 * the station's one wake event due at this instant, and deletes it when there is none (ADR-0003,
 * section 3).
 *
 * For a state that `simulateStation` returned, the instant is later than its `lastSimulatedAt`.
 * Simulating the station to any earlier instant changes nothing but `lastSimulatedAt`. A state
 * stored before the settle sequence existed can hold an overdue change, and then the instant is at
 * or before `lastSimulatedAt`: the wake event is due at once.
 *
 * @example
 * // A refinery whose upgrade finishes at 61 000, and docks with no upgrade.
 * nextChangeAt(station) // 61_000
 *
 * @param state The station.
 * @returns An instant in whole milliseconds since the epoch, or `null` when nothing will change
 * without a command.
 */
export function nextChangeAt(state: StationState): number | null {
  return earliestChangeAt(STATION_TERMS, state)
}
