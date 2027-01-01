import { describe, expect, it } from 'vitest'
import {
  blockedJob,
  factoryBuilding,
  pendingJob,
  runningJob,
  storageBuilding,
} from '../test-support/factory-jobs.js'
import { quantityMap } from '../test-support/quantity-map.js'
import { REPLAY_TERMS } from '../test-support/replay-terms.js'
import { fullSpeedStationRules as rules } from '../test-support/station-rules.js'
import type { FactoryJob } from './factory.js'
import { nextChangeAt } from './next-change.js'
import { runStartPass, simulateStation, simulateStationWithTerms } from './simulate.js'
import type { StationBuildingState, StationState } from './state.js'
import { isStationOverCapacity } from './storage.js'

/**
 * A factory cycle does not start while the station is over capacity, and nothing that arrives is
 * reduced (ADR-0007, section 8). Storage at level 1 holds 60 000 000 cm3; a metal takes 800 cm3 and
 * a metal plate 1 000 cm3.
 */

const START = Date.UTC(2027, 0, 4, 10)
/** At refinery level 1. */
const CYCLE_MS = 60_000
/** Fills storage at level 1 exactly: 75 000 * 800 cm3 = 60 000 000 cm3. */
const FULL_OF_METALS = 75_000

function station(
  buildings: readonly StationBuildingState[],
  inventory: Record<string, number>,
  lastSimulatedAt = START,
): StationState {
  return {
    id: 'station-1',
    playerId: 'player-1',
    position: { x: 0, y: 0 },
    course: null,
    miningOperations: [],
    lastSimulatedAt,
    buildings,
    inventory: quantityMap(Object.entries(inventory)),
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
  }
}

function refinery(job: FactoryJob | null): StationBuildingState {
  return factoryBuilding('refinery', 3, 1, job)
}

function jobOf(state: StationState): FactoryJob | null | undefined {
  return state.buildings.find((building) => building.buildingType === 'refinery')?.job
}

function settle(state: StationState, to: number) {
  return simulateStation(state, state.lastSimulatedAt, to, rules)
}

/** Sets amounts at the station's `lastSimulatedAt`, then runs the start pass. */
function command(state: StationState, amounts: Record<string, number>): StationState {
  const inventory = quantityMap([...state.inventory, ...Object.entries(amounts)])
  return runStartPass({ ...state, inventory }, rules).state
}

describe('the storage_full block', () => {
  it('starts a new job when the station is exactly full, which is not over capacity', () => {
    const placed = station([refinery(pendingJob('refine_metal_plates')), storageBuilding(9)], {
      metals: FULL_OF_METALS,
    })
    expect(jobOf(runStartPass(placed, rules).state)?.status).toBe('running')
  })

  it('blocks a new job with storage_full one unit over capacity, and takes no input', () => {
    const placed = station([refinery(pendingJob('refine_metal_plates')), storageBuilding(9)], {
      metals: FULL_OF_METALS + 1,
    })
    const { state } = runStartPass(placed, rules)
    expect(jobOf(state)).toEqual(blockedJob('refine_metal_plates', {}, 'storage_full'))
    expect(state.inventory).toBe(placed.inventory)
  })

  it('names storage_full when the job also lacks inputs', () => {
    const placed = station([refinery(pendingJob('refine_coolant_cells')), storageBuilding(9)], {
      metal_plates: 60_001,
    })
    expect(jobOf(runStartPass(placed, rules).state)).toMatchObject({
      status: 'blocked',
      blockedReason: 'storage_full',
    })
  })

  it('blocks every job of a station without storage that holds anything', () => {
    const placed = station(
      [
        refinery(pendingJob('refine_metal_plates')),
        factoryBuilding('assembler', 4, 1, pendingJob('assemble_emergency_coolant_pack')),
      ],
      { metals: 10, polymer_parts: 6, water: 10 },
    )
    const { state } = runStartPass(placed, rules)
    expect(state.buildings.map((building) => building.job?.status)).toEqual(['blocked', 'blocked'])
    expect(state.buildings.map((building) => building.job)).toEqual([
      blockedJob('refine_metal_plates', {}, 'storage_full'),
      blockedJob('assemble_emergency_coolant_pack', {}, 'storage_full'),
    ])
  })
})

describe('what arrives is never reduced', () => {
  it('adds the full output of a cycle that ends above capacity, and then blocks', () => {
    // The storage is exactly full while the cycle runs: its inputs are already taken.
    const running = station(
      [
        refinery(
          runningJob('refine_metal_plates', {
            startedAt: START,
            durationMs: CYCLE_MS,
            outputPermille: 1000,
          }),
        ),
        storageBuilding(9),
      ],
      { metals: FULL_OF_METALS },
    )
    expect(isStationOverCapacity(running, rules)).toBe(false)

    const { state } = settle(running, START + CYCLE_MS)

    expect(Object.fromEntries(state.inventory)).toEqual({ metals: FULL_OF_METALS, metal_plates: 6 })
    expect(isStationOverCapacity(state, rules)).toBe(true)
    expect(jobOf(state)).toEqual(
      blockedJob('refine_metal_plates', { cyclesCompleted: 1 }, 'storage_full'),
    )
    expect(nextChangeAt(state, rules)).toBeNull()
  })

  it('keeps a delivery in full above capacity, and the blocked job waits', () => {
    const blocked = station(
      [refinery(blockedJob('refine_metal_plates', {}, 'storage_full')), storageBuilding(9)],
      { metals: FULL_OF_METALS + 1 },
    )
    const delivered = command(blocked, { metals: FULL_OF_METALS + 501 })
    expect(delivered.inventory.get('metals')).toBe(FULL_OF_METALS + 501)
    expect(jobOf(delivered)).toEqual(blockedJob('refine_metal_plates', {}, 'storage_full'))
  })
})

describe('the end of a storage_full block', () => {
  const overFull = station(
    [
      refinery(blockedJob('refine_metal_plates', {}, 'storage_full')),
      { ...storageBuilding(9), upgrade: { startedAt: START - 1, finishAt: START + 90_000 } },
    ],
    { metals: FULL_OF_METALS + 100 },
  )

  it('starts the job at the instant a storage upgrade raises the capacity', () => {
    expect(nextChangeAt(overFull, rules)).toBe(START + 90_000)
    expect(jobOf(settle(overFull, START + 89_999).state)?.status).toBe('blocked')

    const { state } = settle(overFull, START + 90_000)
    expect(state.buildings[1]?.level).toBe(2)
    expect(jobOf(state)).toEqual(
      runningJob('refine_metal_plates', {
        startedAt: START + 90_000,
        durationMs: CYCLE_MS,
        outputPermille: 1000,
      }),
    )
    expect(state.inventory.get('metals')).toBe(FULL_OF_METALS + 90)
  })

  it('gives the same result with and without the fast path over hours of cycles after it', () => {
    const end = START + 6 * 3_600_000
    expect(settle(overFull, end)).toEqual(
      simulateStationWithTerms(REPLAY_TERMS, overFull, START, end, rules),
    )
  })

  it('starts the job at a command that brings the station back to capacity', () => {
    const withoutUpgrade = station(
      [refinery(blockedJob('refine_metal_plates', {}, 'storage_full')), storageBuilding(9)],
      { metals: FULL_OF_METALS + 100 },
    )
    expect(jobOf(command(withoutUpgrade, { metals: FULL_OF_METALS + 1 }))?.status).toBe('blocked')
    const spent = command(withoutUpgrade, { metals: FULL_OF_METALS })
    expect(jobOf(spent)?.status).toBe('running')
    expect(spent.inventory.get('metals')).toBe(FULL_OF_METALS - 10)
  })

  it('starts a stored storage_full job that could start at lastSimulatedAt, as an overdue change', () => {
    const stale = station(
      [refinery(blockedJob('refine_metal_plates', {}, 'storage_full')), storageBuilding(9)],
      { metals: 100 },
    )
    expect(nextChangeAt(stale, rules)).toBe(START)
    expect(jobOf(settle(stale, START).state)?.status).toBe('running')
  })

  it('reports no change for a storage_full job while the capacity cannot change', () => {
    const waiting = station(
      [refinery(blockedJob('refine_metal_plates', {}, 'storage_full')), storageBuilding(9)],
      { metals: FULL_OF_METALS + 100 },
    )
    expect(nextChangeAt(waiting, rules)).toBeNull()
    expect(settle(waiting, START + 3_600_000).state.buildings).toBe(waiting.buildings)
  })
})

describe('a storage use beyond the safe integer range', () => {
  it('blocks a new job with storage_full, comparing without the tracked use', () => {
    const placed = station([refinery(pendingJob('refine_metal_plates')), storageBuilding(9)], {
      metals: 2 ** 52,
    })
    expect(jobOf(runStartPass(placed, rules).state)).toEqual(
      blockedJob('refine_metal_plates', {}, 'storage_full'),
    )
  })
})
