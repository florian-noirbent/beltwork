import type { MarketTrip } from '../../../features/market/marketModels'
import type { MapCoordinates } from '../../../types/app'
import { drawCraftOnRoute, type CameraState, type CraftColors } from './mapCanvas'

/**
 * The freighters of the player's trips, drawn like the mining rigs. A delivery trip flies to the
 * point where it meets the cycler, fixed at commit (ADR-0011, section 7), and back while the cycler
 * moves on. A help trip flies to where the other station was at commit.
 */

const HUB_TRIP_COLORS: CraftColors = {
  route: 'rgba(196, 181, 253, 0.82)',
  craft: 'rgba(196, 181, 253, 0.95)',
}

/** The amber of the cycler (`CYCLER_COLOR`). */
const DELIVERY_TRIP_COLORS: CraftColors = {
  route: 'rgba(245, 158, 11, 0.82)',
  craft: 'rgba(245, 158, 11, 0.95)',
}

/** The green of a station that waits for help. */
const HELP_TRIP_COLORS: CraftColors = {
  route: 'rgba(84, 227, 154, 0.7)',
  craft: 'rgba(84, 227, 154, 0.95)',
}

const TRIP_COLORS: Readonly<Record<MarketTrip['destination'], CraftColors>> = {
  hub: HUB_TRIP_COLORS,
  cycler: DELIVERY_TRIP_COLORS,
  station: HELP_TRIP_COLORS,
}

/** `progress` runs from 0 to 1. */
type FreighterLeg = {
  leg: 'outbound' | 'returning'
  progress: number
}

/** `null` when the freighter is not away. Both legs last as long. */
export function freighterLeg(
  trip: Pick<MarketTrip, 'phase' | 'launchedAtMs' | 'arriveAtMs' | 'returnAtMs'>,
  nowMs: number,
): FreighterLeg | null {
  if (trip.phase === 'completed' || nowMs >= trip.returnAtMs) {
    return null
  }
  if (nowMs < trip.arriveAtMs) {
    return { leg: 'outbound', progress: legProgress(trip.launchedAtMs, trip.arriveAtMs, nowMs) }
  }
  return { leg: 'returning', progress: legProgress(trip.arriveAtMs, trip.returnAtMs, nowMs) }
}

/** Clamped to `[0, 1]`. A leg of no length is done. */
function legProgress(startMs: number, endMs: number, nowMs: number): number {
  if (endMs <= startMs) {
    return 1
  }
  return Math.min(1, Math.max(0, (nowMs - startMs) / (endMs - startMs)))
}

export function freighterPosition(
  station: MapCoordinates,
  destination: MapCoordinates,
  leg: FreighterLeg,
): MapCoordinates {
  const towardDestination = leg.leg === 'outbound' ? leg.progress : 1 - leg.progress
  return {
    x: station.x + (destination.x - station.x) * towardDestination,
    y: station.y + (destination.y - station.y) * towardDestination,
  }
}

export function tripDestination(
  trip: MarketTrip,
  hubById: ReadonlyMap<string, MapCoordinates>,
): MapCoordinates | null {
  return trip.destination === 'hub' ? (hubById.get(trip.hubId) ?? null) : trip.meetingPoint
}

/** A freighter home since the last load keeps the timer running until the next one. */
export function hasActiveFreighterTrip(trips: readonly MarketTrip[]): boolean {
  return trips.some((trip) => trip.phase !== 'completed')
}

type FreighterOverlayInput = {
  playerStation: MapCoordinates | null
  trips: readonly MarketTrip[]
  hubById: ReadonlyMap<string, MapCoordinates>
  nowMs: number
}

/** A trip to a hub the map does not hold is not drawn. */
export function drawFreighterTripOverlays(
  context: CanvasRenderingContext2D,
  camera: CameraState,
  input: FreighterOverlayInput,
) {
  const station = input.playerStation
  if (station === null) {
    return
  }
  const toScreen = (point: MapCoordinates) => ({
    x: point.x * camera.scale + camera.offsetX,
    y: point.y * camera.scale + camera.offsetY,
  })

  for (const trip of input.trips) {
    const destination = tripDestination(trip, input.hubById)
    const leg = freighterLeg(trip, input.nowMs)
    if (destination === null || leg === null) {
      continue
    }
    drawCraftOnRoute(
      context,
      toScreen(station),
      toScreen(destination),
      toScreen(freighterPosition(station, destination, leg)),
      TRIP_COLORS[trip.destination],
    )
  }
}
