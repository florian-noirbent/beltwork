import { describe, expect, it } from 'vitest'
import type { LockedAsteroid } from '../../mining/waiting-trip.js'
import { rigsAwayOperations } from '../../test-support/mining-operations.js'
import { quantityMap } from '../../test-support/quantity-map.js'
import { testStationRules as rules } from '../../test-support/station-rules.js'
import { runStartPass, simulateStation } from '../simulate.js'
import type { StationState } from '../state.js'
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

  it('cancels a waiting trip once', () => {
    expect(cancelWaitingTrip(queued, 'trip-1')).toEqual(launched)
    expect(cancelWaitingTrip(launched, 'trip-1')).toBeNull()
  })

  it('refuses to simulate a launch at an asteroid that the settle did not lock', () => {
    expect(() =>
      simulateStation({ ...queued, asteroids: new Map() }, AT, AT + TRIP_MS, rules),
    ).toThrow('not locked')
  })
})
