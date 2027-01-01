import { describe, expect, it } from 'vitest'
import type { MarketHub } from '../../features/market/marketModels'
import { buildStationDrift } from '../../test/fixtures/stationContext'
import type { MapStation } from '../../types/app'
import { previewCourse } from './coursePreview'

const hub: MarketHub = {
  id: 'ares_depot',
  name: 'Ares Freight Depot',
  operator: 'mars',
  x: 4_000,
  y: 2_000,
  distanceUnits: 3_000,
  legDurationMs: 600_000,
  commodities: [],
}

function other(change: Partial<MapStation>): MapStation {
  return {
    id: 'other',
    name: 'Other',
    x: 2_300,
    y: 2_000,
    course: null,
    arrivesAtMs: null,
    tier: 1,
    helpRequest: null,
    ...change,
  }
}

function preview(target: { x: number; y: number }, others: MapStation[] = []) {
  return previewCourse({
    from: { x: 2_000, y: 2_000 },
    target,
    drift: buildStationDrift(),
    inventory: [{ resourceKey: 'water', amount: 70 }],
    map: {
      worldBounds: { minX: 0, maxX: 10_000, minY: 0, maxY: 10_000 },
      hubs: [{ id: hub.id, name: hub.name, operator: hub.operator, x: hub.x, y: hub.y }],
      scanArea: { x: 2_000, y: 2_000, rangeUnits: 310 },
    },
    others,
    marketHubs: [hub],
  })
}

describe('previewCourse', () => {
  it('tells the time, the supplies and the flight to the nearest hub', () => {
    expect(preview({ x: 2_036, y: 2_000 })).toEqual({
      to: { x: 2_036, y: 2_000 },
      distanceUnits: 36,
      durationMs: 10 * 3_600_000,
      supplies: [{ resourceKey: 'water', neededUnits: 36, storedUnits: 70 }],
      hubFlight: { hubName: hub.name, now: 400_000, then: 392_800 },
      neighbours: { now: 0, then: 0 },
    })
  })

  it('ends within reach and before a taken place', () => {
    expect(preview({ x: 9_000, y: 2_000 }).to).toEqual({ x: 2_600, y: 2_000 })
    expect(preview({ x: 2_300, y: 2_000 }, [other({})]).to).toEqual({ x: 2_180, y: 2_000 })
  })

  it('counts the stations in range where they will park, and keeps their parking spots free', () => {
    const leaves = other({
      course: { to: { x: 2_300, y: 2_900 }, speedUnitsPerHour: 4, startedAt: 0 },
      arrivesAtMs: 1,
    })
    const { to, neighbours } = preview({ x: 2_300, y: 2_000 }, [leaves])
    expect(to).toEqual({ x: 2_300, y: 2_000 })
    expect(neighbours).toEqual({ now: 1, then: 0 })
  })
})
