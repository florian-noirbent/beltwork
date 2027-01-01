import { describe, expect, it } from 'vitest'
import { launchMiningOperation } from '../mining/transitions.js'
import { blockedJob, factoryBuilding, storageBuilding } from '../test-support/factory-jobs.js'
import { quantityMap } from '../test-support/quantity-map.js'
import { testMiningRig, testStationRules as rules } from '../test-support/station-rules.js'
import { nextChangeAt } from './next-change.js'
import { simulateStation } from './simulate.js'
import {
  assertStationState,
  replaceMiningOperation,
  withMiningOperation,
  type StationBuildingState,
  type StationState,
} from './state.js'

const START = Date.UTC(2027, 0, 4)
const SECOND = 1_000
// 300 map units at 300 per minute: one minute each way. 600 units at 60 per minute: ten minutes.
const ARRIVAL = START + 60 * SECOND
const MINING_END = ARRIVAL + 600 * SECOND
const HOME = MINING_END + 60 * SECOND
// 600 units of a common chondrite: 55 % metals, 25 % carbon, 15 % water and 5 % conductors.
const CARGO = quantityMap([
  ['metals', 330],
  ['carbon_materials', 150],
  ['water', 90],
  ['conductors', 30],
])

function station(buildings: readonly StationBuildingState[]): StationState {
  return {
    id: 'station-1',
    playerId: 'player-1',
    position: { x: 0, y: 0 },
    course: null,
    lastSimulatedAt: START,
    buildings,
    inventory: quantityMap([]),
    tradeTrips: [],
    walletCredits: 0,
    transitCredits: 0,
    vipUntil: null,
    waitingBuilds: [],
    waitingTrips: [],
    incomingCrates: [],
    asteroids: new Map(),
    consumptionRemainders: new Map(),
    conditions: [],
    miningOperations: [],
  }
}

/** With a rig launched at `START` to a common chondrite 300 map units away. */
function launchedFrom(state: StationState, id = 'op-1'): StationState {
  const launch = launchMiningOperation({
    id,
    at: START,
    rig: testMiningRig,
    rigSlots: 2,
    docksRateMultiplier: 1,
    activeOperations: 0,
    stationPosition: state.position,
    asteroid: {
      id: 'asteroid-1',
      templateId: 'common_chondrite',
      yieldMultiplier: 1,
      position: { x: 300, y: 0 },
      remainingUnits: 10_000,
      isDepleted: false,
    },
    estimatedAsteroidRemainingUnits: 10_000,
    stationRigAtAsteroid: false,
    stationOverCapacity: false,
    launchUnderpowered: false,
  })
  if (!launch.ok) {
    throw new Error('launch refused')
  }
  return withMiningOperation(state, launch.transition.operation)
}

describe('simulateStation with mining', () => {
  it('reports each phase end as the next change, and none once the rig is home', () => {
    const launched = launchedFrom(station([storageBuilding(6, 10)]))
    expect(nextChangeAt(launched, rules)).toBe(ARRIVAL)

    const mining = simulateStation(launched, START, ARRIVAL, rules).state
    expect(nextChangeAt(mining, rules)).toBe(MINING_END)

    const flyingHome = simulateStation(mining, ARRIVAL, MINING_END, rules).state
    expect(nextChangeAt(flyingHome, rules)).toBe(HOME)

    const home = simulateStation(flyingHome, MINING_END, HOME, rules).state
    expect(nextChangeAt(home, rules)).toBeNull()
  })

  it('credits the whole cargo at the return, with journal entries at the phase times', () => {
    const launched = launchedFrom(station([storageBuilding(6, 10)]))

    const { state, journal } = simulateStation(launched, START, HOME + 3_600 * SECOND, rules)

    expect(state.inventory).toEqual(CARGO)
    expect(state.miningOperations).toEqual([
      expect.objectContaining({ id: 'op-1', completedAt: HOME, quantity: 600 }),
    ])
    expect(journal).toEqual([
      expect.objectContaining({ kind: 'mining_rig_arrived', occurredAt: ARRIVAL }),
      expect.objectContaining({
        kind: 'mining_rig_returned',
        occurredAt: HOME,
        returnReason: 'cargo_full',
        cargo: CARGO,
      }),
    ])
  })

  it('credits nothing before the return and keeps the rig out', () => {
    const launched = launchedFrom(station([storageBuilding(6, 10)]))

    const { state } = simulateStation(launched, START, HOME - 1, rules)

    expect(state.inventory.size).toBe(0)
    expect(state.miningOperations[0]).toMatchObject({ phase: 'returning', completedAt: null })
  })

  it('starts a cycle that waited for inputs at the instant the cargo comes home', () => {
    const refinery = factoryBuilding('refinery', 3, 1, blockedJob('refine_metal_plates'))
    const launched = launchedFrom(station([refinery, storageBuilding(6, 10)]))

    const { state } = simulateStation(launched, START, HOME, rules)

    const job = state.buildings[0]?.job
    expect(job?.status).toBe('running')
    expect(job?.status === 'running' && job.cycle.startedAt).toBe(HOME)
    expect(state.inventory.get('metals')).toBe(330 - 10)
  })

  it('adds the cargo in full to a station that has no room for it', () => {
    const launched = launchedFrom(station([]))

    const { state } = simulateStation(launched, START, HOME, rules)

    expect(state.inventory).toEqual(CARGO)
  })

  it('brings several rigs home, each with its own cargo', () => {
    const launched = launchedFrom(launchedFrom(station([storageBuilding(6, 10)])), 'op-2')

    const { state, journal } = simulateStation(launched, START, HOME, rules)

    expect(state.inventory.get('metals')).toBe(2 * 330)
    expect(
      journal
        .filter((entry) => entry.kind === 'mining_rig_returned')
        .map((entry) => entry.operationId),
    ).toEqual(['op-1', 'op-2'])
  })
})

describe('the mining operations of the station aggregate', () => {
  it('keeps the operations in launch order, and refuses a state that does not', () => {
    const both = launchedFrom(launchedFrom(station([])), 'op-0')
    expect(both.miningOperations.map((operation) => operation.id)).toEqual(['op-0', 'op-1'])
    expect(() => assertStationState(both)).not.toThrow()

    const reversed = { ...both, miningOperations: [...both.miningOperations].reverse() }
    expect(() => assertStationState(reversed)).toThrow(/ascending launch order/)
  })

  it('replaces one operation by id, and refuses an id the station does not have', () => {
    const launched = launchedFrom(station([]))
    const operation = launched.miningOperations[0]!
    const changed = { ...operation, quantity: 5 }

    expect(replaceMiningOperation(launched, changed).miningOperations).toEqual([changed])
    expect(() => replaceMiningOperation(launched, { ...operation, id: 'op-9' })).toThrow(
      /no mining operation op-9/,
    )
  })
})
