import type { MapElement, MapElementRef, MapSnapshot } from '../../types/app'

/**
 * The selectable elements of a map snapshot, in drawing order: the stations, then the hubs, then
 * the asteroids, so an asteroid is drawn above a station or hub at the same place.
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
 * The selection to keep after the map is loaded again: the same element while the new snapshot
 * still holds it, otherwise none.
 *
 * @param selection The selection before the reload, or `null`.
 * @param snapshot The new map snapshot.
 * @returns The selection, or `null` when its element is no longer on the map.
 */
export function selectionOnMap(
  selection: MapElementRef | null,
  snapshot: Pick<MapSnapshot, 'stations' | 'hubs' | 'asteroids'>,
): MapElementRef | null {
  if (selection === null) {
    return null
  }
  const elements = {
    station: snapshot.stations,
    hub: snapshot.hubs,
    asteroid: snapshot.asteroids,
  }[selection.type]
  return elements.some((element) => element.id === selection.id) ? selection : null
}
