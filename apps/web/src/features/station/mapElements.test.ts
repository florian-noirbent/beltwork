import { cyclerPosition } from '@beltwork/domain'
import { describe, expect, it } from 'vitest'
import {
  FIXTURE_CYCLER_PATH,
  FIXTURE_WEDNESDAY_NOON,
  FIXTURE_WEEK,
} from '../../test/fixtures/contractResponses'
import type {
  MapAsteroid,
  MapAsteroidCourse,
  MapCycler,
  MapSnapshot,
  MapStation,
} from '../../types/app'
import {
  findMapElement,
  placeCycler,
  selectionOnMap,
  toMapElements,
  withPlacedCycler,
} from './mapElements'

const cycler: MapCycler = {
  id: 'week-1',
  opensAtMs: FIXTURE_WEEK.opensAt,
  closesAtMs: FIXTURE_WEEK.closesAt,
  path: FIXTURE_CYCLER_PATH,
}

const snapshot: Pick<MapSnapshot, 'hubs' | 'cycler'> & {
  stations: MapStation[]
  asteroids: (MapAsteroid & MapAsteroidCourse)[]
} = {
  stations: [
    {
      id: 'station-1',
      name: 'Commander Base',
      x: 140,
      y: -25,
      course: null,
      arrivesAtMs: null,
      tier: 1,
      helpRequest: null,
    },
  ],
  hubs: [{ id: 'ares_depot', name: 'Ares Freight Depot', operator: 'mars', x: 1500, y: 0 }],
  asteroids: [
    {
      id: 'asteroid-1',
      x: 300,
      y: 400,
      isScanned: false,
      inScanRange: true,
      positionedAtMs: 0,
      drift: { x: 0, y: 0 },
    },
  ],
  cycler,
}

describe('toMapElements', () => {
  it('lists the stations, then the hubs, then the asteroids', () => {
    expect(toMapElements(snapshot)).toEqual([
      { type: 'station', data: snapshot.stations[0] },
      { type: 'hub', data: snapshot.hubs[0] },
      { type: 'asteroid', data: snapshot.asteroids[0] },
    ])
  })
})

describe('selectionOnMap', () => {
  it('keeps a selection whose element is still on the map, whatever its type', () => {
    for (const selection of [
      { type: 'station', id: 'station-1' },
      { type: 'hub', id: 'ares_depot' },
      { type: 'asteroid', id: 'asteroid-1' },
      { type: 'cycler', id: 'week-1' },
    ] as const) {
      expect(selectionOnMap(selection, snapshot)).toBe(selection)
    }
  })

  it('drops a selection whose element is gone, and looks only among elements of its type', () => {
    expect(selectionOnMap({ type: 'hub', id: 'closed_hub' }, snapshot)).toBeNull()
    expect(selectionOnMap({ type: 'hub', id: 'station-1' }, snapshot)).toBeNull()
    expect(selectionOnMap(null, snapshot)).toBeNull()
  })

  it("drops the cycler of a week once the map holds another week's cycler, or none", () => {
    const selection = { type: 'cycler', id: 'week-1' } as const

    expect(selectionOnMap(selection, { ...snapshot, cycler: { ...cycler, id: 'week-2' } })).toBe(
      null,
    )
    expect(selectionOnMap(selection, { ...snapshot, cycler: null })).toBeNull()
  })
})

describe('placeCycler', () => {
  it('places the cycler at cyclerPosition of the instant, in whole milliseconds', () => {
    const week = { opensAt: FIXTURE_WEEK.opensAt, closesAt: FIXTURE_WEEK.closesAt }

    expect(placeCycler(cycler, FIXTURE_WEDNESDAY_NOON + 0.75)).toEqual({
      ...cycler,
      ...cyclerPosition(FIXTURE_CYCLER_PATH, week, FIXTURE_WEDNESDAY_NOON),
    })
  })

  it('places it at the entry point at opensAt and near the exit point just before closesAt', () => {
    expect(placeCycler(cycler, FIXTURE_WEEK.opensAt)).toMatchObject(FIXTURE_CYCLER_PATH.entry)
    const last = placeCycler(cycler, FIXTURE_WEEK.closesAt - 1)
    expect(last?.x).toBeCloseTo(FIXTURE_CYCLER_PATH.exit.x, 1)
    expect(last?.y).toBeCloseTo(FIXTURE_CYCLER_PATH.exit.y, 1)
  })

  it('places nothing before the week opens or from its closesAt on', () => {
    expect(placeCycler(cycler, FIXTURE_WEEK.opensAt - 1)).toBeNull()
    expect(placeCycler(cycler, FIXTURE_WEEK.closesAt)).toBeNull()
  })
})

describe('withPlacedCycler and findMapElement', () => {
  it('adds the placed cycler after the elements that stand still, and finds it by its week', () => {
    const elements = withPlacedCycler(
      toMapElements(snapshot),
      placeCycler(cycler, FIXTURE_WEDNESDAY_NOON),
    )

    expect(elements.map((element) => element.type)).toEqual([
      'station',
      'hub',
      'asteroid',
      'cycler',
    ])
    expect(findMapElement(elements, { type: 'cycler', id: 'week-1' })).toEqual({
      type: 'cycler',
      data: placeCycler(cycler, FIXTURE_WEDNESDAY_NOON),
    })
    expect(findMapElement(elements, { type: 'hub', id: 'asteroid-1' })).toBeNull()
    expect(findMapElement(elements, null)).toBeNull()
  })

  it('adds no cycler without a placed one', () => {
    const still = toMapElements(snapshot)

    expect(withPlacedCycler(still, null)).toEqual(still)
  })
})
