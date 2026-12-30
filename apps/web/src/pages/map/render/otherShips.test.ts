import { describe, expect, it } from 'vitest'
import { createCanvasContextDouble } from '../../../test/fixtures/canvasContext'
import type { MapShip } from '../../../types/app'
import { asteroidIconSize } from './asteroidSize'
import { drawShips, indexShipPlaces, placeShips, shipProgress } from './otherShips'

const HOUR_MS = 3_600_000

/** Out from 0 to 100, at the asteroid until 300, home at 400. */
const RIG = { launchedAtMs: 0, homeAtMs: 400, outboundMs: 100, returnMs: 100 }

describe('shipProgress', () => {
  it('flies out, stays at the asteroid, flies home and is gone', () => {
    expect(shipProgress(RIG, 25)).toEqual({ fromStation: 0.25, leg: 'outbound' })
    expect(shipProgress(RIG, 100)).toEqual({ fromStation: 1, leg: 'at_destination' })
    expect(shipProgress(RIG, 300)).toEqual({ fromStation: 1, leg: 'at_destination' })
    expect(shipProgress(RIG, 375)).toEqual({ fromStation: 0.25, leg: 'returning' })
    expect(shipProgress(RIG, 400)).toBeNull()
  })

  it('turns a rig recalled on its way out where it was recalled', () => {
    // Recalled at 40, so home at 80.
    const recalled = { ...RIG, homeAtMs: 80 }
    expect(shipProgress(recalled, 39)).toEqual({ fromStation: 0.39, leg: 'outbound' })
    expect(shipProgress(recalled, 40)?.fromStation).toBeCloseTo(0.4)
    expect(shipProgress(recalled, 60)).toEqual({ fromStation: 0.2, leg: 'returning' })
  })

  it('follows two legs of different lengths, as from the cycler', () => {
    const delivery = { launchedAtMs: 0, homeAtMs: 300, outboundMs: 100, returnMs: 200 }
    expect(shipProgress(delivery, 50)).toEqual({ fromStation: 0.5, leg: 'outbound' })
    expect(shipProgress(delivery, 200)).toEqual({ fromStation: 0.5, leg: 'returning' })
  })

  it('waits at the station for a browser whose clock is behind', () => {
    expect(shipProgress(RIG, -50)).toEqual({ fromStation: 0, leg: 'outbound' })
  })
})

const places = indexShipPlaces({
  worldBounds: { minX: 0, maxX: 10_000, minY: 0, maxY: 10_000 },
  stations: [{ id: 'station', name: 'Ada', x: 1_000, y: 1_000, tier: 1 }],
  hubs: [{ id: 'hub', name: 'Hub', operator: 'mars', x: 1_000, y: 2_000 }],
  asteroids: [
    {
      id: 'asteroid',
      x: 2_000,
      y: 1_000,
      positionedAtMs: 0,
      drift: { x: 100, y: 0 },
      isScanned: false,
    },
  ],
})

function ship(destination: MapShip['destination'], times: Partial<MapShip> = {}): MapShip {
  return {
    id: 'ship',
    stationId: 'station',
    destination,
    launchedAtMs: 0,
    homeAtMs: 4 * HOUR_MS,
    outboundMs: 2 * HOUR_MS,
    returnMs: 2 * HOUR_MS,
    ...times,
  }
}

describe('placeShips', () => {
  it('places each ship between its station and its destination, with its heading', () => {
    const ships = [
      ship({ kind: 'hub', hubId: 'hub' }),
      ship({ kind: 'meeting_point', point: { x: 0, y: 1_000 } }),
    ]
    expect(placeShips(ships, places, HOUR_MS)).toEqual([
      {
        kind: 'freighter',
        x: 1_000,
        y: 1_500,
        heading: { x: 0, y: 1 },
        isAtDestination: false,
        route: { from: { x: 1_000, y: 1_000 }, to: { x: 1_000, y: 2_000 } },
      },
      {
        kind: 'delivery',
        x: 500,
        y: 1_000,
        heading: { x: -1, y: 0 },
        isAtDestination: false,
        route: { from: { x: 1_000, y: 1_000 }, to: { x: 0, y: 1_000 } },
      },
    ])
    const [returning] = placeShips(ships, places, 3 * HOUR_MS)
    expect(returning).toMatchObject({ y: 1_500 })
    expect(returning?.heading.y).toBe(-1)
  })

  it('follows the drift of the asteroid', () => {
    const rig = ship({ kind: 'asteroid', asteroidId: 'asteroid' }, { homeAtMs: 9 * HOUR_MS })
    expect(placeShips([rig], places, 3 * HOUR_MS)).toEqual([
      {
        kind: 'rig',
        x: 2_300,
        y: 1_000,
        heading: { x: 1, y: 0 },
        isAtDestination: true,
        route: { from: { x: 1_000, y: 1_000 }, to: { x: 2_300, y: 1_000 } },
      },
    ])
  })

  it('leaves out a ship whose station, hub or asteroid the map does not hold', () => {
    const ships = [
      { ...ship({ kind: 'hub', hubId: 'hub' }), stationId: 'unknown' },
      ship({ kind: 'hub', hubId: 'unknown' }),
      ship({ kind: 'asteroid', asteroidId: 'unknown' }),
    ]
    expect(placeShips(ships, places, HOUR_MS)).toEqual([])
  })
})

describe('drawShips', () => {
  const camera = { scale: 1, offsetX: 0, offsetY: 0 }
  const view = { width: 800, height: 600 }
  const route = { from: { x: 50, y: 200 }, to: { x: 300, y: 200 } }

  it('draws a smaller dot than for the own ships, a short trail and a dashed route', () => {
    const { context, spies } = createCanvasContextDouble()
    drawShips(context, camera, view, [
      { kind: 'freighter', x: 100, y: 200, heading: { x: 1, y: 0 }, isAtDestination: false, route },
    ])
    expect(spies.arc.mock.calls).toEqual([[100, 200, 2, 0, Math.PI * 2]])
    // The route first, under the trail.
    expect(spies.moveTo.mock.calls.slice(0, 2)).toEqual([
      [50, 200],
      [88, 200],
    ])
    expect(spies.lineTo.mock.calls).toEqual([
      [300, 200],
      [100, 200],
    ])
    expect(spies.setLineDash.mock.calls).toEqual([[[6, 6]]])
  })

  it('parks a rig at its asteroid beside the icon, with no trail and no route', () => {
    const { context, spies } = createCanvasContextDouble()
    drawShips(context, camera, view, [
      { kind: 'rig', x: 100, y: 200, heading: { x: 1, y: 0 }, isAtDestination: true, route },
    ])
    expect(spies.arc.mock.calls).toEqual([
      [100 - asteroidIconSize(1) / 2 - 4, 200, 2, 0, Math.PI * 2],
    ])
    expect(spies.lineTo).not.toHaveBeenCalled()
  })

  it('strokes the routes, strokes the trails and fills the dots once per kind, whatever the number of ships', () => {
    const { context, spies } = createCanvasContextDouble()
    const ships = Array.from({ length: 300 }, (_, index) => ({
      kind: 'rig' as const,
      x: index,
      y: index,
      heading: { x: 1, y: 0 },
      isAtDestination: false,
      route,
    }))
    drawShips(context, camera, view, ships)
    expect(spies.arc).toHaveBeenCalledTimes(300)
    expect(spies.stroke).toHaveBeenCalledTimes(2)
    expect(spies.fill).toHaveBeenCalledTimes(1)
  })

  it('draws only the part in view of a route, with its dashes where the whole route has them', () => {
    const { context, spies } = createCanvasContextDouble()
    const crossing = { from: { x: -500, y: 300 }, to: { x: 6_000, y: 300 } }
    drawShips(context, camera, view, [
      {
        kind: 'rig',
        x: 5_000,
        y: 300,
        heading: { x: 1, y: 0 },
        isAtDestination: false,
        route: crossing,
      },
    ])
    expect(spies.arc).not.toHaveBeenCalled()
    // 492 px from the station: 41 dashes and gaps of 12 px.
    const [[startX, startY]] = spies.moveTo.mock.calls as [[number, number]]
    expect(startX).toBeCloseTo(-8)
    expect(startY).toBe(300)
    const [[endX, endY]] = spies.lineTo.mock.calls as [[number, number]]
    expect(endX).toBeCloseTo(800)
    expect(endY).toBe(300)
  })

  it.each([
    ['left of', { x: -900, y: 100 }, { x: -100, y: 200 }],
    ['right of', { x: 4_000, y: 200 }, { x: 6_000, y: 200 }],
    ['above', { x: 100, y: -900 }, { x: 100, y: -100 }],
    ['below', { x: 100, y: 700 }, { x: 200, y: 900 }],
    ['of no length outside', { x: 900, y: 100 }, { x: 900, y: 100 }],
    ['past a corner of', { x: -500, y: 100 }, { x: 100, y: -500 }],
  ])('skips a ship and its route %s the view', (_side, from, to) => {
    const { context, spies } = createCanvasContextDouble()
    drawShips(context, camera, view, [
      {
        kind: 'rig',
        ...from,
        heading: { x: 1, y: 0 },
        isAtDestination: false,
        route: { from, to },
      },
    ])
    expect(spies.arc).not.toHaveBeenCalled()
    expect(spies.stroke).not.toHaveBeenCalled()
  })

  it('draws no route to a destination at the station itself', () => {
    const { context, spies } = createCanvasContextDouble()
    const point = { x: 100, y: 200 }
    drawShips(context, camera, view, [
      {
        kind: 'delivery',
        ...point,
        heading: { x: 0, y: 0 },
        isAtDestination: false,
        route: { from: point, to: point },
      },
    ])
    // The trail alone.
    expect(spies.stroke).toHaveBeenCalledTimes(1)
  })

  it.each([
    ['rig', 'rgb(110, 168, 255)'],
    ['freighter', 'rgb(196, 181, 253)'],
    ['delivery', 'rgb(245, 158, 11)'],
  ] as const)('draws the route of a %s in its colour, dim and thin', (kind, color) => {
    const { context, spies } = createCanvasContextDouble()
    const strokes: unknown[] = []
    spies.stroke.mockImplementation(() => {
      strokes.push([context.strokeStyle, context.globalAlpha, context.lineWidth])
    })
    drawShips(context, camera, view, [
      { kind, x: 100, y: 200, heading: { x: 1, y: 0 }, isAtDestination: false, route },
    ])
    expect(strokes[0]).toEqual([color, 0.2, 1])
  })
})
