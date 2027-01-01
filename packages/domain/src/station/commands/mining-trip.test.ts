import { describe, expect, it } from 'vitest'
import type { LockedAsteroid } from '../../mining/waiting-trip.js'
import { rigsAwayOperations } from '../../test-support/mining-operations.js'
import { quantityMap } from '../../test-support/quantity-map.js'
import { testStationRules as rules } from '../../test-support/station-rules.js'
import { runStartPass, simulateStation } from '../simulate.js'
import type { StationState } from '../state.js'
import { arrivalAsteroidIds } from '../terms/mining-phase-end.js'
import { waitingTripAsteroidIds } from '../terms/waiting-trips.js'
import { cancelWaitingTrip, orderMiningTrip } from './mining-trip.js'

const AT = 1_000_000
/** 600 units away at 300 units per minute. */
const TRAVEL_MS = 120_000
/** 150 units at 60 per minute. */
const MINING_MS = 150_000
const VIP_TRAVEL_MS = TRAVEL_MS / rules.vip.shipSpeedMultiplier
/** Of a trip that leaves during VIP. */
const TRIP_MS = VIP_TRAVEL_MS + MINING_MS + VIP_TRAVEL_MS

function asteroid(id: string, change: Partial<LockedAsteroid> = {}): LockedAsteroid {
  return {
    id,
    templateId: 'common_chondrite',
    positionAt: () => ({ x: 600, y: 0 }),
    remainingUnits: 1_000,
    isDepleted: false,
    scannedUnits: 1_000,
    visits: [],
    changedAt: null,
    ...change,
  }
}

const LAST_UNITS = asteroid('small', { remainingUnits: 100, scannedUnits: 100 })

/** One rig, one reactor that runs dry and still carries the docks. */
const vip: StationState = {
  id: 'station-1',
  playerId: 'player-1',
  position: { x: 0, y: 0 },
  course: null,
  lastSimulatedAt: AT,
  buildings: ['mining_docks', 'fusion_reactor', 'storage'].map((buildingType, index) => ({
    id: `b-${buildingType}`,
    buildingType,
    slotIndex: index + 1,
    level: 1,
    upgrade: null,
    job: null,
  })),
  waitingBuilds: [],
  inventory: new Map(),
  consumptionRemainders: new Map(),
  conditions: [],
  miningOperations: [],
  waitingTrips: [],
  incomingCrates: [],
  asteroids: new Map([asteroid('big'), LAST_UNITS].map((row) => [row.id, row])),
  tradeTrips: [],
  walletCredits: 0,
  transitCredits: 0,
  vipUntil: AT + 1,
}

function order(state: StationState, asteroidId: string, queue = false) {
  const id = `trip-${String(state.miningOperations.length + state.waitingTrips.length)}`
  return orderMiningTrip(state, AT, { id, asteroidId, queue }, rules)
}

function accepted(state: StationState, asteroidId: string): StationState {
  const result = order(state, asteroidId)
  if (!result.ok) {
    throw new Error(`refused with ${result.refusal.code}`)
  }
  return result.state
}

function refusalCode(result: ReturnType<typeof order>): string | null {
  return result.ok ? null : result.refusal.code
}

describe('the mining queue', () => {
  const launched = accepted(vip, 'big')
  const queued = accepted(launched, 'small')

  it('launches while a rig is free, then queues one trip for each rig', () => {
    expect(launched.miningOperations).toHaveLength(1)
    expect(launched.waitingTrips).toEqual([])
    expect(launched.asteroids.get('big')).toMatchObject({ remainingUnits: 850, changedAt: AT })
    expect(queued.waitingTrips).toEqual([{ id: 'trip-1', asteroidId: 'small' }])
    // Nothing is reserved before the launch.
    expect(queued.asteroids).toBe(launched.asteroids)
    expect(refusalCode(order(queued, 'big'))).toBe('no_available_mining_rig')
  })

  it('launches the waiting trip at the instant the rig is home, whatever the VIP time', () => {
    const home = AT + TRIP_MS
    const { state } = simulateStation(queued, AT, home + 1_000, rules)

    expect(state.waitingTrips).toEqual([])
    expect(state.miningOperations[1]).toMatchObject({
      id: 'trip-1',
      startedAt: home,
      phaseFinishAt: home + TRAVEL_MS,
      quantityTarget: 100,
      asteroidRemainingUnitsAtLaunch: 0,
    })
    expect(state.asteroids.get('small')).toMatchObject({
      remainingUnits: 0,
      isDepleted: true,
      scannedUnits: 0,
      changedAt: home,
    })
  })

  it('flies a waiting trip to where its asteroid drifted by the launch', () => {
    const home = AT + TRIP_MS
    const drifting = asteroid('small', {
      positionAt: (at) => ({ x: at < home ? 600 : 1_200, y: 0 }),
    })
    const station = { ...queued, asteroids: new Map([...queued.asteroids, ['small', drifting]]) }
    const { state } = simulateStation(station, AT, home, rules)

    expect(state.miningOperations[1]).toMatchObject({ startedAt: home, travelMs: 2 * TRAVEL_MS })
  })

  it('drops a trip whose launch is refused, says why, and gives the rig to the next one', () => {
    const home = AT + TRIP_MS
    const station: StationState = {
      ...queued,
      waitingTrips: [
        { id: 'a', asteroidId: 'gone' },
        { id: 'b', asteroidId: 'small' },
        { id: 'c', asteroidId: 'big' },
      ],
      asteroids: new Map([
        ...queued.asteroids,
        ['small', { ...LAST_UNITS, remainingUnits: 0, isDepleted: true }],
        ['gone', null],
      ]),
    }
    const { state, journal } = simulateStation(station, AT, home, rules)

    expect(journal.slice(-3)).toMatchObject([
      { kind: 'mining_rig_returned', occurredAt: home },
      {
        kind: 'mining_trip_dropped',
        occurredAt: home,
        asteroidId: 'gone',
        reason: 'asteroid_not_found',
      },
      { kind: 'mining_trip_dropped', asteroidId: 'small', reason: 'asteroid_exhausted' },
    ])
    expect(state.miningOperations[1]?.id).toBe('c')
    expect(state.waitingTrips).toEqual([])

    const full = { ...queued, inventory: quantityMap([['water', 1_000_000]]) }
    expect(simulateStation(full, AT, home, rules).journal.at(-1)).toMatchObject({
      reason: 'storage_full',
    })
  })

  it('takes a slot that an upgrade of the docks adds', () => {
    const upgrading: StationState = {
      ...queued,
      buildings: queued.buildings.map((building) =>
        building.buildingType === 'mining_docks'
          ? { ...building, level: 2, upgrade: { startedAt: AT, finishAt: AT + 10 } }
          : building,
      ),
    }
    expect(waitingTripAsteroidIds(upgrading, AT + 9, rules)).toEqual([])
    expect(waitingTripAsteroidIds(upgrading, AT + 10, rules)).toEqual(['small'])
    const { state } = simulateStation(upgrading, AT, AT + 10, rules)
    expect(state.miningOperations.map(({ startedAt }) => startedAt)).toEqual([AT, AT + 10])
  })

  it('launches after a command that frees a rig, such as a recall', () => {
    const { state } = runStartPass({ ...queued, miningOperations: [] }, rules)
    expect(state.miningOperations).toMatchObject([{ id: 'trip-1', startedAt: AT }])
  })

  it('refuses a queued trip whose target can never give a haul', () => {
    const asteroids = new Map<string, LockedAsteroid | null>([
      ['gone', null],
      ['unscanned', asteroid('unscanned', { scannedUnits: null })],
      ['empty', asteroid('empty', { remainingUnits: 0, isDepleted: true })],
    ])
    const station = { ...launched, asteroids }
    expect(refusalCode(order(station, 'gone'))).toBe('asteroid_not_found')
    expect(refusalCode(order(station, 'unscanned'))).toBe('scan_required')
    expect(refusalCode(order(station, 'empty'))).toBe('asteroid_exhausted')
  })

  it('refuses without VIP as before, and names it only to a player who asks to queue', () => {
    const station = { ...launched, vipUntil: null }
    expect(refusalCode(order(station, 'small'))).toBe('no_available_mining_rig')
    expect(refusalCode(order(station, 'small', true))).toBe('vip_required')
    const noDocks = { ...vip, buildings: [], miningOperations: rigsAwayOperations(1, AT) }
    expect(refusalCode(order(noDocks, 'small', true))).toBe('no_available_mining_rig')
  })

  it('waits for an asteroid that has a rig of the station, and lets the next trip pass', () => {
    const twoRigs = {
      ...vip,
      buildings: vip.buildings.map((building) =>
        building.buildingType === 'mining_docks' ? { ...building, level: 3 } : building,
      ),
      // Far away, so the rig that flies there is out for the whole test.
      asteroids: new Map([
        ...vip.asteroids,
        ['far', asteroid('far', { positionAt: () => ({ x: 60_000, y: 0 }) })],
      ]),
    }
    const one = accepted(twoRigs, 'far')
    expect(refusalCode(order(one, 'far', true))).toBe('asteroid_has_rig')
    const waiting = accepted(accepted(accepted(one, 'small'), 'far'), 'big')
    expect(waiting.waitingTrips.map(({ asteroidId }) => asteroidId)).toEqual(['far', 'big'])

    const { state, journal } = simulateStation(waiting, AT, AT + 3_600_000, rules)
    expect(state.waitingTrips.map(({ asteroidId }) => asteroidId)).toEqual(['far'])
    expect(state.miningOperations.map(({ asteroidId }) => asteroidId)).toEqual([
      'far',
      'small',
      'big',
    ])
    expect(journal.some(({ kind }) => kind === 'mining_trip_dropped')).toBe(false)
  })

  it('queues one trip behind the rig on the asteroid, which starts when that rig is home', () => {
    const again = accepted(launched, 'big')
    expect(again.waitingTrips).toEqual([{ id: 'trip-1', asteroidId: 'big' }])
    const longQueue = { ...rules, queue: { ...rules.queue, waitingTripsPerRig: 2 } }
    const third = { id: 'trip-2', asteroidId: 'big', queue: true }
    expect(orderMiningTrip(again, AT, third, longQueue)).toEqual({
      ok: false,
      refusal: { code: 'asteroid_has_rig' },
    })
    const { state } = simulateStation(again, AT, AT + TRIP_MS, rules)
    expect(state.miningOperations[1]).toMatchObject({ id: 'trip-1', startedAt: AT + TRIP_MS })
  })

  it('cancels a waiting trip once', () => {
    expect(cancelWaitingTrip(queued, 'trip-1')).toEqual(launched)
    expect(cancelWaitingTrip(launched, 'trip-1')).toBeNull()
  })

  it('turns a rig back that arrives while a rig of another station mines', () => {
    const [operation] = launched.miningOperations
    const arrival = AT + VIP_TRAVEL_MS
    const rival = {
      ...operation!,
      id: 'rival',
      phase: 'mining' as const,
      phaseStartedAt: arrival - 1,
      phaseFinishAt: arrival + 1,
    }
    const visited = { ...launched.asteroids.get('big')!, visits: [rival, operation!] }
    const station = { ...launched, asteroids: new Map([['big', visited]]) }
    expect(arrivalAsteroidIds(launched, arrival - 1)).toEqual([])
    expect(arrivalAsteroidIds(launched, arrival)).toEqual(['big'])

    const { state, journal } = simulateStation(station, AT, arrival + VIP_TRAVEL_MS, rules)
    expect(journal.filter(({ kind }) => kind.startsWith('mining'))).toEqual([
      {
        kind: 'mining_rig_arrived',
        occurredAt: arrival,
        operationId: 'trip-0',
        asteroidId: 'big',
        outcome: 'occupied_destination',
      },
    ])
    expect(state.miningOperations[0]).toMatchObject({
      returnReason: 'destination_occupied',
      quantity: 0,
      quantityTarget: 0,
      completedAt: arrival + VIP_TRAVEL_MS,
    })
    expect(state.asteroids.get('big')).toMatchObject({
      remainingUnits: 1_000,
      scannedUnits: 1_000,
      changedAt: arrival,
    })
  })

  it('locks the asteroids of the waiting trips from the earliest return, of a rig turned back', () => {
    const home = AT + 2 * VIP_TRAVEL_MS
    expect(waitingTripAsteroidIds(queued, home - 1, rules)).toEqual([])
    expect(waitingTripAsteroidIds(queued, home, rules)).toEqual(['small'])
  })

  it('starts a waiting trip with a rig that is free when the other one leaves the asteroid', () => {
    const twoRigs = {
      ...launched,
      buildings: launched.buildings.map((building) =>
        building.buildingType === 'mining_docks' ? { ...building, level: 3 } : building,
      ),
      waitingTrips: [{ id: 'trip-1', asteroidId: 'big' }],
    }
    const leaves = AT + VIP_TRAVEL_MS + MINING_MS
    const before = simulateStation(twoRigs, AT, leaves - 1, rules).state
    expect(before.waitingTrips).toHaveLength(1)
    expect(waitingTripAsteroidIds(before, leaves - 1, rules)).toEqual([])
    expect(waitingTripAsteroidIds(before, leaves, rules)).toEqual(['big'])
    const { state } = simulateStation(before, leaves - 1, leaves, rules)
    expect(state.waitingTrips).toEqual([])
    expect(state.miningOperations[1]).toMatchObject({ id: 'trip-1', startedAt: leaves })
  })

  it('locks the asteroid for a free rig from the arrival of the other one, which may turn back', () => {
    const arrival = AT + VIP_TRAVEL_MS
    const rival = {
      ...launched.miningOperations[0]!,
      id: 'rival',
      phase: 'mining' as const,
      phaseStartedAt: arrival - 1,
      phaseFinishAt: arrival + 1,
    }
    const station = {
      ...launched,
      buildings: launched.buildings.map((building) =>
        building.buildingType === 'mining_docks' ? { ...building, level: 3 } : building,
      ),
      waitingTrips: [{ id: 'trip-1', asteroidId: 'big' }],
      asteroids: new Map([['big', { ...launched.asteroids.get('big')!, visits: [rival] }]]),
    }
    expect(waitingTripAsteroidIds(station, arrival - 1, rules)).toEqual([])
    expect(waitingTripAsteroidIds(station, arrival, rules)).toEqual(['big'])
    const { state } = simulateStation(station, AT, arrival, rules)
    expect(state.waitingTrips).toEqual([])
    expect(state.miningOperations[1]).toMatchObject({ id: 'trip-1', startedAt: arrival })
  })

  it('refuses to simulate a launch at an asteroid that the settle did not lock', () => {
    expect(() =>
      simulateStation({ ...queued, asteroids: new Map() }, AT, AT + TRIP_MS, rules),
    ).toThrow('not locked')
  })
})
