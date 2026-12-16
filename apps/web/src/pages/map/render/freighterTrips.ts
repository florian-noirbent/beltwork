import type { MarketTrip } from '../../../features/market/marketModels'
import type { MapCoordinates } from '../../../types/app'
import { drawCraftOnRoute, type CameraState, type CraftColors } from './mapCanvas'

/**
 * The freighters of the player's trips on the map, drawn like the mining rigs: a dashed line from
 * the station to the trip's destination and a dot where the freighter is. The destination of a
 * trip to a hub is the hub; that of a delivery trip is the point where the freighter meets the
 * Aldrin Cycler, fixed at commit (ADR-0011, section 7), so the freighter flies to that point and
 * back while the cycler moves on. The position is computed in the browser from the trip's times, so
 * it moves between two polls of the market feed.
 */

/** The colours of a freighter on a trip to a hub: violet, apart from the blue of the rigs. */
const HUB_TRIP_COLORS: CraftColors = {
  route: 'rgba(196, 181, 253, 0.82)',
  craft: 'rgba(196, 181, 253, 0.95)',
}

/** The colours of a freighter on a delivery trip: the amber of the cycler (`CYCLER_COLOR`). */
const DELIVERY_TRIP_COLORS: CraftColors = {
  route: 'rgba(245, 158, 11, 0.82)',
  craft: 'rgba(245, 158, 11, 0.95)',
}

/** Where a freighter is on its trip: on which leg, and how far along it, from 0 to 1. */
export type FreighterLeg = {
  leg: 'outbound' | 'returning'
  progress: number
}

/**
 * Where the freighter of a trip is at an instant. It flies out from `launchedAtMs` to
 * `arriveAtMs` and back from then to `returnAtMs`, at a steady speed on each leg (the speed of
 * the Trade Dock's freighter, so both legs last as long).
 *
 * @param trip The trip, with its times in epoch milliseconds.
 * @param nowMs The instant.
 * @returns The leg and the progress along it, or `null` once the freighter is home (or for a
 *   trip the API reports completed).
 */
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

/**
 * How far along a leg an instant lies, clamped to `[0, 1]`. A leg of no length is done.
 */
function legProgress(startMs: number, endMs: number, nowMs: number): number {
  if (endMs <= startMs) {
    return 1
  }
  return Math.min(1, Math.max(0, (nowMs - startMs) / (endMs - startMs)))
}

/**
 * Where the freighter of a trip is on the map at an instant, between the station and the trip's
 * destination.
 *
 * @param station The player's station.
 * @param destination The hub of the trip, or the meeting point of a delivery trip.
 * @param leg Where the freighter is on its trip (`freighterLeg`).
 * @returns The map position of the freighter.
 */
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

/**
 * Where a trip goes on the map: the hub of a trip to a hub, or the stored meeting point of a
 * delivery trip.
 *
 * @param trip The trip.
 * @param hubById The hubs of the map by id.
 * @returns The destination, or `null` for a trip to a hub the map does not hold.
 */
export function tripDestination(
  trip: MarketTrip,
  hubById: ReadonlyMap<string, MapCoordinates>,
): MapCoordinates | null {
  return trip.destination === 'cycler' ? trip.meetingPoint : (hubById.get(trip.hubId) ?? null)
}

/**
 * Whether a trip of the player is not completed, as the market feed last reported, so the map
 * moves its freighter on a timer. A freighter home since the last poll keeps the timer running
 * until the next poll, and is not drawn (`freighterLeg`).
 *
 * @param trips The player's trips, to hubs and to the cycler.
 * @returns `true` when a trip is outbound or returning.
 */
export function hasActiveFreighterTrip(trips: readonly MarketTrip[]): boolean {
  return trips.some((trip) => trip.phase !== 'completed')
}

type FreighterOverlayInput = {
  playerStation: MapCoordinates | null
  trips: readonly MarketTrip[]
  hubById: ReadonlyMap<string, MapCoordinates>
  nowMs: number
}

/**
 * Draws the freighters of the player's trips that are away at `nowMs`: those of trips to a hub in
 * violet, those of delivery trips in amber. A trip to a hub the map does not hold (outside a loaded
 * area, or no longer in the config) is not drawn.
 *
 * @param context The 2D context of the map canvas.
 * @param camera The camera of the map.
 * @param input The player's station, the trips, the hubs of the map by id and the instant.
 */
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
      trip.destination === 'cycler' ? DELIVERY_TRIP_COLORS : HUB_TRIP_COLORS,
    )
  }
}
