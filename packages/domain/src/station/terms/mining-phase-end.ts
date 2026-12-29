import {
  isMiningOperationActive,
  miningPhaseEndsAt,
  type MiningOperation,
} from '../../mining/operation.js'
import { endDueMiningPhases, type ArrivalAsteroid } from '../../mining/phase-ends.js'
import { addQuantities, ZERO_QUANTITY } from '../../quantity.js'
import { moveAsteroidUnits } from '../commands/mining-trip.js'
import type { StationJournalEntry } from '../journal.js'
import type { StationRules } from '../rules.js'
import { replaceMiningOperation, type StationState } from '../state.js'
import type { StationSimulation, StationTerm } from '../term.js'

function earliestPhaseEnd(state: StationState): number | null {
  let earliest: number | null = null
  for (const operation of state.miningOperations) {
    const end = miningPhaseEndsAt(operation)
    if (end !== null && (earliest === null || end < earliest)) {
      earliest = end
    }
  }
  return earliest
}

/**
 * The asteroids where a rig arrives by `at`, which the settle must lock before it simulates up to
 * there: the arrival depends on the rigs of other stations and may give units back (ADR-0017).
 */
export function arrivalAsteroidIds(state: StationState, at: number): readonly string[] {
  return state.miningOperations.flatMap((operation) =>
    isMiningOperationActive(operation) &&
    operation.phase === 'flying_to_destination' &&
    operation.phaseFinishAt !== null &&
    operation.phaseFinishAt <= at
      ? [operation.asteroidId]
      : [],
  )
}

/** `null` for an asteroid that is not locked: the rig then has it to itself. */
function arrivalAsteroid(state: StationState, asteroidId: string): ArrivalAsteroid | null {
  const asteroid = state.asteroids.get(asteroidId)
  if (!asteroid) {
    return null
  }
  // The station's own rigs may have changed in this settle.
  const own = state.miningOperations.filter((operation) => operation.asteroidId === asteroidId)
  const ownIds = new Set(own.map(({ id }) => id))
  return {
    remainingUnits: asteroid.remainingUnits,
    visits: [...asteroid.visits.filter(({ id }) => !ownIds.has(id)), ...own],
  }
}

/** Ends the due phases of one operation, with what they change on the station and the asteroid. */
export function endMiningPhasesOf(
  state: StationState,
  operation: MiningOperation,
  at: number,
  rules: StationRules,
): StationSimulation {
  const ended = endDueMiningPhases(
    operation,
    at,
    rules.mining,
    arrivalAsteroid(state, operation.asteroidId),
  )
  if (ended.operation === operation) {
    return { state, journal: [] }
  }
  let next = replaceMiningOperation(state, ended.operation)
  if (ended.cargo.size > 0) {
    const inventory = new Map(next.inventory)
    for (const [resourceKey, units] of ended.cargo) {
      inventory.set(resourceKey, addQuantities(inventory.get(resourceKey) ?? ZERO_QUANTITY, units))
    }
    next = { ...next, inventory }
  }
  if (ended.release !== null) {
    const change = { operation: ended.operation, asteroidChange: ended.release }
    next = moveAsteroidUnits(next, change, ended.release.at)
  }
  return { state: next, journal: ended.journal }
}

/**
 * Ends the due phases of the mining operations. A rig that comes home adds its whole cargo, even
 * above the storage capacity.
 */
export const miningPhaseEndTerm: StationTerm = {
  name: 'mining_phase_end',
  step: 'arrivals',

  nextChangeAt(state: StationState): number | null {
    return earliestPhaseEnd(state)
  },

  applyAt(state: StationState, at: number, rules: StationRules): StationSimulation {
    const next = earliestPhaseEnd(state)
    if (next === null || next > at) {
      return { state, journal: [] }
    }

    // Every phase end applied here is due at `at`, since the instants are applied in order.
    const journal: StationJournalEntry[] = []
    let current = state
    for (const operation of state.miningOperations) {
      const ended = endMiningPhasesOf(current, operation, at, rules)
      journal.push(...ended.journal)
      current = ended.state
    }
    return { state: current, journal }
  },
}
