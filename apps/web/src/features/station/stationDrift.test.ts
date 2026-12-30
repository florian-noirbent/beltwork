import { describe, expect, it } from 'vitest'
import { placeStation } from './stationDrift'

const HOUR_MS = 3_600_000

describe('placeStation', () => {
  const course = { to: { x: 140, y: 100 }, speedUnitsPerHour: 4, startedAt: 0 }
  const station = { id: 'station-1', x: 100, y: 100, course }

  it('moves the station along its course and parks it at the end', () => {
    expect(placeStation(station, 5 * HOUR_MS)).toEqual({
      ...station,
      x: 120,
      arrivesAtMs: 10 * HOUR_MS,
    })
    expect(placeStation(station, 11 * HOUR_MS)).toEqual({
      ...station,
      x: 140,
      course: null,
      arrivesAtMs: null,
    })
  })

  it('leaves a parked and a waiting station where they are', () => {
    for (const still of [
      { ...station, course: null },
      { ...station, course: { ...course, startedAt: null } },
    ]) {
      expect(placeStation(still, 5 * HOUR_MS)).toEqual({ ...still, arrivesAtMs: null })
    }
  })
})
