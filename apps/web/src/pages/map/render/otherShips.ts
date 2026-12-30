import { driftAt } from '@beltwork/domain'
import type { MapAsteroidCourse, MapCoordinates, MapShip, MapSnapshot } from '../../../types/app'
import type { CanvasSize } from '../../render/useCanvasCamera'
import { rigTarget } from './asteroidDrift'
import { asteroidIconSize } from './asteroidSize'
import type { CameraState } from './mapCanvas'

/**
 * The other players' rigs and freighters on their routes, smaller and dimmer than the player's own, so
 * that these stand out among hundreds.
 */

type ShipKind = 'rig' | 'freighter' | 'delivery'

type PlacedShip = MapCoordinates & {
  kind: ShipKind
  /** The direction of flight, of length 1. A rig at its asteroid keeps the one it came in with. */
  heading: MapCoordinates
  isAtDestination: boolean
  /** From the station to the destination, whichever way the ship flies. */
  route: { from: MapCoordinates; to: MapCoordinates }
}

type ShipPlaces = Pick<MapSnapshot, 'worldBounds'> & {
  stationById: ReadonlyMap<string, MapCoordinates>
  hubById: ReadonlyMap<string, MapCoordinates>
  asteroidById: ReadonlyMap<string, MapAsteroidCourse>
}

/** With the stations where they are now. */
export type ShipMap = Pick<MapSnapshot, 'hubs' | 'asteroids' | 'worldBounds'> & {
  stations: readonly (MapCoordinates & { id: string })[]
}

export function indexShipPlaces({ stations, hubs, asteroids, worldBounds }: ShipMap): ShipPlaces {
  return {
    worldBounds,
    stationById: new Map(stations.map((station) => [station.id, station])),
    hubById: new Map(hubs.map((hub) => [hub.id, hub])),
    asteroidById: new Map(asteroids.map((asteroid) => [asteroid.id, asteroid])),
  }
}

/**
 * How far the ship is from its station, from 0 to 1 at its destination, or `null` once it is home.
 * It is bound by both flights: the time flown since the launch and the time left to fly home. So a
 * rig that was recalled on its way out turns where the two meet.
 */
export function shipProgress(
  ship: Pick<MapShip, 'launchedAtMs' | 'homeAtMs' | 'outboundMs' | 'returnMs'>,
  nowMs: number,
): { fromStation: number; leg: 'outbound' | 'at_destination' | 'returning' } | null {
  if (nowMs >= ship.homeAtMs) {
    return null
  }
  const out = Math.max(0, nowMs - ship.launchedAtMs) / Math.max(1, ship.outboundMs)
  const home = (ship.homeAtMs - nowMs) / Math.max(1, ship.returnMs)
  if (out >= 1 && home >= 1) {
    return { fromStation: 1, leg: 'at_destination' }
  }
  return out < home
    ? { fromStation: out, leg: 'outbound' }
    : { fromStation: home, leg: 'returning' }
}

function shipDestination(
  { destination, launchedAtMs }: MapShip,
  places: ShipPlaces,
  nowMs: number,
): MapCoordinates | null {
  switch (destination.kind) {
    case 'hub':
      return places.hubById.get(destination.hubId) ?? null
    case 'meeting_point':
      return destination.point
    case 'asteroid': {
      const asteroid = places.asteroidById.get(destination.asteroidId)
      if (asteroid === undefined) {
        return null
      }
      const { drift, positionedAtMs } = asteroid
      const position = driftAt(asteroid, drift, nowMs - positionedAtMs, places.worldBounds)
      return rigTarget({ ...position, drift }, launchedAtMs, nowMs, places.worldBounds)
    }
  }
}

const KIND_BY_DESTINATION: Record<MapShip['destination']['kind'], ShipKind> = {
  asteroid: 'rig',
  hub: 'freighter',
  meeting_point: 'delivery',
}

/** Leaves out a ship that is home and one whose station or destination the map does not hold. */
export function placeShips(
  ships: readonly MapShip[],
  places: ShipPlaces,
  nowMs: number,
): PlacedShip[] {
  return ships.flatMap((ship) => {
    const progress = shipProgress(ship, nowMs)
    const station = places.stationById.get(ship.stationId)
    const destination = shipDestination(ship, places, nowMs)
    if (progress === null || station === undefined || destination === null) {
      return []
    }
    const way = { x: destination.x - station.x, y: destination.y - station.y }
    const length = Math.hypot(way.x, way.y)
    const sign = progress.leg === 'returning' ? -1 : 1
    return [
      {
        kind: KIND_BY_DESTINATION[ship.destination.kind],
        x: station.x + way.x * progress.fromStation,
        y: station.y + way.y * progress.fromStation,
        heading:
          length === 0
            ? { x: 0, y: 0 }
            : { x: (way.x / length) * sign, y: (way.y / length) * sign },
        isAtDestination: progress.leg === 'at_destination',
        route: { from: { x: station.x, y: station.y }, to: { x: destination.x, y: destination.y } },
      },
    ]
  })
}

/** The colours of the player's own ships, dimmed by `SHIP_ALPHA`. */
const SHIP_COLORS: Record<ShipKind, string> = {
  rig: 'rgb(129, 231, 237)',
  freighter: 'rgb(196, 181, 253)',
  delivery: 'rgb(245, 158, 11)',
}
/** As the routes of the player's own ships, dimmed by `ROUTE_ALPHA`. */
const ROUTE_COLORS: Record<ShipKind, string> = { ...SHIP_COLORS, rig: 'rgb(110, 168, 255)' }
const ROUTE_ALPHA = 0.2
/** The length of a dash, and of the gap after it. */
const ROUTE_DASH_PX = 6
const SHIP_ALPHA = 0.55
const TRAIL_ALPHA = 0.28
const SHIP_RADIUS_PX = 2
const TRAIL_LENGTH_PX = 12
/** Between the icon of a mined asteroid and the rig, which would be hidden under the icon. */
const PARKED_GAP_PX = 4

/**
 * The part of a line that is in the view, or null: a browser takes long to dash a line that goes far
 * out of view. The start stays on the pattern of the whole line, so the dashes hold still when the
 * camera moves.
 */
function clipToView(
  from: MapCoordinates,
  to: MapCoordinates,
  view: CanvasSize,
): { from: MapCoordinates; to: MapCoordinates } | null {
  const way = { x: to.x - from.x, y: to.y - from.y }
  let start = 0
  let end = 1
  for (const [position, step, size] of [
    [from.x, way.x, view.width],
    [from.y, way.y, view.height],
  ] as const) {
    if (step === 0) {
      if (position < 0 || position > size) {
        return null
      }
      continue
    }
    const atEdges = [-position / step, (size - position) / step]
    start = Math.max(start, Math.min(...atEdges))
    end = Math.min(end, Math.max(...atEdges))
  }
  const length = Math.hypot(way.x, way.y)
  if (start >= end || length === 0) {
    return null
  }
  const pattern = (2 * ROUTE_DASH_PX) / length
  start = Math.floor(start / pattern) * pattern
  const pointAt = (share: number) => ({ x: from.x + way.x * share, y: from.y + way.y * share })
  return { from: pointAt(start), to: pointAt(end) }
}

/** Like the routes of the player's own ships, none for a rig at its asteroid. */
function drawRoutes(
  context: CanvasRenderingContext2D,
  camera: CameraState,
  view: CanvasSize,
  ships: readonly PlacedShip[],
): void {
  const toScreen = (point: MapCoordinates) => ({
    x: point.x * camera.scale + camera.offsetX,
    y: point.y * camera.scale + camera.offsetY,
  })
  context.save()
  context.globalAlpha = ROUTE_ALPHA
  context.lineWidth = 1
  context.setLineDash([ROUTE_DASH_PX, ROUTE_DASH_PX])
  for (const kind of Object.keys(ROUTE_COLORS) as ShipKind[]) {
    const lines = ships
      .filter((ship) => ship.kind === kind && !ship.isAtDestination)
      .flatMap(({ route }) => clipToView(toScreen(route.from), toScreen(route.to), view) ?? [])
    if (lines.length === 0) {
      continue
    }
    context.strokeStyle = ROUTE_COLORS[kind]
    context.beginPath()
    for (const { from, to } of lines) {
      context.moveTo(from.x, from.y)
      context.lineTo(to.x, to.y)
    }
    context.stroke()
  }
  context.restore()
}

/**
 * Each colour is one path for its routes, one for its trails and one for its dots, so the cost barely
 * grows with the number of ships.
 */
export function drawShips(
  context: CanvasRenderingContext2D,
  camera: CameraState,
  view: CanvasSize,
  ships: readonly PlacedShip[],
): void {
  drawRoutes(context, camera, view, ships)

  const parkedPx = asteroidIconSize(camera.scale) / 2 + PARKED_GAP_PX
  const margin = parkedPx + TRAIL_LENGTH_PX
  const onScreen = ships
    .map((ship) => {
      const back = ship.isAtDestination ? parkedPx : 0
      return {
        ...ship,
        x: ship.x * camera.scale + camera.offsetX - ship.heading.x * back,
        y: ship.y * camera.scale + camera.offsetY - ship.heading.y * back,
      }
    })
    .filter(
      ({ x, y }) =>
        x >= -margin && x <= view.width + margin && y >= -margin && y <= view.height + margin,
    )

  context.save()
  context.lineWidth = 1.5
  for (const kind of Object.keys(SHIP_COLORS) as ShipKind[]) {
    const ofKind = onScreen.filter((ship) => ship.kind === kind)
    if (ofKind.length === 0) {
      continue
    }
    context.strokeStyle = SHIP_COLORS[kind]
    context.fillStyle = SHIP_COLORS[kind]

    context.globalAlpha = TRAIL_ALPHA
    context.beginPath()
    for (const { x, y, heading, isAtDestination } of ofKind) {
      if (!isAtDestination) {
        context.moveTo(x - heading.x * TRAIL_LENGTH_PX, y - heading.y * TRAIL_LENGTH_PX)
        context.lineTo(x, y)
      }
    }
    context.stroke()

    context.globalAlpha = SHIP_ALPHA
    context.beginPath()
    for (const { x, y } of ofKind) {
      context.moveTo(x + SHIP_RADIUS_PX, y)
      context.arc(x, y, SHIP_RADIUS_PX, 0, Math.PI * 2)
    }
    context.fill()
  }
  context.restore()
}
