import { stationArrivalAt, stationPositionAt } from '../../map/station-course.js'
import type { StationRules } from '../rules.js'
import type { StationState } from '../state.js'
import type { StationSimulation, StationTerm } from '../term.js'
import { areSupplied } from '../water.js'

/**
 * The course of the station (ADR-0020). It ends at the arrival instant, where the station parks.
 * While something that the course burns is dry the station waits where it is, and it moves on by
 * itself. Only other changes run a resource dry or bring it back, so those are no instants of this
 * term: it reacts to them in its step.
 */
export const stationDriftTerm: StationTerm = {
  name: 'station_drift',
  step: 'drift',

  nextChangeAt(state: StationState): number | null {
    return stationArrivalAt(state)
  },

  applyAt(state: StationState, at: number, rules: StationRules): StationSimulation {
    if (state.course === null) {
      return { state, journal: [] }
    }
    const arrived = parkIfArrived(state, at)
    if (arrived !== null) {
      return arrived
    }
    const { course } = state
    const isSupplied = areSupplied(state, rules.thrusters?.consumesPerUnit ?? [])
    if (isSupplied === (course.startedAt !== null)) {
      return { state, journal: [] }
    }
    const now = Math.max(at, state.lastSimulatedAt)
    const changed = {
      ...state,
      position: stationPositionAt(state, now),
      course: { ...course, startedAt: isSupplied ? now : null },
    }
    // It may have stopped so close to the end that nothing is left of the way.
    return parkIfArrived(changed, at) ?? { state: changed, journal: [] }
  },
}

function parkIfArrived(state: StationState, at: number): StationSimulation | null {
  const arrivalAt = stationArrivalAt(state)
  if (state.course === null || arrivalAt === null || arrivalAt > at) {
    return null
  }
  const position = state.course.to
  return {
    state: { ...state, position, course: null },
    journal: [{ kind: 'station_arrived', occurredAt: at, position }],
  }
}
