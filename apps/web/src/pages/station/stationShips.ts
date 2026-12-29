import type { MarketTrip } from '../../features/market/marketModels'
import type { ActiveMiningOperationRow } from '../../types/app'

/**
 * The ships at the station's two berths: the mining rigs use the left one and the freighters the
 * right one, at the times of the player's own trips. A service shuttle, which stands for nothing in
 * the game, calls about once a minute at a berth that no trip needs.
 */

export type BerthSide = 'left' | 'right'

export type ShipKind = 'rig' | 'freighter' | 'shuttle'

export type BerthVisit = {
  berth: BerthSide
  ship: ShipKind
  state: 'arriving' | 'docked' | 'departing'
  /** How far along its line the ship is from the berth, in grid units: negative before it. */
  distance: number
  /** From 0 to 1. */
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
  /** Freighters of the station's Trade Dock, away or not. */
  freighterCapacity: number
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

/** `remainingMs` before the ship touches the berth. */
function arrival(remainingMs: number): Movement {
  const share = Math.min(1, Math.max(0, remainingMs / ARRIVAL_MS))
  return {
    state: 'arriving',
    distance: -FAR_UNITS * share ** 3,
    thrust: 0.55 * share,
    opacity: Math.min(1, (ARRIVAL_MS - remainingMs) / FADE_MS),
  }
}

/** `elapsedMs` after the ship left the berth. */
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

/** In epoch milliseconds. */
type BerthTimes = { departures: number[]; arrivals: number[] }

/**
 * The ship that leaves or arrives now, else one that stands there while the station has a ship at
 * home. The ship at home fades before another needs the berth, so two are never drawn over each
 * other.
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

function isNeededBetween(times: BerthTimes, fromMs: number, toMs: number): boolean {
  return (
    times.departures.some((at) => at < toMs && at + DEPARTURE_MS > fromMs) ||
    times.arrivals.some((at) => at - ARRIVAL_MS < toMs && at > fromMs)
  )
}

/** The rigs that are home, which the player can send out. */
export function waitingRigCount({
  miningOperations,
  miningRigCapacity,
}: Pick<StationTraffic, 'miningOperations' | 'miningRigCapacity'>): number {
  return Math.max(0, miningRigCapacity - miningOperations.length)
}

/** The freighters that are home. By the clock, so a freighter is free as soon as it docks. */
export function freeFreighterCount(
  { trips, freighterCapacity }: Pick<StationTraffic, 'trips' | 'freighterCapacity'>,
  nowMs: number,
): number {
  return Math.max(0, freighterCapacity - trips.filter((trip) => trip.returnAtMs > nowMs).length)
}

/** At most one ship for each berth. */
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

  const isRigHome = waitingRigCount(traffic) > 0
  const isFreighterHome = freeFreighterCount(traffic, nowMs) > 0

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
