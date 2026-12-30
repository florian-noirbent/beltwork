import { describe, expect, it } from 'vitest'
import {
  stationArrivalAt,
  stationKeptPlaces,
  stationParkingSpot,
  stationPositionAt,
  type DriftingStation,
} from './station-course.js'

const HOUR = 3_600_000
const T0 = 1_000_000

const parked: DriftingStation = { position: { x: 100, y: 200 }, course: null }
/** 50 units at 10 per hour. */
const drifting: DriftingStation = {
  position: { x: 100, y: 200 },
  course: { to: { x: 130, y: 240 }, speedUnitsPerHour: 10, startedAt: T0 },
}
const waiting: DriftingStation = {
  position: { x: 100, y: 200 },
  course: { to: { x: 130, y: 240 }, speedUnitsPerHour: 10, startedAt: null },
}

describe('stationPositionAt', () => {
  it('moves in a straight line and stays at the end', () => {
    expect(stationPositionAt(drifting, T0)).toEqual({ x: 100, y: 200 })
    expect(stationPositionAt(drifting, T0 + 2.5 * HOUR)).toEqual({ x: 115, y: 220 })
    expect(stationPositionAt(drifting, T0 + 5 * HOUR)).toEqual({ x: 130, y: 240 })
    expect(stationPositionAt(drifting, T0 + 500 * HOUR)).toEqual({ x: 130, y: 240 })
  })

  it('is the start before the course begins', () => {
    expect(stationPositionAt(drifting, T0 - HOUR)).toEqual({ x: 100, y: 200 })
  })

  it('is the start of a course without length before it begins', () => {
    const position = { x: 3, y: 4 }
    const course = { to: position, speedUnitsPerHour: 4, startedAt: 1_000 }
    expect(stationPositionAt({ position, course }, 999)).toEqual(position)
  })

  it('does not change while the station is parked or waits', () => {
    expect(stationPositionAt(parked, T0 + 9 * HOUR)).toEqual({ x: 100, y: 200 })
    expect(stationPositionAt(waiting, T0 + 9 * HOUR)).toEqual({ x: 100, y: 200 })
  })
})

describe('stationArrivalAt', () => {
  it('rounds up to a whole millisecond', () => {
    expect(stationArrivalAt(drifting)).toBe(T0 + 5 * HOUR)
    const uneven = { ...drifting, course: { ...drifting.course!, speedUnitsPerHour: 7 } }
    expect(stationArrivalAt(uneven)).toBe(T0 + Math.ceil((50 / 7) * HOUR))
  })

  it('is null without a station on its way', () => {
    expect(stationArrivalAt(parked)).toBeNull()
    expect(stationArrivalAt(waiting)).toBeNull()
  })
})

describe('stationParkingSpot', () => {
  it('is the end of the course, or where the station stands', () => {
    expect(stationParkingSpot(parked)).toEqual({ x: 100, y: 200 })
    expect(stationParkingSpot(drifting)).toEqual({ x: 130, y: 240 })
    expect(stationParkingSpot(waiting)).toEqual({ x: 130, y: 240 })
  })
})

describe('stationKeptPlaces', () => {
  it('counts the place of a station that waits, not of one that moves', () => {
    const position = { x: 0, y: 0 }
    const to = { x: 10, y: 0 }
    const kept = (startedAt: number | null) =>
      stationKeptPlaces({ position, course: { to, speedUnitsPerHour: 4, startedAt } })
    expect(stationKeptPlaces({ position, course: null })).toEqual([position])
    expect(kept(1_000)).toEqual([to])
    expect(kept(null)).toEqual([position, to])
  })
})
