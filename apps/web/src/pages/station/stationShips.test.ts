import { describe, expect, it } from 'vitest'
import {
  ARRIVAL_MS,
  berthVisits,
  DEPARTURE_MS,
  freeFreighterCount,
  type StationTraffic,
} from './stationShips'

/** An instant between two calls of the service shuttle, so only the trips show. */
const QUIET_MS = 60_000 * 1000 + 40_000

function traffic(overrides: Partial<StationTraffic> = {}): StationTraffic {
  return {
    miningOperations: [],
    miningRigCapacity: 0,
    trips: [],
    freighterCapacity: 0,
    ...overrides,
  }
}

function operation(status: 'flying_to_destination' | 'returning', startMs: number, endMs: number) {
  return {
    status,
    phaseStartedAt: new Date(startMs).toISOString(),
    phaseFinishAt: new Date(endMs).toISOString(),
  }
}

describe('freeFreighterCount', () => {
  it('counts a freighter from the instant of its return, and never less than none', () => {
    const trip = { launchedAtMs: 0, returnAtMs: 1000 }

    expect(freeFreighterCount({ freighterCapacity: 2, trips: [trip] }, 999)).toBe(1)
    expect(freeFreighterCount({ freighterCapacity: 2, trips: [trip] }, 1000)).toBe(2)
    expect(freeFreighterCount({ freighterCapacity: 0, trips: [trip] }, 999)).toBe(0)
  })
})

describe('berthVisits', () => {
  it('leaves both berths empty at a station without ships', () => {
    expect(berthVisits(traffic(), QUIET_MS)).toEqual([])
  })

  it('keeps a rig at the left berth while one is home', () => {
    expect(berthVisits(traffic({ miningRigCapacity: 1 }), QUIET_MS)).toEqual([
      { berth: 'left', ship: 'rig', state: 'docked', distance: 0, thrust: 0, opacity: 1 },
    ])
  })

  it('sends the rig off when its operation starts, then leaves the berth empty', () => {
    const away = traffic({
      miningRigCapacity: 1,
      miningOperations: [operation('flying_to_destination', QUIET_MS, QUIET_MS + 60_000)],
    })

    const [leaving] = berthVisits(away, QUIET_MS + 3000)
    expect(leaving).toMatchObject({ berth: 'left', ship: 'rig', state: 'departing' })
    expect(leaving.distance).toBeGreaterThan(0)
    expect(berthVisits(away, QUIET_MS + DEPARTURE_MS)).toEqual([])
  })

  it('brings the rig in so it touches the berth when the operation ends', () => {
    const endMs = QUIET_MS + 10_000
    const returning = traffic({
      miningRigCapacity: 1,
      miningOperations: [operation('returning', QUIET_MS - 60_000, endMs)],
    })

    expect(berthVisits(returning, endMs - ARRIVAL_MS - 1)).toEqual([])
    const [approaching] = berthVisits(returning, endMs - 3000)
    expect(approaching).toMatchObject({ berth: 'left', ship: 'rig', state: 'arriving' })
    expect(approaching.distance).toBeLessThan(0)
    expect(berthVisits(returning, endMs - 1)[0].distance).toBeCloseTo(0)
  })

  it('moves a freighter with its trip and shows it docked between trips', () => {
    const trip = { launchedAtMs: QUIET_MS, returnAtMs: QUIET_MS + 120_000 }
    const trading = traffic({ freighterCapacity: 1, trips: [trip] })

    expect(berthVisits(trading, QUIET_MS - 5000)).toEqual([])
    expect(berthVisits(trading, QUIET_MS + 1000)[0]).toMatchObject({
      berth: 'right',
      ship: 'freighter',
      state: 'departing',
    })
    expect(berthVisits(trading, trip.returnAtMs - 1000)[0]).toMatchObject({ state: 'arriving' })
    expect(berthVisits(trading, trip.returnAtMs)[0]).toMatchObject({ state: 'docked' })
  })

  it('keeps a freighter docked while the Trade Dock has another one free', () => {
    const trip = { launchedAtMs: QUIET_MS - 60_000, returnAtMs: QUIET_MS + 60_000 }

    expect(berthVisits(traffic({ freighterCapacity: 1, trips: [trip] }), QUIET_MS)).toEqual([])
    expect(berthVisits(traffic({ freighterCapacity: 2, trips: [trip] }), QUIET_MS)).toMatchObject([
      { berth: 'right', ship: 'freighter', state: 'docked', opacity: 1 },
    ])
  })

  it('never puts two ships at one berth', () => {
    const busy = traffic({
      miningRigCapacity: 3,
      miningOperations: [
        operation('flying_to_destination', QUIET_MS + 10_000, QUIET_MS + 90_000),
        operation('returning', QUIET_MS, QUIET_MS + 40_000),
      ],
      freighterCapacity: 1,
      trips: [{ launchedAtMs: QUIET_MS + 20_000, returnAtMs: QUIET_MS + 80_000 }],
    })

    for (let atMs = QUIET_MS; atMs < QUIET_MS + 180_000; atMs += 250) {
      const berths = berthVisits(busy, atMs).map((visit) => visit.berth)
      expect(new Set(berths).size).toBe(berths.length)
    }
  })

  it('sends the service shuttle to the berth no trip needs', () => {
    const callMs = 60_000 * 1001 + ARRIVAL_MS

    expect(berthVisits(traffic(), callMs)).toEqual([
      { berth: 'right', ship: 'shuttle', state: 'docked', distance: 0, thrust: 0, opacity: 1 },
    ])
    expect(berthVisits(traffic({ freighterCapacity: 1 }), callMs)).toContainEqual(
      expect.objectContaining({ berth: 'left', ship: 'shuttle' }),
    )
    const allHome = berthVisits(traffic({ freighterCapacity: 1, miningRigCapacity: 1 }), callMs)
    expect(allHome.map((visit) => visit.ship)).toEqual(['rig', 'freighter'])
  })

  it('keeps the shuttle away for the whole call when a trip is due during it', () => {
    const callMs = 60_000 * 1001
    const due = traffic({
      freighterCapacity: 1,
      miningRigCapacity: 1,
      miningOperations: [operation('returning', callMs - 60_000, callMs + 20_000)],
    })

    expect(berthVisits(due, callMs + 2000).map((visit) => visit.ship)).toEqual(['freighter'])
  })
})
