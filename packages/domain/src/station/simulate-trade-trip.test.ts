import { describe, expect, it } from 'vitest'
import type { HubTradeTripLine, TradeTrip } from '../hub/trip.js'
import { blockedJob, factoryBuilding, storageBuilding } from '../test-support/factory-jobs.js'
import { quantityMap } from '../test-support/quantity-map.js'
import { testStationRules as rules } from '../test-support/station-rules.js'
import {
  EXAMPLE_TRIP_LINES,
  EXAMPLE_TRIP_TRANSIT_CREDITS,
  tradeTrip,
} from '../test-support/trade-trips.js'
import type {
  StationJournalEntry,
  TradeTripArrivedEntry,
  TradeTripReturnedEntry,
} from './journal.js'
import { nextChangeAt } from './next-change.js'
import { simulateStation } from './simulate.js'
import type { StationBuildingState, StationState } from './state.js'
import { isStationOverCapacity } from './storage.js'

/**
 * The two steps of a trade trip in the simulation (ADR-0009, section 5): at `arriveAt` the
 * proceeds left in transit move to the wallet, and at `returnAt` the goods bought enter the
 * inventory, also above the storage capacity (D7), each with a journal entry dated at its instant.
 */

const START = Date.UTC(2027, 0, 4, 10)
/** One leg of the trip of ADR-0009, section 10: 4 500 units at 300 units per minute. */
const LEG_MS = 900_000
const WALLET = 10_000

/** The trip of ADR-0009, section 10, committed at `START`. */
const TRIP: TradeTrip = tradeTrip({ id: 'trip-1', launchedAt: START, legMs: LEG_MS })
const ARRIVE_AT = START + LEG_MS
const RETURN_AT = START + 2 * LEG_MS

function station(
  tradeTrips: readonly TradeTrip[],
  options: {
    readonly buildings?: readonly StationBuildingState[]
    readonly inventory?: Record<string, number>
    readonly transitCredits?: number
  } = {},
): StationState {
  return {
    id: 'station-1',
    playerId: 'player-1',
    position: { x: 3300, y: 400 },
    lastSimulatedAt: START,
    buildings: options.buildings ?? [storageBuilding(6)],
    inventory: quantityMap(Object.entries(options.inventory ?? { metal_plates: 0 })),
    tradeTrips,
    walletCredits: WALLET,
    transitCredits: options.transitCredits ?? EXAMPLE_TRIP_TRANSIT_CREDITS,
    consumptionRemainders: new Map(),
    conditions: [],
    miningOperations: [],
  }
}

/** The trade trip entries of a journal; the stations of these tests write no other. */
function tripEntries(
  journal: readonly StationJournalEntry[],
): (TradeTripArrivedEntry | TradeTripReturnedEntry)[] {
  return journal.filter(
    (entry): entry is TradeTripArrivedEntry | TradeTripReturnedEntry =>
      entry.kind !== 'building_upgrade_completed',
  )
}

function settle(state: StationState, to: number) {
  return simulateStation(state, state.lastSimulatedAt, to, rules)
}

describe('trade trips in simulateStation', () => {
  it('changes nothing before the arrival, and reports the arrival as the next change', () => {
    const before = station([TRIP])

    const { state, journal } = settle(before, ARRIVE_AT - 1)

    expect(state).toEqual({ ...before, lastSimulatedAt: ARRIVE_AT - 1 })
    expect(journal).toEqual([])
    expect(nextChangeAt(state, rules)).toBe(ARRIVE_AT)
  })

  it('moves the proceeds left in transit to the wallet at the arrival, with an entry dated then', () => {
    const { state, journal } = settle(station([TRIP]), ARRIVE_AT)

    expect(state.walletCredits).toBe(WALLET + EXAMPLE_TRIP_TRANSIT_CREDITS)
    expect(state.transitCredits).toBe(0)
    expect(state.tradeTrips).toEqual([{ ...TRIP, phase: 'returning' }])
    expect(state.inventory.get('water')).toBeUndefined()
    expect(journal).toEqual([
      {
        kind: 'trade_trip_arrived',
        occurredAt: ARRIVE_AT,
        tripId: 'trip-1',
        hubId: 'moon_relay',
        releasedCredits: EXAMPLE_TRIP_TRANSIT_CREDITS,
      },
    ])
    expect(nextChangeAt(state, rules)).toBe(RETURN_AT)
  })

  it('leaves other credits in transit where they are', () => {
    const { state } = settle(
      station([TRIP], { transitCredits: EXAMPLE_TRIP_TRANSIT_CREDITS + 500 }),
      ARRIVE_AT,
    )

    expect(state.transitCredits).toBe(500)
    expect(state.walletCredits).toBe(WALLET + EXAMPLE_TRIP_TRANSIT_CREDITS)
  })

  it('applies both steps at their own instants when the station is settled long after the return', () => {
    const { state, journal } = settle(station([TRIP]), RETURN_AT + 6 * 3_600_000)

    expect(state.walletCredits).toBe(WALLET + EXAMPLE_TRIP_TRANSIT_CREDITS)
    expect(state.transitCredits).toBe(0)
    expect(state.inventory.get('water')).toBe(200)
    expect(state.tradeTrips).toEqual([{ ...TRIP, phase: 'completed' }])
    expect(journal).toEqual([
      expect.objectContaining({ kind: 'trade_trip_arrived', occurredAt: ARRIVE_AT }),
      {
        kind: 'trade_trip_returned',
        occurredAt: RETURN_AT,
        tripId: 'trip-1',
        hubId: 'moon_relay',
        cargo: new Map([['water', 200]]),
      },
    ])
    expect(nextChangeAt(state, rules)).toBeNull()
  })

  it('applies neither step twice', () => {
    const returned = settle(station([TRIP]), RETURN_AT).state

    const { state, journal } = settle(returned, RETURN_AT + 3_600_000)

    expect(state).toEqual({ ...returned, lastSimulatedAt: RETURN_AT + 3_600_000 })
    expect(journal).toEqual([])
  })

  it('delivers the goods in full to a station over its storage capacity', () => {
    // Storage at level 1 holds 60 000 000 cm3; 80 000 metals take 64 000 000.
    const full = station([TRIP], { inventory: { metals: 80_000 } })
    expect(isStationOverCapacity(full, rules)).toBe(true)

    const { state } = settle(full, RETURN_AT)

    expect(state.inventory.get('water')).toBe(200)
    expect(state.inventory.get('metals')).toBe(80_000)
  })

  it('adds the goods to the amount already held', () => {
    const { state } = settle(station([TRIP], { inventory: { water: 50 } }), RETURN_AT)

    expect(state.inventory.get('water')).toBe(250)
  })

  it('releases nothing for a trip that only buys, and brings nothing home for one that only sells', () => {
    const purchase = EXAMPLE_TRIP_LINES[1] as HubTradeTripLine
    const sale = EXAMPLE_TRIP_LINES[0] as HubTradeTripLine
    const buyer = tradeTrip({ id: 'trip-1', launchedAt: START, legMs: LEG_MS, lines: [purchase] })
    const seller = tradeTrip({ id: 'trip-2', launchedAt: START, legMs: LEG_MS, lines: [sale] })

    const { state, journal } = settle(
      station([buyer, seller], { transitCredits: 44_015 }),
      RETURN_AT,
    )

    expect(state.walletCredits).toBe(WALLET + 44_015)
    expect(state.transitCredits).toBe(0)
    expect(state.inventory.get('water')).toBe(200)
    expect(state.inventory.get('metal_plates')).toBe(0)
    expect(
      tripEntries(journal).map((entry) => [
        entry.kind,
        entry.tripId,
        entry.kind === 'trade_trip_arrived' ? entry.releasedCredits : entry.cargo,
      ]),
    ).toEqual([
      ['trade_trip_arrived', 'trip-1', 0],
      ['trade_trip_arrived', 'trip-2', 44_015],
      ['trade_trip_returned', 'trip-1', new Map([['water', 200]])],
      ['trade_trip_returned', 'trip-2', new Map()],
    ])
  })

  it('writes the entries of one instant in trip id order, whatever the order of the trips', () => {
    const first = tradeTrip({ id: 'trip-a', launchedAt: START, legMs: LEG_MS })
    const second = tradeTrip({ id: 'trip-b', launchedAt: START, legMs: LEG_MS })
    const transitCredits = 2 * EXAMPLE_TRIP_TRANSIT_CREDITS

    const forward = settle(station([first, second], { transitCredits }), ARRIVE_AT)
    const backward = settle(station([second, first], { transitCredits }), ARRIVE_AT)

    expect(tripEntries(forward.journal).map((entry) => entry.tripId)).toEqual(['trip-a', 'trip-b'])
    expect(backward.journal).toEqual(forward.journal)
  })

  it('applies an overdue arrival at its own instant, then the return at its own', () => {
    // Stored before the settle sequence reached the arrival: both instants are before `START`.
    const overdue = tradeTrip({ id: 'trip-1', launchedAt: START - 3 * LEG_MS, legMs: LEG_MS })
    const before = station([overdue])
    expect(nextChangeAt(before, rules)).toBe(START - 2 * LEG_MS)

    const { state, journal } = settle(before, START)

    expect(state.tradeTrips).toEqual([{ ...overdue, phase: 'completed' }])
    expect(state.lastSimulatedAt).toBe(START)
    expect(journal.map((entry) => entry.occurredAt)).toEqual([START - 2 * LEG_MS, START - LEG_MS])
  })

  it('applies both steps at once for a trip whose leg is zero', () => {
    const instant = tradeTrip({ id: 'trip-1', launchedAt: START, legMs: 0 })

    const { state, journal } = settle(station([instant]), START)

    expect(state.tradeTrips).toEqual([{ ...instant, phase: 'completed' }])
    expect(journal.map((entry) => entry.kind)).toEqual([
      'trade_trip_arrived',
      'trade_trip_returned',
    ])
  })

  it('delivers before the start pass of its instant, so a job waiting for the goods starts then', () => {
    const metals: HubTradeTripLine = {
      resourceId: 'metals',
      side: 'purchase',
      quantity: 10,
      totalCredits: 1_000,
      commissionCredits: 0,
    }
    const trip = tradeTrip({ id: 'trip-1', launchedAt: START, legMs: LEG_MS, lines: [metals] })
    const refinery = factoryBuilding('refinery', 3, 1, blockedJob('refine_metal_plates'))

    const { state } = settle(
      station([trip], { buildings: [refinery, storageBuilding(6)], transitCredits: 0 }),
      RETURN_AT,
    )

    const job = state.buildings[0]?.job
    expect(job).toMatchObject({ status: 'running', cycle: { startedAt: RETURN_AT } })
    expect(state.inventory.get('metals')).toBe(0)
  })
})
