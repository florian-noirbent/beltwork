import { miningOperationHomeAt } from '../../mining/home-at.js'
import { isMiningOperationActive, type MiningOperation } from '../../mining/operation.js'
import { launchMiningTrip, rigSlots } from '../commands/mining-trip.js'
import type { StationJournalEntry } from '../journal.js'
import type { StationRules } from '../rules.js'
import { hasRigAtAsteroid, stationRigsAway, type StationState } from '../state.js'
import type { StationSimulation, StationTerm } from '../term.js'
import { endMiningPhasesOf } from './mining-phase-end.js'

function hasFreeRig(state: StationState, rules: StationRules): boolean {
  return stationRigsAway(state) < rigSlots(state, rules)
}

/** A rig that finds its asteroid occupied turns back at its arrival (ADR-0017). */
function earliestHomeAt(operation: MiningOperation): number | null {
  if (!isMiningOperationActive(operation) || operation.phaseFinishAt === null) {
    return null
  }
  return operation.phase === 'flying_to_destination'
    ? operation.phaseFinishAt + operation.travelMs
    : miningOperationHomeAt(operation)
}

/** Whether a rig of the station stays on the asteroid, or on its way there, until after `at`. */
function isHeldAfter(state: StationState, asteroidId: string, at: number): boolean {
  return state.miningOperations.some(
    (operation) =>
      operation.asteroidId === asteroidId &&
      isMiningOperationActive(operation) &&
      operation.phase !== 'returning' &&
      (operation.phaseFinishAt === null || operation.phaseFinishAt > at),
  )
}

/**
 * The asteroids of the waiting trips when one of them may start by `at`, which the settle must lock
 * before it simulates up to there. A rig is free when one comes home or when the docks get a slot.
 * With a free rig, a trip waits only for the station's own rig to leave its asteroid.
 */
export function waitingTripAsteroidIds(
  state: StationState,
  at: number,
  rules: StationRules,
): readonly string[] {
  if (state.waitingTrips.length === 0) {
    return []
  }
  const mayStart =
    (hasFreeRig(state, rules) &&
      state.waitingTrips.some(({ asteroidId }) => !isHeldAfter(state, asteroidId, at))) ||
    state.buildings.some(({ upgrade }) => upgrade !== null && upgrade.finishAt <= at) ||
    state.miningOperations.some((operation) => {
      const homeAt = earliestHomeAt(operation)
      return homeAt !== null && homeAt <= at
    })
  return mayStart ? state.waitingTrips.map((trip) => trip.asteroidId) : []
}

/**
 * Launches the waiting trips at the instant a rig is free, the oldest first. A trip to an asteroid
 * that a rig of the station is on or flies to goes on waiting, and lets the next one pass. A launch
 * that is refused drops its trip, and the next one takes the rig. Its own instant is `lastSimulatedAt` when
 * a trip may start with a rig that is already free, which only a change of the config causes, and it
 * launches nothing before it.
 */
export const waitingTripsTerm: StationTerm = {
  name: 'waiting_trips',
  step: 'launches',

  nextChangeAt(state: StationState, rules: StationRules): number | null {
    return hasFreeRig(state, rules) &&
      state.waitingTrips.some(({ asteroidId }) => !hasRigAtAsteroid(state, asteroidId))
      ? state.lastSimulatedAt
      : null
  },

  applyAt(state: StationState, at: number, rules: StationRules): StationSimulation {
    const journal: StationJournalEntry[] = []
    let current = state
    for (const trip of state.waitingTrips) {
      if (at < state.lastSimulatedAt || !hasFreeRig(current, rules)) {
        break
      }
      if (hasRigAtAsteroid(current, trip.asteroidId)) {
        continue
      }
      current = {
        ...current,
        waitingTrips: current.waitingTrips.filter((waiting) => waiting !== trip),
      }
      const launch = launchMiningTrip(current, at, trip, rules)
      if (!launch.ok) {
        journal.push({
          kind: 'mining_trip_dropped',
          occurredAt: at,
          asteroidId: trip.asteroidId,
          reason: launch.refusal.code,
        })
        continue
      }
      current = launch.state
      const operation = current.miningOperations.find(({ id }) => id === trip.id)
      if (operation !== undefined) {
        // An asteroid at the station's own position is reached at once.
        const arrived = endMiningPhasesOf(current, operation, at, rules)
        journal.push(...arrived.journal)
        current = arrived.state
      }
    }
    return { state: current, journal }
  },
}
