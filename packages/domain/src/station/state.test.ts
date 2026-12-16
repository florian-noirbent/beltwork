import { describe, expect, it } from 'vitest'
import { toQuantity, type Quantity } from '../quantity.js'
import { expectDomainError } from '../test-support/expect-domain-error.js'
import { blockedJob } from '../test-support/factory-jobs.js'
import { rigsAwayOperations } from '../test-support/mining-operations.js'
import {
  deliveryTrip,
  EXAMPLE_DELIVERY_LINES,
  EXAMPLE_DELIVERY_REWARD_CREDITS,
  EXAMPLE_TRIP_LINES,
  EXAMPLE_TRIP_TRANSIT_CREDITS,
  tradeTrip,
} from '../test-support/trade-trips.js'
import type {
  DeliveryTrip,
  DeliveryTripLine,
  HubTradeTrip,
  HubTradeTripLine,
  TradeTrip,
  TradeTripLine,
} from '../hub/trip.js'
import {
  assertStationState,
  findBuiltStationBuilding,
  findStationBuilding,
  isTradeTripActive,
  stationBuildingLevels,
  stationBuildingStatus,
  stationRigsAway,
  type StationBuildingState,
  type StationState,
} from './state.js'

const docks: StationBuildingState = {
  id: 'b-docks',
  buildingType: 'mining_docks',
  slotIndex: 1,
  level: 3,
  upgrade: null,
  job: null,
}

const refinery: StationBuildingState = {
  id: 'b-refinery',
  buildingType: 'refinery',
  slotIndex: 4,
  level: 2,
  upgrade: { startedAt: 1_000, finishAt: 61_000 },
  job: null,
}

const station: StationState = {
  id: 'station-1',
  playerId: 'player-1',
  position: { x: 10, y: -20 },
  miningOperations: [],
  lastSimulatedAt: 500,
  buildings: [docks, refinery],
  inventory: new Map([
    ['metals', toQuantity(12)],
    ['water', toQuantity(0)],
  ]),
  tradeTrips: [],
  walletCredits: 0,
  transitCredits: 0,
  consumptionRemainders: new Map(),
  conditions: [],
}

/** The fixture with some fields replaced. */
function withState(changes: Partial<StationState>): StationState {
  return { ...station, ...changes }
}

/**
 * The fixture holding one amount of metals that the type would refuse, as a bad row or a broken
 * rule could produce it.
 */
function withInventoryAmount(amount: number): StationState {
  return withState({ inventory: new Map([['metals', amount as Quantity]]) })
}

/** The fixture with its refinery replaced. */
function withRefinery(changes: Partial<StationBuildingState>): StationState {
  return withState({ buildings: [docks, { ...refinery, ...changes }] })
}

/** An outbound trip of the fixture, launched before its `lastSimulatedAt` and arriving after it. */
const outbound: HubTradeTrip = tradeTrip({ id: 'trip-1', launchedAt: 100, legMs: 900 })

/** The fixture with one trip and transit credits that cover its release. */
function withTrip(changes: Partial<HubTradeTrip>): StationState {
  return withState({
    tradeTrips: [{ ...outbound, ...changes }],
    transitCredits: EXAMPLE_TRIP_TRANSIT_CREDITS,
  })
}

/** The fixture's trip with its first line replaced. */
function withTripLine(changes: Partial<HubTradeTripLine>): StationState {
  const [first, ...others] = EXAMPLE_TRIP_LINES as [HubTradeTripLine, ...HubTradeTripLine[]]
  return withTrip({ lines: [{ ...first, ...changes }, ...others] })
}

/** An outbound delivery trip of the fixture, whose return leg is shorter than its outbound leg. */
const delivery: DeliveryTrip = deliveryTrip({
  id: 'trip-2',
  launchedAt: 100,
  outMs: 900,
  backMs: 300,
})

/** The fixture with one delivery trip and transit credits that cover its reward. */
function withDelivery(changes: Partial<DeliveryTrip>): StationState {
  return withState({
    tradeTrips: [{ ...delivery, ...changes }],
    transitCredits: EXAMPLE_DELIVERY_REWARD_CREDITS,
  })
}

/** The fixture's delivery trip with its first line replaced. */
function withDeliveryLine(changes: Partial<DeliveryTripLine>): StationState {
  const [first, ...others] = EXAMPLE_DELIVERY_LINES as [DeliveryTripLine, ...DeliveryTripLine[]]
  return withDelivery({ lines: [{ ...first, ...changes }, ...others] })
}

/** The refinery of the fixture under construction: level 0 with its timer running. */
const constructingRefinery: StationBuildingState = { ...refinery, level: 0 }

describe('stationBuildingStatus', () => {
  it('is constructing at level 0, upgrading while an upgrade runs and idle otherwise', () => {
    expect(stationBuildingStatus(constructingRefinery)).toBe('constructing')
    expect(stationBuildingStatus(refinery)).toBe('upgrading')
    expect(stationBuildingStatus(docks)).toBe('idle')
  })
})

describe('stationBuildingLevels', () => {
  it('gives the built level of each building type, an upgrading one at its current level', () => {
    expect(stationBuildingLevels(station)).toEqual(
      new Map([
        ['mining_docks', 3],
        ['refinery', 2],
      ]),
    )
  })
})

describe('findStationBuilding', () => {
  it('finds the building of a type, or nothing', () => {
    expect(findStationBuilding(station, 'refinery')).toBe(refinery)
    expect(findStationBuilding(station, 'assembler')).toBeUndefined()
  })
})

describe('findBuiltStationBuilding', () => {
  it('finds the building of a type once it is built, upgrading or not', () => {
    expect(findBuiltStationBuilding(station, 'refinery')).toBe(refinery)
    expect(findBuiltStationBuilding(station, 'mining_docks')).toBe(docks)
    expect(findBuiltStationBuilding(station, 'assembler')).toBeUndefined()
  })

  it('finds nothing while the building is under construction', () => {
    const state = withState({ buildings: [docks, constructingRefinery] })
    expect(findStationBuilding(state, 'refinery')).toBe(constructingRefinery)
    expect(findBuiltStationBuilding(state, 'refinery')).toBeUndefined()
  })
})

describe('isTradeTripActive', () => {
  it('is true while a trip is outbound or returning, and false once it is completed', () => {
    expect(isTradeTripActive(outbound)).toBe(true)
    expect(isTradeTripActive({ ...outbound, phase: 'returning' })).toBe(true)
    expect(isTradeTripActive({ ...outbound, phase: 'completed' })).toBe(false)
  })
})

describe('stationRigsAway', () => {
  it('counts the mining operations that are not completed', () => {
    const [first, second] = rigsAwayOperations(2, 0)
    if (first === undefined || second === undefined) {
      throw new Error('two operations expected')
    }
    expect(stationRigsAway(withState({}))).toBe(0)
    expect(stationRigsAway(withState({ miningOperations: [first, second] }))).toBe(2)
    const home = { ...second, phase: 'returning' as const, completedAt: 1_000 }
    expect(stationRigsAway(withState({ miningOperations: [first, home] }))).toBe(1)
  })
})

describe('assertStationState', () => {
  it('accepts a valid station, also one with no building and no inventory', () => {
    expect(() => assertStationState(station)).not.toThrow()
    expect(() =>
      assertStationState(withState({ buildings: [docks, constructingRefinery] })),
    ).not.toThrow()
    expect(() =>
      assertStationState(withState({ buildings: [], inventory: new Map() })),
    ).not.toThrow()
    expect(() =>
      assertStationState(withState({ consumptionRemainders: new Map([['water', 999_999]]) })),
    ).not.toThrow()
  })

  it('accepts trips in every phase the station has reached, and transit credits that cover them', () => {
    expect(() => assertStationState(withTrip({}))).not.toThrow()
    // Overdue: stored before the settle that applies its arrival.
    expect(() =>
      assertStationState(withTrip({ launchedAt: 0, arriveAt: 200, returnAt: 400 })),
    ).not.toThrow()
    expect(() =>
      assertStationState(
        withState({
          tradeTrips: [
            { ...outbound, launchedAt: 0, arriveAt: 250, returnAt: 500, phase: 'returning' },
          ],
          walletCredits: 5,
        }),
      ),
    ).not.toThrow()
    expect(() =>
      assertStationState(
        withState({
          tradeTrips: [
            { ...outbound, launchedAt: 0, arriveAt: 250, returnAt: 500, phase: 'completed' },
          ],
        }),
      ),
    ).not.toThrow()
    // A trip whose leg is zero, at a hub on the station's position.
    expect(() =>
      assertStationState(withTrip({ launchedAt: 500, arriveAt: 500, returnAt: 500 })),
    ).not.toThrow()
  })

  it('accepts a delivery trip whose two legs differ, beside a trip to a hub', () => {
    expect(() => assertStationState(withDelivery({}))).not.toThrow()
    expect(() => assertStationState(withDelivery({ returnAt: 5_000 }))).not.toThrow()
    expect(() =>
      assertStationState(
        withState({
          tradeTrips: [outbound, delivery],
          transitCredits: EXAMPLE_TRIP_TRANSIT_CREDITS + EXAMPLE_DELIVERY_REWARD_CREDITS,
        }),
      ),
    ).not.toThrow()
  })

  it.each([
    ['a fractional lastSimulatedAt', withState({ lastSimulatedAt: 1.5 })],
    ['an unsafe lastSimulatedAt', withState({ lastSimulatedAt: Number.MAX_SAFE_INTEGER + 1 })],
    ['a fractional upgrade start', withRefinery({ upgrade: { startedAt: 0.5, finishAt: 10 } })],
    ['a NaN upgrade finish', withRefinery({ upgrade: { startedAt: 0, finishAt: Number.NaN } })],
    [
      'an upgrade that ends when it starts',
      withRefinery({ upgrade: { startedAt: 7, finishAt: 7 } }),
    ],
    [
      'an upgrade that ends before it starts',
      withRefinery({ upgrade: { startedAt: 7, finishAt: 6 } }),
    ],
    ['level 0 without a running construction', withRefinery({ level: 0, upgrade: null })],
    ['a negative level', withRefinery({ level: -1 })],
    [
      'a factory job on a building under construction',
      withRefinery({ level: 0, job: blockedJob('refine_ore') }),
    ],
    ['a fractional level', withRefinery({ level: 1.5 })],
    ['slot 0', withState({ buildings: [{ ...docks, slotIndex: 0 }] })],
    ['a fractional slot', withRefinery({ slotIndex: 4.5 })],
    ['two buildings in one slot', withRefinery({ slotIndex: 1 })],
    ['buildings out of slot order', withState({ buildings: [refinery, docks] })],
    ['one id twice', withRefinery({ id: docks.id })],
    ['one type twice', withRefinery({ buildingType: docks.buildingType })],
    ['a negative amount', withInventoryAmount(-1)],
    ['a fractional amount', withInventoryAmount(12.5)],
    ['an amount above the safe integer range', withInventoryAmount(Number.MAX_SAFE_INTEGER + 1)],
    ['an infinite amount', withInventoryAmount(Infinity)],
    ['a NaN amount', withInventoryAmount(Number.NaN)],
    ['a negative wallet', withState({ walletCredits: -1 })],
    ['a fractional wallet', withState({ walletCredits: 0.5 })],
    ['a negative transit balance', withState({ transitCredits: -1 })],
    [
      'a transit balance below what the outbound trips release',
      withState({ tradeTrips: [outbound], transitCredits: EXAMPLE_TRIP_TRANSIT_CREDITS - 1 }),
    ],
    [
      'one trip id twice',
      withState({
        tradeTrips: [outbound, outbound],
        transitCredits: 2 * EXAMPLE_TRIP_TRANSIT_CREDITS,
      }),
    ],
    ['an unknown trip phase', withTrip({ phase: 'lost' as TradeTrip['phase'] })],
    ['a fractional trip instant', withTrip({ launchedAt: 100.5 })],
    ['an arrival before the launch', withTrip({ arriveAt: 50, returnAt: 0 })],
    ['a return leg longer than the outbound leg', withTrip({ returnAt: 2_000 })],
    ['a trip returning before its arrival', withTrip({ phase: 'returning' })],
    ['a trip completed before its return', withTrip({ phase: 'completed' })],
    ['a trip with no line', withTrip({ lines: [] })],
    [
      'a trip with two lines of one commodity',
      withTrip({ lines: [...EXAMPLE_TRIP_LINES, { ...EXAMPLE_TRIP_LINES[1]!, side: 'sale' }] }),
    ],
    ['an unknown side', withTripLine({ side: 'gift' as HubTradeTripLine['side'] })],
    ['a line of zero units', withTripLine({ quantity: 0 })],
    ['a fractional line quantity', withTripLine({ quantity: 1.5 })],
    ['a negative line total', withTripLine({ totalCredits: -1, commissionCredits: 0 })],
    ['a fractional commission', withTripLine({ commissionCredits: 0.5 })],
    ['a commission above the total', withTripLine({ commissionCredits: 50_000 })],
    [
      'a purchase with a commission',
      withTrip({ lines: [{ ...EXAMPLE_TRIP_LINES[1]!, commissionCredits: 1 }] }),
    ],
    [
      'a transit balance below the reward of an outbound delivery trip',
      withState({ tradeTrips: [delivery], transitCredits: EXAMPLE_DELIVERY_REWARD_CREDITS - 1 }),
    ],
    ['a delivery trip home before it meets the cycler', withDelivery({ returnAt: 999 })],
    ['a delivery trip that meets the cycler before it leaves', withDelivery({ arriveAt: 99 })],
    ['a delivery trip without a contract week', withDelivery({ contractWeekId: '' })],
    [
      'a delivery trip with a meeting point that is not finite',
      withDelivery({ meetingPoint: { x: Number.NaN, y: 0 } }),
    ],
    ['a delivery line without a contract', withDeliveryLine({ contractId: '' })],
    ['a delivery line with a commission', withDeliveryLine({ commissionCredits: 1 })],
    [
      'a delivery trip with two lines for one contract',
      withDeliveryLine({ contractId: EXAMPLE_DELIVERY_LINES[1]!.contractId }),
    ],
    [
      'a sale line on a delivery trip',
      withDelivery({
        lines: [
          ...EXAMPLE_DELIVERY_LINES,
          EXAMPLE_TRIP_LINES[0] as TradeTripLine as DeliveryTripLine,
        ],
      }),
    ],
    [
      'a delivery line on a trip to a hub',
      withTrip({
        lines: [EXAMPLE_DELIVERY_LINES[0] as TradeTripLine as HubTradeTripLine],
        phase: 'outbound',
      }),
    ],
    [
      'a remainder of a resource without a row',
      withState({ consumptionRemainders: new Map([['carbon_materials', 5]]) }),
    ],
    ['a zero remainder', withState({ consumptionRemainders: new Map([['water', 0]]) })],
    [
      'a remainder of a whole unit',
      withState({ consumptionRemainders: new Map([['water', 1_000_000]]) }),
    ],
    ['a fractional remainder', withState({ consumptionRemainders: new Map([['water', 1.5]]) })],
  ])('refuses %s with invalid_station_state', (_name, state) => {
    expectDomainError(() => assertStationState(state), 'invalid_station_state')
  })
})
