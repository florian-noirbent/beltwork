import {
  nextConditionCloseAt,
  observeStationConditions,
  StationConditionWatch,
} from '../conditions.js'
import type { StationRules } from '../rules.js'
import type { StationState } from '../state.js'
import type { StationSimulation, StationTerm } from '../term.js'

/**
 * The conditions that the journal watches, step `conditions` of an instant (roadmap item `P4-07`,
 * `conditions.ts`): at the end of every instant it closes the condition records whose hold has
 * ended, with a `station_condition_cleared` entry for each that writes one, then reads every
 * condition that holds on the state the instant leaves (`observeStationConditions`): the throttle,
 * the storage over capacity, each dry burned resource and each blocked factory job. A condition
 * that begins writes its warning, one that comes back within the hold continues its record, and
 * one that no longer holds clears.
 *
 * The conditions change only at instants that the other terms report or by a command, so reading
 * them at every instant finds every transition: the station factor changes only with a level, a
 * building's state or the supply (ADR-0007, section 9), the storage use only with an amount, and a
 * resource runs dry at the dry instant of the water term. Since `runStartPass` runs this step too,
 * a command that changes a condition writes its entry at the command's instant, such as a job that
 * the command placed without its inputs.
 *
 * Its own instants are the ends of the holds, `clearedAt + STATION_CONDITION_HOLD_MS`; they are in
 * the state, so the journal does not depend on where a settle stops. It is quiet
 * (`StationTerm.quiet`): a closing is a wake instant only when it writes an entry. The fast path of
 * the factory cycle end term observes the same conditions at every cycle end it replays
 * (`FactoryFloor.observeConditions`) and stops before the end of a hold.
 */
export const stationConditionsTerm: StationTerm = {
  name: 'station_conditions',
  step: 'conditions',
  quiet: true,

  nextChangeAt(state: StationState): number | null {
    return nextConditionCloseAt(state.conditions)
  },

  applyAt(state: StationState, at: number, rules: StationRules): StationSimulation {
    const watch = StationConditionWatch.open(state.conditions)
    const journal = watch.observeAt(at, observeStationConditions(state, rules))
    if (!watch.hasChanged()) {
      return { state, journal: [] }
    }
    return { state: { ...state, conditions: watch.toRecords() }, journal }
  },
}
