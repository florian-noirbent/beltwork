import type { MarketTrip } from '../../../features/market/marketModels'
import type { MapCoordinates } from '../../../types/app'
import { drawCraftOnRoute, type CameraState, type CraftColors } from './mapCanvas'

/**
 * The freighters of the player's trips to the hubs on the map, drawn like the mining rigs: a
 * dashed line from the station to the hub and a dot where the freighter is. The position is
 * computed in the browser from the trip's times, so it moves between two polls of the market feed.
 * A delivery trip to the Aldrin Cycler is not drawn here: its meeting point is on the cycler's
 * path, which the map does not show yet (roadmap item `P7-11`).
 */

/** The colours of a freighter: violet, apart from the blue of the rigs. */
const FREIGHTER_COLORS: CraftColors = {
  route: 'rgba(196, 181, 253, 0.82)',
  craft: 'rgba(196, 181, 253, 0.95)',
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
 * Where the freighter of a trip is on the map at an instant, between the station and the hub.
 *
 * @param station The player's station.
 * @param hub The hub of the trip.
 * @param leg Where the freighter is on its trip (`freighterLeg`).
 * @returns The map position of the freighter.
 */
export function freighterPosition(
  station: MapCoordinates,
  hub: MapCoordinates,
  leg: FreighterLeg,
): MapCoordinates {
  const towardHub = leg.leg === 'outbound' ? leg.progress : 1 - leg.progress
  return {
    x: station.x + (hub.x - station.x) * towardHub,
    y: station.y + (hub.y - station.y) * towardHub,
  }
}

/**
 * Whether a trip of the player to a hub is not completed, as the market feed last reported, so the
 * map moves its freighter on a timer. A freighter home since the last poll keeps the timer running
 * until the next poll, and is not drawn (`freighterLeg`).
 *
 * @param trips The player's trips.
 * @returns `true` when a trip to a hub is outbound or returning.
 */
export function hasActiveHubTrip(trips: readonly MarketTrip[]): boolean {
  return trips.some((trip) => trip.destination === 'hub' && trip.phase !== 'completed')
}

type FreighterOverlayInput = {
  playerStation: MapCoordinates | null
  trips: readonly MarketTrip[]
  hubById: ReadonlyMap<string, MapCoordinates>
  nowMs: number
}

/**
 * Draws the freighters of the player's trips to the hubs that are away at `nowMs`. A trip to a hub
 * the map does not hold (outside a loaded area, or no longer in the config) is not drawn.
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
    if (trip.destination !== 'hub') {
      continue
    }
    const hub = input.hubById.get(trip.hubId)
    const leg = freighterLeg(trip, input.nowMs)
    if (hub === undefined || leg === null) {
      continue
    }
    drawCraftOnRoute(
      context,
      toScreen(station),
      toScreen(hub),
      toScreen(freighterPosition(station, hub, leg)),
      FREIGHTER_COLORS,
    )
  }
}
