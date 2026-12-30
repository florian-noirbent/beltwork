import type { StationJournalEntry } from './journal.js'
import type { StationRules } from './rules.js'
import type { StationState } from './state.js'

/**
 * The steps of one instant, in this order (ADR-0006, section 6):
 *
 * 1. `level_changes`: due constructions and upgrades complete.
 * 2. `arrivals`: everything that adds to the inventory is added.
 * 3. `launches`: waiting mining trips take the rigs that are free.
 * 4. `start_pass`: jobs that can start a cycle start it, in ascending slot order.
 * 5. `drift`: the station parks, stops without supplies or moves on, which changes its heat.
 * 6. `station_factor`: the factor fixes the duration of the cycles that started.
 * 7. `conditions`: the conditions that the journal watches are read.
 */
export const STATION_INSTANT_STEPS = [
  'level_changes',
  'arrivals',
  'launches',
  'start_pass',
  'drift',
  'station_factor',
  'conditions',
] as const

export type StationInstantStep = (typeof STATION_INSTANT_STEPS)[number]

export interface StationSimulation {
  readonly state: StationState
  /** In the order in which it was applied. */
  readonly journal: readonly StationJournalEntry[]
}

/**
 * One rule by which a station changes without a command (ADR-0003, section 3). A term never changes
 * a state in place and never moves `lastSimulatedAt`.
 *
 * Its changes may depend only on the state, the rules and the instants it reports itself, never on
 * where a settle happens to stop.
 */
export interface StationTerm {
  readonly name: string
  /** The step in which `applyAt` runs. */
  readonly step: StationInstantStep
  /**
   * No one outside the station sees the changes of a quiet term, so its instant wakes the station
   * only when a journal entry is written there (`nextWakeAt`). A quiet term must never move the
   * instants of a term that is not quiet, except the arrival of a course (ADR-0020): others then see
   * the station stop or move on a little late.
   */
  readonly quiet?: boolean
  /**
   * `null` when the term will never change the state without a command. The instant may be at or
   * before `lastSimulatedAt` when a change is overdue.
   */
  nextChangeAt(state: StationState, rules: StationRules): number | null
  /**
   * Applies every change that is due at or before `at`. It is called at every instant that any term
   * reports, so it returns the same object when nothing is due. Afterwards its `nextChangeAt` must
   * be later than `at`.
   */
  applyAt(state: StationState, at: number, rules: StationRules): StationSimulation
  /**
   * The continuous part, such as a burn. Advancing over `(a, b]` and then `(b, c]` must equal
   * advancing over `(a, c]`. No term reports an instant inside the interval.
   */
  advance?(state: StationState, from: number, to: number, rules: StationRules): StationState
  /**
   * Optional fast path over a run of this term's own instants before `before`. It must return
   * exactly what the simulation would reach instant by instant, with every step of every term at
   * each of them, and must stop before an instant of another term, also one that the skipped
   * instants move earlier. The continuous part of the terms not in `skipAheadAdvances` then runs
   * over the whole skipped span, so it must not depend on the skipped instants. The property tests compare the simulation with and without it.
   */
  skipAhead?(state: StationState, before: number, rules: StationRules): StationSimulation
  /** Whether `skipAhead` may run now. Without it, always. */
  canSkipAhead?(state: StationState, rules: StationRules): boolean
  /**
   * The terms whose continuous part `skipAhead` applies itself, because the skipped instants change
   * the quantities it burns.
   */
  readonly skipAheadAdvances?: readonly string[]
}
