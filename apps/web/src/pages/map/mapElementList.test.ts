import { describe, expect, it } from 'vitest'
import type { MapElement } from '../../types/app'
import { mapElementKey, mapElementListItems, mapElementRef } from './mapElementList'

const asteroid = (id: string, x: number, y: number, name?: string): MapElement => ({
  type: 'asteroid',
  data: { id, x, y, isScanned: name !== undefined, drift: { x: 0, y: 0 }, inScanRange: true, name },
})

describe('mapElementListItems', () => {
  it('groups the elements by kind, stations first, and gives each asteroid its position', () => {
    const elements: MapElement[] = [
      asteroid('a-1', 300.4, 399.6, 'Metal-Rich Fragment'),
      asteroid('a-2', 10, 20),
      asteroid('a-3', 30, 40),
      {
        type: 'hub',
        data: { id: 'ares_depot', name: 'Ares Freight Depot', operator: 'mars', x: 1, y: 2 },
      },
      {
        type: 'station',
        data: {
          id: 'station-1',
          name: 'Commander Base',
          x: 140,
          y: -25,
          course: null,
          arrivesAtMs: null,
          tier: 1,
          helpRequest: null,
        },
      },
    ]

    expect(mapElementListItems(elements)).toEqual([
      { key: 'station:station-1', label: 'Commander Base', group: 'Stations' },
      { key: 'hub:ares_depot', label: 'Ares Freight Depot', group: 'Trading hubs' },
      { key: 'asteroid:a-1', label: 'Metal-Rich Fragment at 300, 400', group: 'Asteroids' },
      { key: 'asteroid:a-2', label: 'Unknown Asteroid at 10, 20', group: 'Asteroids' },
      { key: 'asteroid:a-3', label: 'Unknown Asteroid at 30, 40', group: 'Asteroids' },
    ])
  })

  it('keys an element by its type and id, the same as its reference', () => {
    const element = asteroid('a-1', 0, 0)
    expect(mapElementRef(element)).toEqual({ type: 'asteroid', id: 'a-1' })
    expect(mapElementKey(mapElementRef(element))).toBe('asteroid:a-1')
  })
})
