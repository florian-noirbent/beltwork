import { stationPositionAt } from '../../map/station-course.js'
import { miningDocksCapacity } from '../../mining/docks.js'
import {
  launchMiningOperation,
  type AsteroidUnitsChange,
  type MiningLaunchInput,
  type MiningLaunchRefusal,
  type MiningTransition,
} from '../../mining/transitions.js'
import type { WaitingTrip } from '../../mining/waiting-trip.js'
import { isLaunchUnderpowered } from '../power.js'
import type { StationRules } from '../rules.js'
import {
  hasRigAtAsteroid,
  stationRigsAway,
  withMiningOperation,
  type StationState,
} from '../state.js'
import { isStationOverCapacity } from '../storage.js'
import { isVip } from '../vip.js'
import { launchedCraft } from '../vip-speed.js'

type MiningTripResult<Refusal> =
  | { readonly ok: true; readonly state: StationState }
  | { readonly ok: false; readonly refusal: Refusal }

/** The settle locks every asteroid a trip may start at, so a missing one is a bug. */
function launchInput(
  state: StationState,
  at: number,
  trip: WaitingTrip,
  rules: StationRules,
): MiningLaunchInput {
  const asteroid = state.asteroids.get(trip.asteroidId)
  if (asteroid === undefined) {
    throw new Error(`a mining trip starts at asteroid ${trip.asteroidId}, which is not locked`)
  }
  const { docks } = rules.mining
  const capacity = docks === null ? null : miningDocksCapacity(state, docks)
  return {
    id: trip.id,
    at,
    // Without docks the launch is refused for want of a rig slot, and reads nothing of the rig.
    rig: launchedCraft(
      {
        cargoUnits: capacity?.cargoUnits ?? 0,
        moveSpeedUnitsPerMin: docks?.moveSpeedUnitsPerMin ?? 0,
        miningSpeedUnitsPerMin: docks?.miningSpeedUnitsPerMin ?? 0,
      },
      state,
      at,
      rules.vip,
    ),
    rigSlots: capacity?.rigSlots ?? 0,
    docksRateMultiplier: capacity?.rateMultiplier ?? 1,
    activeOperations: stationRigsAway(state),
    stationPosition: stationPositionAt(state, at),
    asteroid: asteroid && {
      ...asteroid,
      position: asteroid.positionAt(at),
      yieldMultiplier: rules.mining.yieldMultipliers.get(asteroid.templateId) ?? null,
    },
    estimatedAsteroidRemainingUnits: asteroid?.scannedUnits ?? null,
    stationRigAtAsteroid: hasRigAtAsteroid(state, trip.asteroidId),
    stationOverCapacity: isStationOverCapacity(state, rules),
    launchUnderpowered: isLaunchUnderpowered(state, rules),
  }
}

/**
 * Records the units that a launch, a recall or an arrival moved on its locked asteroid. The player
 * then knows what is left there.
 */
export function moveAsteroidUnits(
  state: StationState,
  { operation, asteroidChange }: Pick<MiningTransition, 'operation' | 'asteroidChange'>,
  at: number,
): StationState {
  const asteroid = state.asteroids.get(operation.asteroidId)
  if (asteroidChange === null || !asteroid) {
    return state
  }
  const { remainingUnits }: AsteroidUnitsChange = asteroidChange
  return {
    ...state,
    asteroids: new Map(state.asteroids).set(asteroid.id, {
      ...asteroid,
      remainingUnits,
      isDepleted: remainingUnits <= 0,
      scannedUnits: remainingUnits,
      changedAt: at,
    }),
  }
}

/** Launches a rig now and reserves its haul on the locked asteroid (ADR-0010). */
export function launchMiningTrip(
  state: StationState,
  at: number,
  trip: WaitingTrip,
  rules: StationRules,
): MiningTripResult<MiningLaunchRefusal> {
  const launch = launchMiningOperation(launchInput(state, at, trip, rules))
  return launch.ok
    ? {
        ok: true,
        state: moveAsteroidUnits(
          withMiningOperation(state, launch.transition.operation),
          launch.transition,
          at,
        ),
      }
    : launch
}

export interface MiningTripOrder extends WaitingTrip {
  /** The player asked to queue the trip, so a refusal names what the queue needs. */
  readonly queue: boolean
}

/**
 * Launches a rig or, for a VIP whose rigs are all out, puts the trip in the queue. The asteroid
 * must be a valid target now; the storage and the power are checked at the launch. A trip may wait
 * for an asteroid that a rig of the station is still on, but only one.
 */
export function orderMiningTrip(
  state: StationState,
  at: number,
  { queue, ...trip }: MiningTripOrder,
  rules: StationRules,
): MiningTripResult<MiningLaunchRefusal | { readonly code: 'vip_required' }> {
  const launch = launchMiningTrip(state, at, trip, rules)
  if (launch.ok || launch.refusal.code !== 'no_available_mining_rig') {
    return launch
  }
  const input = launchInput(state, at, trip, rules)
  if (input.rigSlots === 0) {
    return launch
  }
  if (!isVip(state, at)) {
    return queue ? { ok: false, refusal: { code: 'vip_required' } } : launch
  }
  if (state.waitingTrips.length >= waitingTripLimit(state, rules)) {
    return launch
  }
  const withFreeRig = launchMiningOperation({
    ...input,
    activeOperations: 0,
    stationRigAtAsteroid: state.waitingTrips.some(
      ({ asteroidId }) => asteroidId === trip.asteroidId,
    ),
    stationOverCapacity: false,
    launchUnderpowered: false,
  })
  return withFreeRig.ok
    ? { ok: true, state: { ...state, waitingTrips: [...state.waitingTrips, trip] } }
    : withFreeRig
}

/** The trips that may wait at once: some for each rig. 0 without docks. */
export function waitingTripLimit(state: StationState, rules: StationRules): number {
  return rigSlots(state, rules) * rules.queue.waitingTripsPerRig
}

export function rigSlots(state: StationState, rules: StationRules): number {
  const { docks } = rules.mining
  return docks === null ? 0 : (miningDocksCapacity(state, docks)?.rigSlots ?? 0)
}

/** `null` when no such trip waits, which is also the answer once it started. */
export function cancelWaitingTrip(state: StationState, tripId: string): StationState | null {
  const waitingTrips = state.waitingTrips.filter((trip) => trip.id !== tripId)
  return waitingTrips.length === state.waitingTrips.length ? null : { ...state, waitingTrips }
}
