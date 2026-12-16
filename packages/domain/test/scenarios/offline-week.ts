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
 * The offline scenario of roadmap item `P4-08`: a player ends the first session, starts a
 * continuous job, and leaves the station alone for a week. Decision D17 and the pillars (offline
 * progress never punishes an absent player) ask that the player comes back to a station that lost
 * nothing, whose reactor runs on its baseline once the water is gone, and that one rig launch
 * restores full power within one trip.
 *
 * The player plays the first session of the first-hour scenario (`firstSessionStation`, which
 * waits for its rig to come home), then starts a continuous job of {@link OFFLINE_BLUEPRINT} on
 * the refinery and leaves. A week later it sends a rig to the sensible asteroid and waits for it
 * to come home (`playRigTrip`). Everything between runs through `simulateStation`, as the settles
 * of the server would.
 */

/** How long the player stays away. */
export const OFFLINE_MS = 7 * 24 * 3_600_000

/** The blueprint of the continuous job the player leaves running: the first one of the refinery. */
export const OFFLINE_BLUEPRINT = 'refine_metal_plates'

/** How the offline week went. */
export interface OfflineWeekResult {
  /** The station at the end of the first session, before the job. */
  readonly session: StationState
  /** The station when the player leaves, its job just started. */
  readonly left: StationState
  /** The station a week later, when the player comes back. */
  readonly back: StationState
  /** The rig trip the player sends on coming back: the station at the rig's return, or the refusal. */
  readonly trip: RigTrip
}

/**
 * Plays the offline week on a config.
 *
 * @param config The game config.
 * @returns The station when the player leaves and comes back, and the trip that follows.
 * @throws Error when the station has no refinery or refuses the job, which the first session rules
 *   out.
 */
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

/** The station with a continuous job of {@link OFFLINE_BLUEPRINT} on its refinery, started. */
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
