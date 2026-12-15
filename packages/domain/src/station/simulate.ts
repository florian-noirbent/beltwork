import { DomainError } from '../errors.js'
import type { StationJournalEntry } from './journal.js'
import { earliestChangeAt } from './next-change.js'
import type { StationState } from './state.js'
import { STATION_TERMS } from './station-terms.js'
import { STATION_INSTANT_STEPS, type StationSimulation, type StationTerm } from './term.js'

function invalidInterval(message: string): DomainError<'invalid_simulation_interval'> {
  return new DomainError('invalid_simulation_interval', message)
}

/**
 * Runs the continuous part of every term from `state.lastSimulatedAt` to `to`, and moves
 * `lastSimulatedAt` to `to`. A `to` that is not later changes nothing, so an overdue instant never
 * moves the station back in time.
 */
function advanceTo(terms: readonly StationTerm[], state: StationState, to: number): StationState {
  const from = state.lastSimulatedAt
  if (to <= from) {
    return state
  }
  let advanced = state
  for (const term of terms) {
    if (term.advance !== undefined) {
      advanced = term.advance(advanced, from, to)
    }
  }
  return { ...advanced, lastSimulatedAt: to }
}

/** Runs the terms of every step at one instant, in step order and then in list order. */
function applyInstant(
  terms: readonly StationTerm[],
  state: StationState,
  at: number,
  journal: StationJournalEntry[],
): StationState {
  let current = state
  for (const step of STATION_INSTANT_STEPS) {
    for (const term of terms) {
      if (term.step === step) {
        const result = term.applyAt(current, at)
        current = result.state
        journal.push(...result.journal)
      }
    }
  }
  for (const term of terms) {
    const next = term.nextChangeAt(current)
    if (next !== null && next <= at) {
      // A term that does not apply what it reports would loop forever. This is a bug of the term.
      throw new Error(
        `station term ${term.name} still reports a change at ${next} after applying instant ${at}`,
      )
    }
  }
  return current
}

/**
 * {@link simulateStation} with a given list of terms. Tests use it to run the engine with terms
 * of their own; the game uses `STATION_TERMS` through `simulateStation`.
 *
 * @param terms Terms of the simulation.
 * @param state The station, simulated up to `from`.
 * @param from Start of the interval. It must equal `state.lastSimulatedAt`.
 * @param to End of the interval, a whole number of milliseconds not earlier than `from`.
 * @returns The state at `to` and the journal entries of the changes in the interval.
 * @throws DomainError `invalid_simulation_interval` when `from` is not `state.lastSimulatedAt`,
 * or `to` is not a whole number of milliseconds or is earlier than `from`.
 */
export function simulateStationWithTerms(
  terms: readonly StationTerm[],
  state: StationState,
  from: number,
  to: number,
): StationSimulation {
  if (from !== state.lastSimulatedAt) {
    throw invalidInterval(
      `the interval starts at ${from}, but the station is simulated up to ${state.lastSimulatedAt}`,
    )
  }
  if (!Number.isSafeInteger(to) || to < from) {
    throw invalidInterval(
      `the interval must end at a whole millisecond not before ${from}, got ${to}`,
    )
  }

  const journal: StationJournalEntry[] = []
  let current = state
  for (;;) {
    const at = earliestChangeAt(terms, current)
    if (at === null || at > to) {
      break
    }
    current = applyInstant(terms, advanceTo(terms, current, at), at, journal)
  }
  return { state: advanceTo(terms, current, to), journal }
}

/**
 * Brings a station from `from` to `to` without a command: step 3 of the settle sequence
 * (ADR-0003, sections 1 and 2). It applies every change that the terms of `STATION_TERMS` report
 * up to and including `to`, in time order, each at its own instant, and returns the state at `to`
 * with the journal entries of those changes. Today the one term completes upgrades: a building
 * whose upgrade finishes at or before `to` gains a level, and the journal entry carries the
 * upgrade's `finishAt`, however late the station is settled.
 *
 * At one instant the terms run in the steps of `STATION_INSTANT_STEPS` (ADR-0006, section 6).
 * Between two instants only the continuous part of the terms runs, if any.
 *
 * The result does not depend on where the interval is cut: simulating `[a, c]` gives the same
 * state as simulating `[a, b]` and then `[b, c]`, and the journal entries of the two runs together
 * are those of the one run. Simulating to `from` again changes nothing. A change that is overdue
 * (reported at or before `from`, possible only in a state stored before the settle sequence) is
 * applied first, at its own instant, without moving `lastSimulatedAt` back.
 *
 * @example
 * // A refinery at level 2 whose upgrade finishes at 61 000, simulated from 500 to 90 000.
 * const { state, journal } = simulateStation(station, 500, 90_000)
 * // state: the refinery at level 3 with no upgrade, lastSimulatedAt 90 000
 * // journal: [{ kind: 'building_upgrade_completed', occurredAt: 61_000,
 * //             buildingId: 'b-refinery', buildingType: 'refinery', level: 3 }]
 *
 * @param state The station, simulated up to `from`. It is not changed.
 * @param from Start of the interval: `state.lastSimulatedAt`.
 * @param to End of the interval (the settle instant), a whole number of milliseconds not earlier
 * than `from`.
 * @returns The state at `to`, with `lastSimulatedAt` equal to `to`, and the journal entries of the
 * changes in the order they were applied. When nothing is due, the buildings and the inventory are
 * the ones of `state`.
 * @throws DomainError `invalid_simulation_interval` when `from` is not `state.lastSimulatedAt`,
 * or `to` is not a whole number of milliseconds or is earlier than `from`.
 */
export function simulateStation(state: StationState, from: number, to: number): StationSimulation {
  return simulateStationWithTerms(STATION_TERMS, state, from, to)
}
