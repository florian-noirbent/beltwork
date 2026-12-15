import type { StationJournalEntry } from './journal.js'
import type { StationState } from './state.js'

/**
 * The steps that run at one instant of the simulation, in this order (ADR-0006, section 6):
 *
 * 1. `level_changes`: constructions and upgrades due at the instant complete.
 * 2. `arrivals`: everything that adds to the inventory at the instant is added.
 * 3. `start_pass`: jobs that can start a cycle start it, in ascending slot order.
 * 4. `station_factor`: the station efficiency factor is computed (ADR-0007).
 *
 * Each term belongs to one step. Terms of one step run in the order of the term list.
 */
export const STATION_INSTANT_STEPS = [
  'level_changes',
  'arrivals',
  'start_pass',
  'station_factor',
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
 * `lastSimulatedAt`: the simulation does. A term receives nothing but the state: no game config
 * reaches it yet (roadmap item `P3-02` adds it with the first rule that reads config).
 *
 * Every term must keep the simulation split-invariant: its changes may depend only on the state and
 * on the instants it reports itself, never on the instants at which a settle happens to stop.
 */
export interface StationTerm {
  /** Name for error messages, in snake case. */
  readonly name: string
  /** Step of the instant in which `applyAt` runs. */
  readonly step: StationInstantStep
  /**
   * The earliest instant at which this term changes the state by itself, or `null` when it never
   * will without a command. The instant may be at or before `state.lastSimulatedAt` when a change
   * is overdue (a state stored before the settle sequence applied it); the simulation then applies
   * it at that instant.
   *
   * @param state The station.
   * @returns An instant in whole milliseconds since the epoch, or `null`.
   */
  nextChangeAt(state: StationState): number | null
  /**
   * Applies every change of this term that is due at or before `at`. The simulation calls it at
   * every instant that any term reports, in the term's step, so it must return the state unchanged
   * (the same object) and no journal entry when nothing of its own is due. After it returns, its
   * `nextChangeAt` must be later than `at`.
   *
   * @param state The station, with every change due before `at` already applied.
   * @param at The instant being applied.
   * @returns The new state and the journal entries of the changes, dated at their own instant.
   */
  applyAt(state: StationState, at: number): StationSimulation
  /**
   * Optional continuous part of the term, such as a resource consumed at a rate (ADR-0007,
   * section 6). The simulation calls it for each interval `(from, to]` in which no term reports an
   * instant, so the rate it reads is constant there. Advancing over `(a, b]` and then `(b, c]` must
   * give the same state as advancing over `(a, c]`. No term of `STATION_TERMS` has one yet.
   *
   * @param state The station at `from`.
   * @param from Start of the interval. It equals `state.lastSimulatedAt`.
   * @param to End of the interval, later than `from`.
   * @returns The state at `to`. The term leaves `lastSimulatedAt` as it is: the simulation sets it.
   */
  advance?(state: StationState, from: number, to: number): StationState
}
