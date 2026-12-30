import type { MarketTrip } from '../../features/market/marketModels'
import type { ActiveMiningOperationRow, MapAsteroid } from '../../types/app'

/** What the map shows of the player's own business. */
export type MapView = {
  operations: readonly ActiveMiningOperationRow[]
  asteroids: readonly MapAsteroid[]
  /** `null` while they load. */
  trips: readonly MarketTrip[] | null
}

/** What happened between two snapshots of a map that stays open. */
export type MapChanges = {
  launchedRigs: ActiveMiningOperationRow[]
  /** Rigs that began to mine. */
  arrivedRigs: ActiveMiningOperationRow[]
  hasRigReturned: boolean
  launchedTrips: MarketTrip[]
  scanned: MapAsteroid[]
  /** They left the map. */
  gone: MapAsteroid[]
}

/** What happened longer ago is old news: the computer was asleep, or the tab was frozen. */
const NEWS_MS = 60_000

function isNews(atMs: number, nowMs: number): boolean {
  return nowMs - atMs < NEWS_MS
}

export function mapChanges(previous: MapView, next: MapView, nowMs: number): MapChanges {
  const operationBefore = new Map(previous.operations.map((row) => [row.id, row]))
  const operationIds = new Set(next.operations.map(({ id }) => id))
  const asteroidBefore = new Map(previous.asteroids.map((asteroid) => [asteroid.id, asteroid]))
  const asteroidIds = new Set(next.asteroids.map(({ id }) => id))
  const tripsBefore = previous.trips
  const tripIds = new Set(tripsBefore?.map(({ id }) => id))
  return {
    launchedRigs: next.operations.filter(
      ({ id, status, startedAt }) =>
        status === 'flying_to_destination' &&
        !operationBefore.has(id) &&
        isNews(Date.parse(startedAt), nowMs),
    ),
    arrivedRigs: next.operations.filter(
      ({ id, status, phaseStartedAt }) =>
        status === 'mining' &&
        operationBefore.get(id)?.status === 'flying_to_destination' &&
        isNews(Date.parse(phaseStartedAt), nowMs),
    ),
    hasRigReturned: previous.operations.some(
      ({ id, status, phaseFinishAt }) =>
        !operationIds.has(id) &&
        status === 'returning' &&
        phaseFinishAt !== null &&
        isNews(Date.parse(phaseFinishAt), nowMs),
    ),
    launchedTrips:
      tripsBefore === null || next.trips === null
        ? []
        : next.trips.filter(
            ({ id, launchedAtMs }) => !tripIds.has(id) && isNews(launchedAtMs, nowMs),
          ),
    scanned: next.asteroids.filter(({ id, scannedAt }) => {
      const before = asteroidBefore.get(id)
      return before !== undefined && scannedAt !== undefined && scannedAt !== before.scannedAt
    }),
    gone: previous.asteroids.filter(({ id }) => !asteroidIds.has(id)),
  }
}

/** The freighters that reached their destination or home after `fromMs` and until `toMs`. */
export function tripArrivals(
  trips: readonly MarketTrip[],
  fromMs: number,
  toMs: number,
): { atDestination: MarketTrip[]; atHome: MarketTrip[] } {
  const isNow = (atMs: number) => atMs > fromMs && atMs <= toMs
  return {
    atDestination: trips.filter(({ arriveAtMs }) => isNow(arriveAtMs)),
    atHome: trips.filter(({ returnAtMs }) => isNow(returnAtMs)),
  }
}
