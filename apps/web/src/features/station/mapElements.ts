import { cyclerPosition } from '@beltwork/domain'
import type {
  MapCycler,
  MapElement,
  MapElementRef,
  MapSnapshot,
  PlacedMapCycler,
} from '../../types/app'

/**
 * In drawing order, so an asteroid is drawn above a station or hub at the same place. The cycler
 * moves, so the map page places it and adds it last.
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

/** At the instant in whole milliseconds (ADR-0011, section 2). */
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

/** Drawn last and so above the rest. */
export function withPlacedCycler(
  elements: readonly MapElement[],
  cycler: PlacedMapCycler | null,
): MapElement[] {
  return cycler === null ? [...elements] : [...elements, { type: 'cycler', data: cycler }]
}

export function findMapElement(
  elements: readonly MapElement[],
  ref: MapElementRef | null,
): MapElement | null {
  if (ref === null) {
    return null
  }
  return elements.find((element) => element.type === ref.type && element.data.id === ref.id) ?? null
}

/** The same element while the new snapshot still holds it, otherwise none. */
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
