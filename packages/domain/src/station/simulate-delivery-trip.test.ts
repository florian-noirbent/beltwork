import { describe, expect, it } from 'vitest'
import type { DeliveryTrip, TradeTrip } from '../hub/trip.js'
import { storageBuilding } from '../test-support/factory-jobs.js'
import { quantityMap } from '../test-support/quantity-map.js'
import { testStationRules as rules } from '../test-support/station-rules.js'
import {
  deliveryTrip,
  EXAMPLE_DELIVERY_REWARD_CREDITS,
  EXAMPLE_TRIP_TRANSIT_CREDITS,
  tradeTrip,
} from '../test-support/trade-trips.js'
import { nextChangeAt } from './next-change.js'
import { simulateStation } from './simulate.js'
import { isTradeTripActive, type StationState } from './state.js'

/**
 * The two steps of a delivery trip in the simulation (ADR-0011, section 7): at `arriveAt` the
 * reward left in transit moves to the wallet, and at `returnAt` the freighter is home, empty, and
 * free. Both instants are the stored values of the commit: the outbound leg met a moving cycler,
 * so the two legs differ, and the settle never computes either of them.
 */

const START = Date.UTC(2027, 0, 6, 12)
/** The legs of ADR-0011, section 14, with the return leg shortened so that the two differ. */
const OUT_MS = 204_075
const BACK_MS = 150_000
const WALLET = 10_000

const TRIP: DeliveryTrip = deliveryTrip({
  id: 'trip-1',
  launchedAt: START,
  outMs: OUT_MS,
  backMs: BACK_MS,
})
const ARRIVE_AT = START + OUT_MS
const RETURN_AT = ARRIVE_AT + BACK_MS
const INVENTORY = { station_parts: 3, rig_kits: 0 }

function station(
  tradeTrips: readonly TradeTrip[],
  transitCredits = EXAMPLE_DELIVERY_REWARD_CREDITS,
): StationState {
  return {
    id: 'station-1',
    playerId: 'player-1',
    position: { x: 4000, y: 5000 },
    lastSimulatedAt: START,
    buildings: [storageBuilding(6)],
    inventory: quantityMap(Object.entries(INVENTORY)),
    tradeTrips,
    walletCredits: WALLET,
    transitCredits,
    consumptionRemainders: new Map(),
    conditions: [],
    miningOperations: [],
  }
}

function settle(state: StationState, to: number) {
  return simulateStation(state, state.lastSimulatedAt, to, rules)
}

describe('delivery trips in simulateStation', () => {
  it('changes nothing before the meeting, and reports the meeting as the next change', () => {
    const before = station([TRIP])

    const { state, journal } = settle(before, ARRIVE_AT - 1)

    expect(state).toEqual({ ...before, lastSimulatedAt: ARRIVE_AT - 1 })
    expect(journal).toEqual([])
    expect(nextChangeAt(state, rules)).toBe(ARRIVE_AT)
  })

  it('moves the reward to the wallet at the meeting, with an entry dated then', () => {
    const { state, journal } = settle(station([TRIP]), ARRIVE_AT)

    expect(state.walletCredits).toBe(WALLET + EXAMPLE_DELIVERY_REWARD_CREDITS)
    expect(state.transitCredits).toBe(0)
    expect(state.tradeTrips).toEqual([{ ...TRIP, phase: 'returning' }])
    expect(journal).toEqual([
      {
        kind: 'delivery_trip_arrived',
        occurredAt: ARRIVE_AT,
        tripId: 'trip-1',
        contractWeekId: TRIP.contractWeekId,
        rewardCredits: EXAMPLE_DELIVERY_REWARD_CREDITS,
      },
    ])
    expect(nextChangeAt(state, rules)).toBe(RETURN_AT)
  })

  it('keeps the freighter busy until the stored return, then frees it with nothing aboard', () => {
    const before = settle(station([TRIP]), RETURN_AT - 1)
    expect(before.state.tradeTrips.filter(isTradeTripActive)).toHaveLength(1)

    const { state, journal } = settle(before.state, RETURN_AT)

    expect(state.tradeTrips).toEqual([{ ...TRIP, phase: 'completed' }])
    expect(state.tradeTrips.filter(isTradeTripActive)).toEqual([])
    expect(state.inventory).toEqual(quantityMap(Object.entries(INVENTORY)))
    expect(state.walletCredits).toBe(WALLET + EXAMPLE_DELIVERY_REWARD_CREDITS)
    expect(journal).toEqual([
      {
        kind: 'delivery_trip_returned',
        occurredAt: RETURN_AT,
        tripId: 'trip-1',
        contractWeekId: TRIP.contractWeekId,
      },
    ])
    expect(nextChangeAt(state, rules)).toBeNull()
  })

  it('returns at the stored instant, not one outbound leg after the meeting', () => {
    const { state } = settle(station([TRIP]), ARRIVE_AT + OUT_MS - 1)

    expect(ARRIVE_AT + OUT_MS - 1).toBeGreaterThan(RETURN_AT)
    expect(state.tradeTrips[0]?.phase).toBe('completed')
  })

  it('applies both steps at their own instants when the station is settled long after', () => {
    const { state, journal } = settle(station([TRIP]), RETURN_AT + 6 * 3_600_000)

    expect(state.walletCredits).toBe(WALLET + EXAMPLE_DELIVERY_REWARD_CREDITS)
    expect(state.transitCredits).toBe(0)
    expect(journal.map((entry) => [entry.kind, entry.occurredAt])).toEqual([
      ['delivery_trip_arrived', ARRIVE_AT],
      ['delivery_trip_returned', RETURN_AT],
    ])
  })

  it('applies neither step twice', () => {
    const returned = settle(station([TRIP]), RETURN_AT).state

    const { state, journal } = settle(returned, RETURN_AT + 3_600_000)

    expect(state).toEqual({ ...returned, lastSimulatedAt: RETURN_AT + 3_600_000 })
    expect(journal).toEqual([])
  })

  it('settles a delivery trip and a trip to a hub side by side, in instant then trip id order', () => {
    const sale = tradeTrip({ id: 'trip-0', launchedAt: START, legMs: OUT_MS })
    const both = station(
      [TRIP, sale],
      EXAMPLE_DELIVERY_REWARD_CREDITS + EXAMPLE_TRIP_TRANSIT_CREDITS,
    )

    const { state, journal } = settle(both, START + 2 * OUT_MS)

    expect(state.walletCredits).toBe(
      WALLET + EXAMPLE_DELIVERY_REWARD_CREDITS + EXAMPLE_TRIP_TRANSIT_CREDITS,
    )
    expect(state.transitCredits).toBe(0)
    expect(state.inventory.get('water')).toBe(200)
    expect(journal.map((entry) => [entry.kind, entry.occurredAt])).toEqual([
      ['trade_trip_arrived', ARRIVE_AT],
      ['delivery_trip_arrived', ARRIVE_AT],
      ['delivery_trip_returned', RETURN_AT],
      ['trade_trip_returned', START + 2 * OUT_MS],
    ])
  })
})
