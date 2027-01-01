import { describe, expect, it } from 'vitest'
import type { TradeDockRules } from '../hub/trade-dock.js'
import { storageBuilding } from '../test-support/factory-jobs.js'
import { quantityMap } from '../test-support/quantity-map.js'
import { testStationRules as rules } from '../test-support/station-rules.js'
import { commitHelpTrip } from './commands/help-trip.js'
import { nextChangeAt } from './next-change.js'
import { simulateStation } from './simulate.js'
import type { IncomingCrate, StationBuildingState, StationState } from './state.js'
import { nextWakeAt } from './wake.js'

const START = Date.UTC(2027, 0, 6, 12)
const LEG_MS = 600_000

const TRADE_DOCK: TradeDockRules = {
  buildingType: 'trade_dock',
  freighter: { cargoUnits: 100, moveSpeedUnitsPerMin: 300 },
  freighterSlots: {
    stat: 'max_active_freighters',
    base: 1,
    per_level_add_every_n_levels: 2,
    add_value: 1,
  },
  commissionRate: { stat: 'commission_rate', base: 0.06, per_level_add: -0.004 },
  minCommissionRate: 0,
}

const DOCK: StationBuildingState = {
  ...storageBuilding(1),
  id: 'dock',
  buildingType: 'trade_dock',
  slotIndex: 4,
}

const LINES = [
  { resourceId: 'water', quantity: 40 },
  { resourceId: 'metals', quantity: 10 },
]
const ORDER = {
  id: 'trip-1',
  helpRequestId: 'request-1',
  target: { x: 5, y: 6 },
  legMs: LEG_MS,
  lines: LINES,
}

function station(change: Partial<StationState> = {}): StationState {
  return {
    id: 'station-1',
    playerId: 'player-1',
    position: { x: 4000, y: 5000 },
    course: null,
    lastSimulatedAt: START,
    buildings: [storageBuilding(6), DOCK],
    inventory: quantityMap(Object.entries({ water: 40, metals: 12 })),
    tradeTrips: [],
    walletCredits: 100,
    transitCredits: 0,
    vipUntil: null,
    waitingBuilds: [],
    waitingTrips: [],
    incomingCrates: [],
    asteroids: new Map(),
    consumptionRemainders: new Map(),
    conditions: [],
    miningOperations: [],
    ...change,
  }
}

function refusalOf(state: StationState, lines = LINES) {
  const result = commitHelpTrip(state, START, { ...ORDER, lines }, TRADE_DOCK)
  return result.ok ? null : result.refusal
}

describe('commitHelpTrip', () => {
  it('takes the goods at once and has the freighter home after two equal legs', () => {
    const result = commitHelpTrip(station(), START, ORDER, TRADE_DOCK)
    if (!result.ok) {
      throw new Error(result.refusal.code)
    }
    expect(Object.fromEntries(result.state.inventory)).toEqual({ water: 0, metals: 2 })
    expect(result.state.walletCredits).toBe(100)
    expect(result.trip).toMatchObject({
      destination: 'station',
      helpRequestId: 'request-1',
      meetingPoint: { x: 5, y: 6 },
      arriveAt: START + LEG_MS,
      returnAt: START + 2 * LEG_MS,
    })

    const arrived = simulateStation(result.state, START, START + LEG_MS, rules)
    expect(arrived.journal).toEqual([])
    expect(arrived.state.tradeTrips).toMatchObject([{ phase: 'returning' }])
    const home = simulateStation(arrived.state, START + LEG_MS, START + 2 * LEG_MS, rules)
    expect(home.journal).toEqual([
      {
        kind: 'help_trip_returned',
        occurredAt: START + 2 * LEG_MS,
        tripId: 'trip-1',
        helpRequestId: 'request-1',
      },
    ])
    expect(home.state.walletCredits).toBe(100)
    expect(home.state.inventory).toEqual(result.state.inventory)
  })

  it('refuses without a dock, a free freighter, the room or the whole crate', () => {
    expect(refusalOf(station({ buildings: [storageBuilding(6)] }))).toEqual({
      code: 'trade_dock_required',
    })
    const away = commitHelpTrip(station(), START, ORDER, TRADE_DOCK)
    expect(away.ok && refusalOf({ ...away.state, inventory: station().inventory })?.code).toBe(
      'no_free_freighter',
    )
    expect(refusalOf(station(), [{ resourceId: 'water', quantity: 101 }])).toEqual({
      code: 'cargo_capacity_exceeded',
      cargoUnits: 100,
    })
    expect(refusalOf(station(), [...LINES, { resourceId: 'carbon', quantity: 1 }])).toEqual({
      code: 'insufficient_inventory',
      missing: { carbon: 1 },
    })
  })
})

describe('help crates on their way to the station', () => {
  const crate = (id: string, arriveAt: number): IncomingCrate => ({
    id,
    arriveAt,
    senderName: 'Ada',
    cargo: new Map([['metals', 7]]),
  })

  it('enter the inventory at their arrival, each with an entry, whatever the storage holds', () => {
    const state = station({
      buildings: [],
      incomingCrates: [crate('late', START + 2_000), crate('early', START + 1_000)],
    })
    expect(nextChangeAt(state, rules)).toBe(START + 1_000)
    expect(nextWakeAt(state, rules)).toBe(START + 1_000)

    const first = simulateStation(state, START, START + 1_000, rules)
    expect(first.state.inventory.get('metals')).toBe(19)
    expect(first.state.incomingCrates.map(({ id }) => id)).toEqual(['late'])

    const both = simulateStation(state, START, START + 5_000, rules)
    expect(both.state.inventory.get('metals')).toBe(26)
    expect(both.state.incomingCrates).toEqual([])
    expect(both.journal.filter(({ kind }) => kind === 'help_crate_received')).toMatchObject([
      { kind: 'help_crate_received', helpRequestId: 'early', occurredAt: START + 1_000 },
      { kind: 'help_crate_received', helpRequestId: 'late', occurredAt: START + 2_000 },
    ])
  })
})
