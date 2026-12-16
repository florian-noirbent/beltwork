import { cyclerPosition } from '@beltwork/domain'
import type {
  MapCycler,
  MapElement,
  MapElementRef,
  MapSnapshot,
  PlacedMapCycler,
} from '../../types/app'

/**
 * The selectable elements of a map snapshot that stand still, in drawing order: the stations, then
 * the hubs, then the asteroids, so an asteroid is drawn above a station or hub at the same place.
 * The cycler moves, so the map page places it at its own clock (`placeCycler`) and adds it last
 * (`withPlacedCycler`).
 *
 * @param snapshot The map snapshot.
 * @returns One element per station, hub and asteroid.
 */
export function toMapElements(
  snapshot: Pick<MapSnapshot, 'stations' | 'hubs' | 'asteroids'>,
): MapElement[] {
  return [
    ...snapshot.stations.map((data): MapElement => ({ type: 'station', data })),
    ...snapshot.hubs.map((data): MapElement => ({ type: 'hub', data })),
    ...snapshot.asteroids.map((data): MapElement => ({ type: 'asteroid', data })),
  ]
}

/**
 * Where the cycler is at an instant: `cyclerPosition` of `@beltwork/domain` (ADR-0011, section 2),
 * the function every reader of the cycler uses, at the instant in whole milliseconds.
 *
 * @param cycler The cycler of the map.
 * @param nowMs The instant, epoch milliseconds.
 * @returns The cycler with its position, or `null` outside its week: before `opensAtMs`, and from
 *   `closesAtMs` on, when it has left the map.
 */
export function placeCycler(cycler: MapCycler, nowMs: number): PlacedMapCycler | null {
  const instant = Math.floor(nowMs)
  if (instant < cycler.opensAtMs || instant >= cycler.closesAtMs) {
    return null
  }
  const position = cyclerPosition(
    cycler.path,
    { opensAt: cycler.opensAtMs, closesAt: cycler.closesAtMs },
    instant,
  )
  return { ...cycler, x: position.x, y: position.y }
}

/**
 * The elements of the map with the placed cycler, drawn last and so above the rest.
 *
 * @param elements The elements that stand still (`toMapElements`).
 * @param cycler The cycler placed at the instant drawn (`placeCycler`), or `null` when the map has
 *   none at that instant.
 * @returns The elements, then the cycler when there is one.
 */
export function withPlacedCycler(
  elements: readonly MapElement[],
  cycler: PlacedMapCycler | null,
): MapElement[] {
  return cycler === null ? [...elements] : [...elements, { type: 'cycler', data: cycler }]
}

/**
 * The element a reference names among the elements of the map, or `null`.
 *
 * @param elements The elements of the map.
 * @param ref The reference, or `null`.
 * @returns The element of that type and id, or `null` when the map holds none.
 */
export function findMapElement(
  elements: readonly MapElement[],
  ref: MapElementRef | null,
): MapElement | null {
  if (ref === null) {
    return null
  }
  return elements.find((element) => element.type === ref.type && element.data.id === ref.id) ?? null
}

/**
 * The selection to keep after the map is loaded again: the same element while the new snapshot
 * still holds it, otherwise none. The cycler is kept while the snapshot holds the cycler of the
 * same week.
 *
 * @param selection The selection before the reload, or `null`.
 * @param snapshot The new map snapshot.
 * @returns The selection, or `null` when its element is no longer on the map.
 */
export function selectionOnMap(
  selection: MapElementRef | null,
  snapshot: Pick<MapSnapshot, 'stations' | 'hubs' | 'asteroids' | 'cycler'>,
): MapElementRef | null {
  if (selection === null) {
    return null
  }
  const elements = {
    station: snapshot.stations,
    hub: snapshot.hubs,
    asteroid: snapshot.asteroids,
    cycler: snapshot.cycler === null ? [] : [snapshot.cycler],
  }[selection.type]
  return elements.some((element) => element.id === selection.id) ? selection : null
}
