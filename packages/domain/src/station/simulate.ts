import { DomainError } from '../errors.js'
import type { StationJournalEntry } from './journal.js'
import { earliestChangeAt } from './next-change.js'
import type { StationRules } from './rules.js'
import type { StationState } from './state.js'
import { STATION_TERMS } from './station-terms.js'
import {
  STATION_INSTANT_STEPS,
  type StationInstantStep,
  type StationSimulation,
  type StationTerm,
} from './term.js'

function invalidInterval(message: string): DomainError<'invalid_simulation_interval'> {
  return new DomainError('invalid_simulation_interval', message)
}

/**
 * Runs the continuous part of every term from `state.lastSimulatedAt` to `to`, and moves
 * `lastSimulatedAt` to `to`. A `to` that is not later changes nothing, so an overdue instant never
 * moves the station back in time.
 */
function advanceTo(
  terms: readonly StationTerm[],
  state: StationState,
  to: number,
  rules: StationRules,
): StationState {
  const from = state.lastSimulatedAt
  if (to <= from) {
    return state
  }
  let advanced = state
  for (const term of terms) {
    if (term.advance !== undefined) {
      advanced = term.advance(advanced, from, to, rules)
    }
  }
  return { ...advanced, lastSimulatedAt: to }
}

/** Throws when a term still reports an instant at or before one it has just applied. */
function assertApplied(
  terms: readonly StationTerm[],
  state: StationState,
  at: number,
  rules: StationRules,
): void {
  for (const term of terms) {
    const next = term.nextChangeAt(state, rules)
    if (next !== null && next <= at) {
      // A term that does not apply what it reports would loop forever. This is a bug of the term.
      throw new Error(
        `station term ${term.name} still reports a change at ${next} after applying instant ${at}`,
      )
    }
  }
}

/**
 * Runs the terms of the given steps at one instant, in step order and then in list order, and
 * checks that none of them still reports the instant.
 */
function applyInstant(
  terms: readonly StationTerm[],
  state: StationState,
  at: number,
  journal: StationJournalEntry[],
  rules: StationRules,
  steps: readonly StationInstantStep[] = STATION_INSTANT_STEPS,
): StationState {
  let current = state
  const applied: StationTerm[] = []
  for (const step of steps) {
    for (const term of terms) {
      if (term.step === step) {
        const result = term.applyAt(current, at, rules)
        current = result.state
        journal.push(...result.journal)
        applied.push(term)
      }
    }
  }
  assertApplied(applied, current, at, rules)
  return current
}

/** Whether an instant of a term comes before every instant of the other terms. */
function isBeforeOthers(
  terms: readonly StationTerm[],
  term: StationTerm,
  at: number,
  state: StationState,
  rules: StationRules,
): boolean {
  const others = earliestChangeAt(
    terms.filter((other) => other !== term),
    state,
    rules,
  )
  return others === null || at < others
}

/**
 * Runs the continuous part of the terms that a fast path does not apply itself
 * (`StationTerm.skipAheadAdvances`) over the span it skipped, in one piece, on the state it
 * returned, and leaves `lastSimulatedAt` where the skip moved it.
 */
function advanceOthersOverSkip(
  terms: readonly StationTerm[],
  skipping: StationTerm,
  before: StationState,
  skipped: StationState,
  rules: StationRules,
): StationState {
  if (skipped.lastSimulatedAt === before.lastSimulatedAt) {
    return skipped
  }
  const replayed = new Set(skipping.skipAheadAdvances ?? [])
  const others = terms.filter((other) => other !== skipping && !replayed.has(other.name))
  return advanceTo(
    others,
    { ...skipped, lastSimulatedAt: before.lastSimulatedAt },
    skipped.lastSimulatedAt,
    rules,
  )
}

/**
 * Lets each term with a fast path (`StationTerm.skipAhead`) apply its instants up to the earliest
 * instant of the other terms, or up to and including `to`. A term whose next instant is not before
 * that bound skips nothing. The skip moves `lastSimulatedAt` to the last instant it applied.
 */
function skipAhead(
  terms: readonly StationTerm[],
  state: StationState,
  to: number,
  journal: StationJournalEntry[],
  rules: StationRules,
): StationState {
  let current = state
  for (const term of terms) {
    if (term.skipAhead === undefined) {
      continue
    }
    const own = term.nextChangeAt(current, rules)
    if (own === null || own > to) {
      continue
    }
    const others = earliestChangeAt(
      terms.filter((other) => other !== term),
      current,
      rules,
    )
    const before = others === null ? to + 1 : Math.min(others, to + 1)
    if (own >= before) {
      continue
    }
    const result = term.skipAhead(current, before, rules)
    current = advanceOthersOverSkip(terms, term, current, result.state, rules)
    journal.push(...result.journal)
    const next = term.nextChangeAt(current, rules)
    if (next !== null && next < before && isBeforeOthers(terms, term, next, current, rules)) {
      // The term stopped before an instant of its own that comes first. This is a bug of the term.
      throw new Error(
        `station term ${term.name} still reports a change at ${next} after skipping to ${before}`,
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
 * @param rules The station rules.
 * @returns The state at `to` and the journal entries of the changes in the interval.
 * @throws DomainError `invalid_simulation_interval` when `from` is not `state.lastSimulatedAt`,
 * or `to` is not a whole number of milliseconds or is earlier than `from`.
 */
export function simulateStationWithTerms(
  terms: readonly StationTerm[],
  state: StationState,
  from: number,
  to: number,
  rules: StationRules,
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
    current = skipAhead(terms, current, to, journal, rules)
    const at = earliestChangeAt(terms, current, rules)
    if (at === null || at > to) {
      break
    }
    current = applyInstant(terms, advanceTo(terms, current, at, rules), at, journal, rules)
  }
  return { state: advanceTo(terms, current, to, rules), journal }
}

/**
 * Brings a station from `from` to `to` without a command: step 3 of the settle sequence
 * (ADR-0003, sections 1 and 2). It applies every change that the terms of `STATION_TERMS` report
 * up to and including `to`, in time order, each at its own instant, and returns the state at `to`
 * with the journal entries of those changes. The terms complete upgrades (a building whose upgrade
 * finishes at or before `to` gains a level, and the journal entry carries the upgrade's `finishAt`,
 * however late the station is settled), run factory cycles (ADR-0006): a cycle that ends adds
 * its outputs, and the start pass then starts the next cycle of every job that can start one, or
 * blocks it; burn what the station consumes (ADR-0007, section 6), with an instant when a
 * burned resource runs dry and one when burning brings an over-capacity station to capacity;
 * since roadmap item `P5-09`, end mining phases: a rig reaches its asteroid, ends mining and comes
 * home at the times its operation fixes, and its cargo joins the inventory at the return; and
 * apply the two steps of each trade trip (ADR-0009, section 5): at its `arriveAt` the proceeds it
 * left in transit move to the wallet, and at its `returnAt` the goods it bought enter the
 * inventory, each with a journal entry dated at that instant. A mining or trade trip return moves
 * the dry and fits instants of the burn. Of the factory changes, a batch that finishes writes a
 * journal entry dated at its instant (roadmap item `P3-07`); a cycle that ends or starts writes
 * none. At the end of every instant the conditions that the journal watches are read (roadmap
 * item `P4-07`, `conditions.ts`): a factory job that becomes blocked, a throttle, storage over
 * capacity or a burned resource that runs dry writes its warning when it begins, one that comes
 * back within `STATION_CONDITION_HOLD_MS` of clearing writes nothing, and one that stays cleared
 * for the hold writes its summary when the hold ends.
 *
 * At one instant the terms run in the steps of `STATION_INSTANT_STEPS` (ADR-0006, section 6).
 * Between two instants only the continuous part of the terms runs: the burn. A run of factory cycle
 * ends with no other instant among them is replayed by the fast path of the cycle end term
 * (`StationTerm.skipAhead`), which gives the same result.
 *
 * The result does not depend on where the interval is cut: simulating `[a, c]` gives the same
 * state as simulating `[a, b]` and then `[b, c]`, and the journal entries of the two runs together
 * are those of the one run. Simulating to `from` again changes nothing. A change that is overdue
 * (reported at or before `from`, possible only in a state stored before the settle sequence) is
 * applied first, at its own instant, without moving `lastSimulatedAt` back.
 *
 * @example
 * // A refinery at level 2 whose upgrade finishes at 61 000, simulated from 500 to 90 000.
 * const { state, journal } = simulateStation(station, 500, 90_000, stationRules)
 * // state: the refinery at level 3 with no upgrade, lastSimulatedAt 90 000
 * // journal: [{ kind: 'building_upgrade_completed', occurredAt: 61_000,
 * //             buildingId: 'b-refinery', buildingType: 'refinery', level: 3 }]
 *
 * @param state The station, simulated up to `from`. It is not changed.
 * @param from Start of the interval: `state.lastSimulatedAt`.
 * @param to End of the interval (the settle instant), a whole number of milliseconds not earlier
 * than `from`.
 * @param rules The station rules, built once from the catalog by `stationRulesFromCatalog`.
 * @returns The state at `to`, with `lastSimulatedAt` equal to `to`, and the journal entries of the
 * changes in the order they were applied. When nothing is due, the buildings and the inventory are
 * the ones of `state`.
 * @throws DomainError `invalid_simulation_interval` when `from` is not `state.lastSimulatedAt`,
 * or `to` is not a whole number of milliseconds or is earlier than `from`.
 * @throws DomainError `invalid_station_state` when a factory job runs a blueprint that the rules
 * do not run in its building (see `removeUnrunnableFactoryJobs`).
 */
export function simulateStation(
  state: StationState,
  from: number,
  to: number,
  rules: StationRules,
): StationSimulation {
  return simulateStationWithTerms(STATION_TERMS, state, from, to, rules)
}

/** The steps that `runStartPass` runs: the start pass and the steps after it. */
const START_PASS_STEPS: readonly StationInstantStep[] = STATION_INSTANT_STEPS.slice(
  STATION_INSTANT_STEPS.indexOf('start_pass'),
)

/**
 * {@link runStartPass} with a given list of terms, for tests.
 *
 * @param terms Terms of the simulation.
 * @param state The station, settled to the instant of the command.
 * @param rules The station rules.
 * @returns The state after the start pass and the journal entries of its changes.
 */
export function runStartPassWithTerms(
  terms: readonly StationTerm[],
  state: StationState,
  rules: StationRules,
): StationSimulation {
  const journal: StationJournalEntry[] = []
  const after = applyInstant(terms, state, state.lastSimulatedAt, journal, rules, START_PASS_STEPS)
  return { state: after, journal }
}

/**
 * The start pass that every command and every event handler that changes the inventory, a level
 * or a job runs before it saves (ADR-0006, section 6, "Commands"). It runs steps 3 to 5 of an
 * instant (`start_pass`, `station_factor` and `conditions`) at the station's `lastSimulatedAt`, the instant the
 * settle brought the station to and at which the command applies. A new job that the command
 * placed as `pending` starts or is blocked, and a blocked job that the command made able to start
 * starts. So a stored state never holds a job that waits for the start pass.
 *
 * @example
 * // A command added 30 metals to a station whose refinery job was blocked on missing inputs.
 * const { state } = runStartPass(changed, stationRules)
 * // the refinery job is running, with a cycle that started at changed.lastSimulatedAt
 *
 * @param state The station after the command, settled to the command's instant.
 * @param rules The station rules.
 * @returns The state after the start pass, the same object when nothing changed, and the journal
 * entries of its changes: the warning of each watched condition that began, such as a
 * `factory_blocked` entry for each job that it blocked, or whose blocked reason it changed.
 * @throws DomainError `invalid_station_state` when a factory job runs a blueprint that the rules
 * do not run in its building.
 */
export function runStartPass(state: StationState, rules: StationRules): StationSimulation {
  return runStartPassWithTerms(STATION_TERMS, state, rules)
}
