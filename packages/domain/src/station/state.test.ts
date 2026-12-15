import { describe, expect, it } from 'vitest'
import { toQuantity, type Quantity } from '../quantity.js'
import { expectDomainError } from '../test-support/expect-domain-error.js'
import { blockedJob } from '../test-support/factory-jobs.js'
import { rigsAwayOperations } from '../test-support/mining-operations.js'
import {
  assertStationState,
  findBuiltStationBuilding,
  findStationBuilding,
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
  consumptionRemainders: new Map(),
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
