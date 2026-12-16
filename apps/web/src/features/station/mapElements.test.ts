import { describe, expect, it } from 'vitest'
import type { MapSnapshot } from '../../types/app'
import { selectionOnMap, toMapElements } from './mapElements'

const snapshot: Pick<MapSnapshot, 'stations' | 'hubs' | 'asteroids'> = {
  stations: [{ id: 'station-1', name: 'Commander Base', x: 140, y: -25 }],
  hubs: [{ id: 'ares_depot', name: 'Ares Freight Depot', operator: 'mars', x: 1500, y: 0 }],
  asteroids: [{ id: 'asteroid-1', x: 300, y: 400, isScanned: false, inScanRange: true }],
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
    ] as const) {
      expect(selectionOnMap(selection, snapshot)).toBe(selection)
    }
  })

  it('drops a selection whose element is gone, and looks only among elements of its type', () => {
    expect(selectionOnMap({ type: 'hub', id: 'closed_hub' }, snapshot)).toBeNull()
    expect(selectionOnMap({ type: 'hub', id: 'station-1' }, snapshot)).toBeNull()
    expect(selectionOnMap(null, snapshot)).toBeNull()
  })
})
