import { STATION_TERMS } from '../station/station-terms.js'
import type { StationTerm } from '../station/term.js'

/**
 * `STATION_TERMS` without any fast path (`StationTerm.skipAhead`): the simulation then stops at
 * every factory cycle end. Tests compare it with `simulateStation` to show that the fast path gives
 * the result of the cycle-by-cycle replay.
 */
export const REPLAY_TERMS: readonly StationTerm[] = STATION_TERMS.map((term) => {
  const replay: StationTerm = { ...term }
  delete replay.skipAhead
  return replay
})
