import { describe, expect, it } from 'vitest'
import { stationBuilding } from '../../test-support/factory-jobs.js'
import { quantityMap } from '../../test-support/quantity-map.js'
import { testStationRules as rules } from '../../test-support/station-rules.js'
import type { StationState } from '../state.js'
import { courseEnd, parkingArea, setStationCourse, type ParkingArea } from './set-course.js'

const AT = Date.UTC(2027, 0, 4)
const HOUR_MS = 3_600_000

function area(otherSpots: { x: number; y: number }[] = []): ParkingArea {
  return parkingArea(
    { minBorderDistance: 1_000, minHubDistance: 500, minStationDistance: 120 },
    {
      worldBounds: { minX: 0, maxX: 10_000, minY: 0, maxY: 10_000 },
      hubs: [{ x: 5_000, y: 5_000 }],
      otherSpots,
    },
  )
}

const from = { x: 2_000, y: 2_000 }

describe('courseEnd', () => {
  it('is the target when the station may park there', () => {
    expect(courseEnd(from, { x: 2_300, y: 2_400 }, 672, area())).toEqual({ x: 2_300, y: 2_400 })
  })

  it('is as far as the course reaches', () => {
    expect(courseEnd(from, { x: 8_000, y: 2_000 }, 672, area())).toEqual({ x: 2_672, y: 2_000 })
  })

  it('stays away from the border and the hubs', () => {
    expect(courseEnd(from, { x: 2_100, y: -50 }, 5_000, area())).toEqual({ x: 2_100, y: 1_000 })
    expect(courseEnd({ x: 5_000, y: 4_000 }, { x: 5_000, y: 5_000 }, 5_000, area())).toEqual({
      x: 5_000,
      y: 4_500,
    })
  })

  it('moves back along the line from the place of another station', () => {
    const others = [{ x: 2_500, y: 2_000 }]
    expect(courseEnd(from, { x: 2_550, y: 2_000 }, 672, area(others))).toEqual({
      x: 2_380,
      y: 2_000,
    })
  })

  it('stays in place for a target at the station', () => {
    const place = { x: 2_000.25, y: 2_000.5 }
    expect(courseEnd(place, { x: 2_000.5, y: 2_000 }, 672, area())).toEqual(place)
  })

  it('is the closest free place when the station stops where another one parks', () => {
    const end = courseEnd({ x: 2_010.4, y: 2_000 }, { x: 2_010, y: 2_000 }, 672, area([from]))
    expect(end).toEqual({ x: 2_120, y: 2_000 })
  })
})

describe('setStationCourse', () => {
  const station = (change: Partial<StationState> = {}): StationState => ({
    id: 'station-1',
    playerId: 'player-1',
    position: from,
    course: null,
    miningOperations: [],
    lastSimulatedAt: AT,
    buildings: [stationBuilding('station_thrusters', 1, 1)],
    inventory: quantityMap([['water', 10]]),
    tradeTrips: [],
    walletCredits: 0,
    transitCredits: 0,
    vipUntil: null,
    consumptionRemainders: new Map(),
    conditions: [],
    waitingBuilds: [],
    waitingTrips: [],
    incomingCrates: [],
    asteroids: new Map(),
    ...change,
  })
  const target = { x: 2_400, y: 2_000 }

  it('starts at once, at the speed of the level', () => {
    const result = setStationCourse(station(), AT, target, area(), rules)
    expect(result).toMatchObject({
      ok: true,
      state: { position: from, course: { to: target, speedUnitsPerHour: 4, startedAt: AT } },
    })
  })

  it('replaces a course from where the station is now, for at most 7 days', () => {
    const drifting = station({
      course: { to: target, speedUnitsPerHour: 4, startedAt: AT },
      lastSimulatedAt: AT + 10 * HOUR_MS,
    })
    const at = AT + 10 * HOUR_MS
    const result = setStationCourse(drifting, at, { x: 2_040, y: 9_000 }, area(), rules)
    expect(result).toMatchObject({
      ok: true,
      state: { position: { x: 2_040, y: 2_000 }, course: { to: { x: 2_040, y: 2_672 } } },
    })
  })

  it('parks at once when it is told to stop', () => {
    const drifting = station({ course: { to: target, speedUnitsPerHour: 4, startedAt: AT } })
    const at = AT + 10 * HOUR_MS
    expect(setStationCourse(drifting, at, { x: 2_040, y: 2_000 }, area(), rules)).toMatchObject({
      ok: true,
      state: { position: { x: 2_040, y: 2_000 }, course: null },
    })
  })

  it('needs built thrusters', () => {
    const building = stationBuilding('station_thrusters', 1, 0)
    for (const buildings of [[], [building]]) {
      expect(setStationCourse(station({ buildings }), AT, target, area(), rules)).toEqual({
        ok: false,
        refusal: { code: 'thrusters_required' },
      })
    }
  })
})
