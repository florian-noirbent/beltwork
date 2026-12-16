import type { StationJournalEntry } from './journal.js'
import type { StationRules } from './rules.js'
import type { StationState } from './state.js'

/**
 * The steps that run at one instant of the simulation, in this order (ADR-0006, section 6):
 *
 * 1. `level_changes`: constructions and upgrades due at the instant complete.
 * 2. `arrivals`: everything that adds to the inventory at the instant is added.
 * 3. `start_pass`: jobs that can start a cycle start it, in ascending slot order.
 * 4. `station_factor`: the station efficiency factor is computed (ADR-0007).
 * 5. `conditions`: the conditions that the journal watches are read from the state the instant
 *    leaves (roadmap item `P4-07`, `conditions.ts`). The step changes nothing but the condition
 *    records, so it cannot change the steps before it.
 *
 * Each term belongs to one step. Terms of one step run in the order of the term list.
 */
export const STATION_INSTANT_STEPS = [
  'level_changes',
  'arrivals',
  'start_pass',
  'station_factor',
  'conditions',
] as const

/** A step from `STATION_INSTANT_STEPS`. */
export type StationInstantStep = (typeof STATION_INSTANT_STEPS)[number]

/** A station state with the journal entries of the changes that led to it. */
export interface StationSimulation {
  /** The state after the changes. */
  readonly state: StationState
  /** What happened, in the order it was applied. Empty when nothing changed by itself. */
  readonly journal: readonly StationJournalEntry[]
}

/**
 * One term of the station simulation (ADR-0003, section 3): a rule by which a station changes
 * without a command, such as an upgrade that completes. `simulateStation` and `nextChangeAt` run
 * every term of `STATION_TERMS` (`station-terms.ts`), so a new rule is a new module that implements
 * this interface and one entry in that list.
 *
 * A term reads and returns a whole `StationState`, and never changes one in place. It never moves
 * `lastSimulatedAt`: the simulation does. Besides the state, every method receives the
 * `StationRules`, the game config of the simulation, which the caller passes to `simulateStation`
 * like the time. A term is a constant: it is not built from the config.
 *
 * Every term must keep the simulation split-invariant: its changes may depend only on the state, the
 * rules and the instants it reports itself, never on the instants at which a settle happens to
 * stop.
 */
export interface StationTerm {
  /** Name for error messages, in snake case. */
  readonly name: string
  /** Step of the instant in which `applyAt` runs. */
  readonly step: StationInstantStep
  /**
   * Whether no one outside the station sees the changes of this term at its instants, so the
   * station's wake event need not be due at them (ADR-0003, section 3, and `nextWakeAt`): a quiet
   * instant is a wake instant only when the simulation writes a journal entry there. The factory
   * terms, the station factor term, the water term and the station conditions term are quiet; a
   * term without the flag is not, and each of its instants is a wake instant.
   *
   * `nextWakeAt` reads the instants of the terms that are not quiet before it simulates ahead, so
   * the changes of a quiet term must never move them. The upgrade, mining and trade trip instants
   * are fixed when the upgrade, the operation or the trip starts, so none of them does.
   */
  readonly quiet?: boolean
  /**
   * The earliest instant at which this term changes the state by itself, or `null` when it never
   * will without a command. The instant may be at or before `state.lastSimulatedAt` when a change
   * is overdue (a state stored before the settle sequence applied it); the simulation then applies
   * it at that instant.
   *
   * @param state The station.
   * @param rules The station rules.
   * @returns An instant in whole milliseconds since the epoch, or `null`.
   */
  nextChangeAt(state: StationState, rules: StationRules): number | null
  /**
   * Applies every change of this term that is due at or before `at`. The simulation calls it at
   * every instant that any term reports, in the term's step, so it must return the state unchanged
   * (the same object) and no journal entry when nothing of its own is due. After it returns, its
   * `nextChangeAt` must be later than `at`.
   *
   * @param state The station, with every change due before `at` already applied.
   * @param at The instant being applied.
   * @param rules The station rules.
   * @returns The new state and the journal entries of the changes, dated at their own instant.
   */
  applyAt(state: StationState, at: number, rules: StationRules): StationSimulation
  /**
   * Optional continuous part of the term, such as a resource consumed at a rate (ADR-0007,
   * section 6). The simulation calls it for each interval `(from, to]` in which no term reports an
   * instant, so the rate it reads is constant there. Advancing over `(a, b]` and then `(b, c]` must
   * give the same state as advancing over `(a, c]`. In `STATION_TERMS` the water term has one.
   *
   * @param state The station at `from`.
   * @param from Start of the interval. It equals `state.lastSimulatedAt`.
   * @param to End of the interval, later than `from`.
   * @param rules The station rules.
   * @returns The state at `to`. The term leaves `lastSimulatedAt` as it is: the simulation sets it.
   */
  advance?(state: StationState, from: number, to: number, rules: StationRules): StationState
  /**
   * Optional fast path (ADR-0006, Consequences: cost grows with cycles). The simulation calls it
   * when this term reports the earliest instant and every other term reports none before `before`.
   * It must return exactly what the simulation would reach by applying, one instant after the
   * other, its own instants before `before` that come before the first instant of any other term:
   * at each of them, every step of every term, and between them, the continuous part (`advance`)
   * of every term. It may do so in any way that gives that result, such as a tight loop over a
   * working copy.
   *
   * The simulation does not stop at the instants it skips, so the method applies there what every
   * other term would change as well. The factory fast path runs the start pass and the station
   * factor itself, and a term that changes only at the instants it reports changes nothing there. Between the instants, the
   * method applies the continuous part of the terms that `skipAheadAdvances` names, and the
   * simulation runs the continuous part of every other term over the skipped span in one piece,
   * after the skip, so no such other rate may depend on what the skipped instants change.
   *
   * The method must stop before an instant of another term, also one that the skipped instants
   * move earlier, since the simulation reads the other terms' instants before the skip: the factory
   * fast path computes the dry and fits instants of the water term again after each cycle end,
   * because inputs and outputs move them. The simulation checks after the skip that the term's next
   * instant is not before `before` and not before the first instant of another term. The property
   * tests compare the simulation with and without this method.
   *
   * @param state The station.
   * @param before The first instant not to apply. It is later than the term's `nextChangeAt`.
   * @param rules The station rules.
   * @returns The state at the last instant applied, with `lastSimulatedAt` moved to it and the
   * continuous part of the terms of `skipAheadAdvances` applied up to it, or `state` when none was
   * applied, and the journal entries of those instants in order.
   */
  skipAhead?(state: StationState, before: number, rules: StationRules): StationSimulation
  /**
   * The names of the terms whose continuous part `skipAhead` applies itself between the instants it
   * skips, because those instants change the quantities it burns. The factory fast path names the
   * water term, since a start takes water and an output adds to the use of storage.
   */
  readonly skipAheadAdvances?: readonly string[]
}
