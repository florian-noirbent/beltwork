import type { MarketTrip } from '../../features/market/marketModels'
import type { ActiveMiningOperationRow } from '../../types/app'

/**
 * Which ship stands at, comes to or leaves each of the station's two berths at an instant. The
 * mining rigs use the left berth and the Trade Dock's freighters the right one, at the times of the
 * player's own trips. A service shuttle, which stands for nothing in the game, calls about once a
 * minute at a berth that no trip needs, so a quiet station still has some traffic.
 */

export type BerthSide = 'left' | 'right'

export type ShipKind = 'rig' | 'freighter' | 'shuttle'

export type BerthVisit = {
  berth: BerthSide
  ship: ShipKind
  state: 'arriving' | 'docked' | 'departing'
  /** How far along its line the ship is from the berth, in grid units: negative before it. */
  distance: number
  /** Engine power, from 0 to 1. */
  thrust: number
  opacity: number
}

export type StationTraffic = {
  miningOperations: ReadonlyArray<
    Pick<ActiveMiningOperationRow, 'status' | 'phaseStartedAt' | 'phaseFinishAt'>
  >
  /** Rigs of the station's mining docks, away or not. */
  miningRigCapacity: number
  trips: ReadonlyArray<Pick<MarketTrip, 'launchedAtMs' | 'returnAtMs'>>
  hasTradeDock: boolean
}

export const ARRIVAL_MS = 7000
export const DEPARTURE_MS = 6000
const FADE_MS = 900
/** How far away a ship appears and disappears, in grid units. */
const FAR_UNITS = 24

const SHUTTLE_PERIOD_MS = 60_000
const SHUTTLE_STAY_MS = 9000
const SHUTTLE_VISIT_MS = ARRIVAL_MS + SHUTTLE_STAY_MS + DEPARTURE_MS

type Movement = Pick<BerthVisit, 'state' | 'distance' | 'thrust' | 'opacity'>

/** The approach, `remainingMs` before the ship touches the berth. */
function arrival(remainingMs: number): Movement {
  const share = Math.min(1, Math.max(0, remainingMs / ARRIVAL_MS))
  return {
    state: 'arriving',
    distance: -FAR_UNITS * share ** 3,
    thrust: 0.55 * share,
    opacity: Math.min(1, (ARRIVAL_MS - remainingMs) / FADE_MS),
  }
}

/** The departure, `elapsedMs` after the ship left the berth. */
function departure(elapsedMs: number): Movement {
  const share = Math.min(1, Math.max(0, elapsedMs / DEPARTURE_MS))
  return {
    state: 'departing',
    distance: FAR_UNITS * 1.2 * share ** 3,
    thrust: Math.min(1, 0.15 + share * 2.2),
    opacity: Math.min(1, (DEPARTURE_MS - elapsedMs) / FADE_MS),
  }
}

const DOCKED: Movement = { state: 'docked', distance: 0, thrust: 0, opacity: 1 }

/** When ships leave a berth and come home to it, in epoch milliseconds. */
type BerthTimes = { departures: number[]; arrivals: number[] }

/**
 * The ship of a berth's own trips: the one that leaves or arrives now, else one that stands there
 * while the station has a ship at home. The ship at home fades before another needs the berth and
 * after one left it, so two are never drawn over each other.
 */
function tripMovement(
  { departures, arrivals }: BerthTimes,
  hasShipAtHome: boolean,
  nowMs: number,
): Movement | null {
  const lastDeparture = Math.max(...departures.filter((at) => at <= nowMs))
  if (nowMs - lastDeparture < DEPARTURE_MS) {
    return departure(nowMs - lastDeparture)
  }
  const nextArrival = Math.min(...arrivals.filter((at) => at > nowMs))
  if (nextArrival - nowMs < ARRIVAL_MS) {
    return arrival(nextArrival - nowMs)
  }
  if (!hasShipAtHome) {
    return null
  }
  const opacity = Math.min(
    1,
    (nowMs - lastDeparture - DEPARTURE_MS) / FADE_MS,
    (nextArrival - nowMs - ARRIVAL_MS) / FADE_MS,
  )
  return { ...DOCKED, opacity: Math.max(0, opacity) }
}

function shuttleMovement(nowMs: number): Movement | null {
  const elapsed = nowMs % SHUTTLE_PERIOD_MS
  if (elapsed < ARRIVAL_MS) {
    return arrival(ARRIVAL_MS - elapsed)
  }
  if (elapsed < ARRIVAL_MS + SHUTTLE_STAY_MS) {
    return DOCKED
  }
  return elapsed < SHUTTLE_VISIT_MS ? departure(elapsed - ARRIVAL_MS - SHUTTLE_STAY_MS) : null
}

/** Whether a trip needs the berth at any time from `fromMs` to `toMs`. */
function isNeededBetween(times: BerthTimes, fromMs: number, toMs: number): boolean {
  return (
    times.departures.some((at) => at < toMs && at + DEPARTURE_MS > fromMs) ||
    times.arrivals.some((at) => at - ARRIVAL_MS < toMs && at > fromMs)
  )
}

/**
 * @param traffic The station's rigs and trips.
 * @param nowMs The instant, in epoch milliseconds.
 * @returns At most one ship for each berth.
 */
export function berthVisits(traffic: StationTraffic, nowMs: number): BerthVisit[] {
  const rigTimes: BerthTimes = { departures: [], arrivals: [] }
  for (const operation of traffic.miningOperations) {
    if (operation.status === 'flying_to_destination') {
      rigTimes.departures.push(Date.parse(operation.phaseStartedAt))
    } else if (operation.status === 'returning' && operation.phaseFinishAt !== null) {
      rigTimes.arrivals.push(Date.parse(operation.phaseFinishAt))
    }
  }
  const freighterTimes: BerthTimes = {
    departures: traffic.trips.map((trip) => trip.launchedAtMs),
    arrivals: traffic.trips.map((trip) => trip.returnAtMs),
  }

  const isRigHome = traffic.miningRigCapacity > traffic.miningOperations.length
  const isFreighterHome =
    traffic.hasTradeDock && !traffic.trips.some((trip) => trip.returnAtMs > nowMs)

  const visits: BerthVisit[] = []
  const rig = tripMovement(rigTimes, isRigHome, nowMs)
  if (rig) {
    visits.push({ berth: 'left', ship: 'rig', ...rig })
  }
  const freighter = tripMovement(freighterTimes, isFreighterHome, nowMs)
  if (freighter) {
    visits.push({ berth: 'right', ship: 'freighter', ...freighter })
  }

  const shuttle = shuttleMovement(nowMs)
  if (shuttle) {
    // Judged for the whole call, so a trip due before the shuttle leaves keeps it away from the
    // start instead of making it vanish at the berth.
    const callStartMs = nowMs - (nowMs % SHUTTLE_PERIOD_MS)
    const callEndMs = callStartMs + SHUTTLE_VISIT_MS
    const freeBerth =
      !freighter && !isNeededBetween(freighterTimes, callStartMs, callEndMs)
        ? 'right'
        : !rig && !isNeededBetween(rigTimes, callStartMs, callEndMs)
          ? 'left'
          : null
    if (freeBerth) {
      visits.push({ berth: freeBerth, ship: 'shuttle', ...shuttle })
    }
  }
  return visits
}
