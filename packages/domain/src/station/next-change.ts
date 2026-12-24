import type { StationRules } from './rules.js'
import type { StationState } from './state.js'
import { STATION_TERMS } from './station-terms.js'
import type { StationTerm } from './term.js'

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
 * The earliest instant at which a station changes without a command. `simulateStation` stops there,
 * and the API sends it as `next_change_at` so that the web client refreshes then. The wake event
 * may be later (`nextWakeAt`). An overdue change gives an instant at or before `lastSimulatedAt`.
 */
export function nextChangeAt(state: StationState, rules: StationRules): number | null {
  return earliestChangeAt(STATION_TERMS, state, rules)
}
