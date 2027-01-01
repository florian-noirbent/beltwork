import { describe, expect, it } from 'vitest'
import {
  factoryBuilding,
  runningJob,
  stationBuilding,
  storageBuilding,
} from '../test-support/factory-jobs.js'
import { testStationRules as rules } from '../test-support/station-rules.js'
import { EXAMPLE_TRIP_TRANSIT_CREDITS, tradeTrip } from '../test-support/trade-trips.js'
import { quantityMap } from '../test-support/quantity-map.js'
import { doJobsMoveDrift, driftConsumption, driftAbility } from './drift.js'
import { stationHeatBalance } from './heat.js'
import { nextChangeAt } from './next-change.js'
import { runStartPass, simulateStation } from './simulate.js'
import type { StationState } from './state.js'
import { nextWakeAt } from './wake.js'
import { burnRates } from './water.js'

const AT = Date.UTC(2027, 0, 4)
const HOUR_MS = 3_600_000

/** 36 units an hour burn 10 millionths per millisecond: exactly 1 water per unit. */
const SPEED = 36

const COURSE = { to: { x: 172, y: 100 }, speedUnitsPerHour: SPEED, startedAt: AT }

function station(water: number, change: Partial<StationState> = {}): StationState {
  return {
    id: 'station-1',
    playerId: 'player-1',
    position: { x: 100, y: 100 },
    course: COURSE,
    miningOperations: [],
    lastSimulatedAt: AT,
    buildings: [stationBuilding('station_thrusters', 1, 2), storageBuilding(1)],
    inventory: quantityMap([['water', water]]),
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
  }
}

const simulateTo = (state: StationState, to: number) =>
  simulateStation(state, state.lastSimulatedAt, to, rules)

describe('driftConsumption', () => {
  it('is the closest whole rate, and never zero', () => {
    const millionthsPerMs = (speed: number) =>
      driftConsumption(speed, rules.thrusters)[0]?.millionthsPerMs
    expect([0.1, 4, 6, 18, 36].map(millionthsPerMs)).toEqual([1, 1, 2, 5, 10])
    expect(driftConsumption(4, null)).toEqual([])
  })
})

describe('driftAbility', () => {
  it('grows with the level, and needs built thrusters', () => {
    const at = (level: number) =>
      driftAbility({ buildings: [stationBuilding('station_thrusters', 1, level)] }, rules)
    expect(at(0)).toBeNull()
    expect(at(1)).toEqual({
      speedUnitsPerHour: 4,
      reachUnits: 672,
      consumption: [{ resourceKey: 'water', millionthsPerMs: 1 }],
    })
    expect(at(8)).toMatchObject({ speedUnitsPerHour: 18, reachUnits: 3_024 })
    expect(driftAbility({ buildings: [] }, rules)).toBeNull()
  })
})

describe('a station on a course', () => {
  it('burns water on the way, parks at the end and says so once', () => {
    const start = station(100)
    const arrival = AT + 2 * HOUR_MS
    expect(nextChangeAt(start, rules)).toBe(arrival)
    expect(nextWakeAt(start, rules)).toBe(arrival)

    const halfway = simulateTo(start, AT + HOUR_MS)
    expect(halfway.journal).toEqual([])
    expect(halfway.state).toMatchObject({ position: start.position, course: start.course })
    expect(halfway.state.inventory.get('water')).toBe(64)

    const { state, journal } = simulateTo(halfway.state, arrival + HOUR_MS)
    expect(journal).toEqual([
      { kind: 'station_arrived', occurredAt: arrival, position: { x: 172, y: 100 } },
    ])
    expect(state).toMatchObject({ position: { x: 172, y: 100 }, course: null })
    expect(state.inventory.get('water')).toBe(28)
    expect(burnRates(state, rules).size).toBe(0)
  })

  it('makes its heat only while it moves', () => {
    const heatOf = (state: StationState) => stationHeatBalance(state, rules).productionMhps
    const moving = station(100)
    const waiting = simulateTo(station(1), AT + HOUR_MS).state
    // The storage makes 100 all the time.
    expect(heatOf(moving)).toBe(3_400)
    expect(heatOf(waiting)).toBe(300)
    expect(heatOf({ ...moving, course: null })).toBe(300)
  })

  it('stops where the water runs out, keeps its course and moves on when water comes in', () => {
    const dryAt = AT + HOUR_MS / 2
    const start = station(18)
    expect(nextWakeAt(start, rules)).toBe(dryAt)
    const dry = simulateTo(start, AT + 5 * HOUR_MS)
    expect(dry.journal).toEqual([{ kind: 'resource_dry', occurredAt: dryAt, resourceKey: 'water' }])
    expect(dry.state).toMatchObject({
      position: { x: 118, y: 100 },
      course: { to: { x: 172, y: 100 }, speedUnitsPerHour: SPEED, startedAt: null },
    })

    const { state: supplied } = runStartPass(
      { ...dry.state, inventory: quantityMap([['water', 60]]) },
      rules,
    )
    expect(supplied.course?.startedAt).toBe(AT + 5 * HOUR_MS)
    const arrived = simulateTo(supplied, AT + 10 * HOUR_MS)
    expect(arrived.state).toMatchObject({ position: { x: 172, y: 100 }, course: null })
    expect(arrived.journal).toContainEqual({
      kind: 'station_arrived',
      occurredAt: AT + 6.5 * HOUR_MS,
      position: { x: 172, y: 100 },
    })
    expect(arrived.state.inventory.get('water')).toBe(6)
  })
})

describe('a station whose stock changes on the way', () => {
  it('stops at the cycle that takes the last water', () => {
    const cycleEnd = AT + 100_000
    const start = station(0, {
      buildings: [
        stationBuilding('station_thrusters', 1, 2),
        factoryBuilding(
          'refinery',
          2,
          2,
          runningJob('refine_coolant_cells', {
            startedAt: AT,
            durationMs: 100_000,
            outputPermille: 1_000,
          }),
        ),
        storageBuilding(3),
      ],
      // The way to the cycle end burns 1, and the next cycle takes the other 14.
      inventory: quantityMap([
        ['water', 15],
        ['metals', 100],
      ]),
    })

    const { state } = simulateTo(start, AT + HOUR_MS)
    expect(state.inventory.get('water') ?? 0).toBe(0)
    expect(state).toMatchObject({ position: { x: 101, y: 100 }, course: { startedAt: null } })
    expect(simulateTo(simulateTo(start, cycleEnd).state, AT + HOUR_MS).state).toEqual(state)
  })

  it('moves on by itself when a freighter comes home with water', () => {
    const homeAt = AT + 3 * HOUR_MS
    const trip = tradeTrip({
      id: 'trip-1',
      launchedAt: AT,
      legMs: (homeAt - AT) / 2,
    })
    const { state } = simulateTo(
      station(0, {
        course: { ...COURSE, startedAt: null },
        tradeTrips: [trip],
        transitCredits: EXAMPLE_TRIP_TRANSIT_CREDITS,
      }),
      AT + 4 * HOUR_MS,
    )
    expect(state.course?.startedAt).toBe(homeAt)
    expect(nextWakeAt(state, rules)).toBe(homeAt + 2 * HOUR_MS)
  })
})

describe('a course that stopped at its end', () => {
  it('parks at once when the water comes in', () => {
    const waiting = station(1, {
      position: { x: 172, y: 100 },
      course: { to: { x: 172, y: 100 }, speedUnitsPerHour: SPEED, startedAt: null },
    })
    const { state, journal } = runStartPass(waiting, rules)
    expect(state.course).toBeNull()
    expect(journal).toMatchObject([{ kind: 'station_arrived', occurredAt: AT }])
  })
})

describe('doJobsMoveDrift', () => {
  const job = (blueprintId: string) =>
    runningJob(blueprintId, { startedAt: AT, durationMs: 60_000, outputPermille: 1_000 })
  const refining = (blueprintId: string, change: Partial<StationState> = {}) =>
    station(10, {
      buildings: [factoryBuilding('refinery', 1, 2, job(blueprintId))],
      ...change,
    })

  it('holds for a job that takes water, while the station has a course', () => {
    expect(doJobsMoveDrift(refining('refine_coolant_cells'), rules)).toBe(true)
    expect(doJobsMoveDrift(refining('refine_metal_plates'), rules)).toBe(false)
    expect(doJobsMoveDrift(refining('refine_coolant_cells', { course: null }), rules)).toBe(false)
  })
})
