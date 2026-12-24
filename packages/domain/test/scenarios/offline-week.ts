import type { DeepReadonly, GameConfig } from '@beltwork/game-config'
import {
  runStartPass,
  simulateStation,
  startFactoryJob,
  type StationRules,
  type StationState,
} from '../../src/index.js'
import { firstSessionStation, playRigTrip, type RigTrip } from './constraints.js'
import { scenarioRules } from './first-hour.js'

/**
 * The offline scenario: the player plays the first session, starts a continuous job of {@link
 * OFFLINE_BLUEPRINT} and leaves for a week, then sends a rig to the sensible asteroid. Offline
 * progress never punishes an absent player: the station lost nothing, and one launch restores full
 * power.
 */

const OFFLINE_MS = 7 * 24 * 3_600_000

/** The first one of the refinery. */
export const OFFLINE_BLUEPRINT = 'refine_metal_plates'

interface OfflineWeekResult {
  /** At the end of the first session, before the job. */
  readonly session: StationState
  /** When the player leaves, its job just started. */
  readonly left: StationState
  /** A week later. */
  readonly back: StationState
  /** Sent on coming back. */
  readonly trip: RigTrip
}

export function playOfflineWeek(config: DeepReadonly<GameConfig>): OfflineWeekResult {
  const rules = scenarioRules(config)
  const session = firstSessionStation(config, rules)
  const left = withContinuousJob(session, rules.station)
  const back = simulateStation(
    left,
    left.lastSimulatedAt,
    left.lastSimulatedAt + OFFLINE_MS,
    rules.station,
  ).state
  return { session, left, back, trip: playRigTrip(config, rules, back) }
}

function withContinuousJob(station: StationState, rules: StationRules): StationState {
  const refinery = station.buildings.find((building) => building.buildingType === 'refinery')
  if (!refinery) {
    throw new Error('the first-session station has no refinery')
  }
  const started = startFactoryJob(
    station,
    refinery.id,
    { blueprintId: OFFLINE_BLUEPRINT, targetCycles: null },
    rules,
  )
  if (!started.ok) {
    throw new Error(`the refinery refuses ${OFFLINE_BLUEPRINT}: ${started.refusal.code}`)
  }
  return runStartPass(started.state, rules).state
}
