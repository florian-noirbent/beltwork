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
 * A `to` that is not later changes nothing, so an overdue instant never moves the station back in
 * time.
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

function assertApplied(
  terms: readonly StationTerm[],
  state: StationState,
  at: number,
  rules: StationRules,
): void {
  for (const term of terms) {
    const next = term.nextChangeAt(state, rules)
    if (next !== null && next <= at) {
      // A term that does not apply what it reports would loop forever.
      throw new Error(
        `station term ${term.name} still reports a change at ${next} after applying instant ${at}`,
      )
    }
  }
}

/** Runs the terms in step order, then in list order. */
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
 * Runs the continuous part of the terms that a fast path does not apply itself, over the span it
 * skipped.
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
 * Lets a term with a fast path apply its instants up to the earliest instant of the other terms.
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
    if (term.skipAhead === undefined || term.canSkipAhead?.(current, rules) === false) {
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
      // The term stopped before an instant that comes first: a bug of the term.
      throw new Error(
        `station term ${term.name} still reports a change at ${next} after skipping to ${before}`,
      )
    }
  }
  return current
}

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
 * Brings a station from `from` to `to` without a command (ADR-0003, sections 1 and 2). It applies
 * every change the terms report, in time order, each at its own instant, and burns what the station
 * consumes in between.
 *
 * The result does not depend on where the interval is cut: `[a, b]` then `[b, c]` gives the state
 * and the journal of `[a, c]`. An overdue change is applied first, without moving `lastSimulatedAt`
 * back.
 */
export function simulateStation(
  state: StationState,
  from: number,
  to: number,
  rules: StationRules,
): StationSimulation {
  return simulateStationWithTerms(STATION_TERMS, state, from, to, rules)
}

const STEPS_AFTER_COMMAND: readonly StationInstantStep[] = STATION_INSTANT_STEPS.slice(
  STATION_INSTANT_STEPS.indexOf('launches'),
)

function runStartPassWithTerms(
  terms: readonly StationTerm[],
  state: StationState,
  rules: StationRules,
): StationSimulation {
  const journal: StationJournalEntry[] = []
  const after = applyInstant(
    terms,
    state,
    state.lastSimulatedAt,
    journal,
    rules,
    STEPS_AFTER_COMMAND,
  )
  return { state: after, journal }
}

/**
 * Runs the steps from `launches` on at `lastSimulatedAt`. Every command that changes the inventory, a
 * level, a job or a rig calls it before it saves (ADR-0006, section 6), so a stored state never holds
 * a job that waits for the start pass, nor a trip that waits for a free rig.
 */
export function runStartPass(state: StationState, rules: StationRules): StationSimulation {
  return runStartPassWithTerms(STATION_TERMS, state, rules)
}
