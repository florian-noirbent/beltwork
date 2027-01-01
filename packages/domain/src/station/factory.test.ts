import { describe, expect, it } from 'vitest'
import { expectDomainError } from '../test-support/expect-domain-error.js'
import {
  blockedJob,
  completedJob,
  factoryBuilding,
  pendingJob,
  runningJob,
} from '../test-support/factory-jobs.js'
import { quantityMap } from '../test-support/quantity-map.js'
import { testStationRules } from '../test-support/station-rules.js'
import {
  cycleOutput,
  factoryCycleDurationMs,
  factoryCycleParameters,
  FULL_STATION_PERMILLE,
  factoryOutputPermille,
  factoryStartBlocker,
  removeUnrunnableFactoryJobs,
  type FactoryJob,
} from './factory.js'
import type { FactoryBlueprint } from './rules.js'
import { assertStationState, type StationState } from './state.js'

const METAL_PLATES = testStationRules.blueprints.get('refine_metal_plates') as FactoryBlueprint
const COOLANT_CELLS = testStationRules.blueprints.get('refine_coolant_cells') as FactoryBlueprint
const REFINERY = testStationRules.factoryBuildings.get('refinery')
const ASSEMBLER = testStationRules.factoryBuildings.get('assembler')

const cycle = { startedAt: 1_000, durationMs: 60_000, outputPermille: 1000 }

function stationWithJob(
  job: FactoryJob | null,
  buildingType: 'refinery' | 'assembler' = 'refinery',
) {
  const state: StationState = {
    id: 'station-1',
    playerId: 'player-1',
    position: { x: 0, y: 0 },
    course: null,
    miningOperations: [],
    lastSimulatedAt: 1_000,
    buildings: [factoryBuilding(buildingType, 3, 2, job)],
    inventory: quantityMap([['metals', 50]]),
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
  return state
}

describe('factoryCycleDurationMs', () => {
  it.each([
    ['Metal Plating at refinery level 3', 60, 1.12 ** 2, 47_832],
    ['Polymer Forming at refinery level 2', 62, 1.12, 55_358],
    ['Coolant Cell Filling at refinery level 2', 90, 1.12, 80_358],
    ['Emergency Coolant Pack at assembler level 1', 95, 1, 95_000],
  ])('gives the duration of ADR-0006 for %s', (_name, baseSec, speed, expected) => {
    expect(factoryCycleDurationMs(baseSec, speed, 1000)).toBe(expected)
  })

  it('rounds up, divides by the station factor, and never gives less than 1 ms', () => {
    expect(factoryCycleDurationMs(1, 3, 1000)).toBe(334)
    expect(factoryCycleDurationMs(60, 1, 500)).toBe(120_000)
    expect(factoryCycleDurationMs(0.000_1, 1, 1000)).toBe(1)
  })
})

describe('factoryOutputPermille', () => {
  it('rounds the efficiency to whole thousandths', () => {
    expect(factoryOutputPermille(1)).toBe(1000)
    expect(factoryOutputPermille(1.02)).toBe(1020)
    expect(factoryOutputPermille(1.02 ** 2)).toBe(1040)
    expect(factoryOutputPermille(1.0004)).toBe(1000)
  })
})

describe('factoryCycleParameters', () => {
  it('reads speed and efficiency at the level, and an efficiency of 1 without the stat', () => {
    expect(
      REFINERY && factoryCycleParameters(METAL_PLATES, REFINERY, 3, FULL_STATION_PERMILLE),
    ).toEqual({
      durationMs: 47_832,
      outputPermille: 1040,
    })
    const pack = testStationRules.blueprints.get('assemble_emergency_coolant_pack')
    expect(
      pack && ASSEMBLER && factoryCycleParameters(pack, ASSEMBLER, 1, FULL_STATION_PERMILLE),
    ).toEqual({
      durationMs: 95_000,
      outputPermille: 1000,
    })
  })
})

describe('cycleOutput', () => {
  it('adds the whole units and keeps the thousandths', () => {
    expect(cycleOutput(6, 1040, 0)).toEqual({ added: 6, remainder: 240 })
    expect(cycleOutput(6, 1040, 960)).toEqual({ added: 7, remainder: 200 })
    expect(cycleOutput(5, 1000, 0)).toEqual({ added: 5, remainder: 0 })
  })

  it('produces floor(n * amount * permille / 1000) units over n cycles', () => {
    let remainder = 0
    let total = 0
    for (let n = 1; n <= 50; n += 1) {
      const result = cycleOutput(7, 1020, remainder)
      remainder = result.remainder
      total += result.added
      expect(total).toBe(Math.floor((n * 7 * 1020) / 1000))
    }
  })
})

describe('factoryStartBlocker', () => {
  const amounts = (entries: Record<string, number>) => (line: { resourceKey: string }) =>
    entries[line.resourceKey] ?? 0

  it('lets a cycle start when every input is there and the station is within capacity', () => {
    expect(
      factoryStartBlocker(COOLANT_CELLS.inputs, amounts({ water: 14, metals: 4 }), false),
    ).toBeNull()
  })

  it('blocks on missing_inputs when one input is short or absent', () => {
    expect(
      factoryStartBlocker(COOLANT_CELLS.inputs, amounts({ water: 13, metals: 4 }), false),
    ).toBe('missing_inputs')
    expect(factoryStartBlocker(COOLANT_CELLS.inputs, amounts({ water: 14 }), false)).toBe(
      'missing_inputs',
    )
  })

  it('blocks on storage_full over capacity, also when an input is missing', () => {
    expect(factoryStartBlocker(COOLANT_CELLS.inputs, amounts({ water: 14, metals: 4 }), true)).toBe(
      'storage_full',
    )
    expect(factoryStartBlocker(COOLANT_CELLS.inputs, amounts({}), true)).toBe('storage_full')
  })
})

describe('assertStationState on factory jobs', () => {
  it('accepts running, blocked, completed and no jobs', () => {
    for (const job of [
      null,
      runningJob('refine_metal_plates', cycle, { outputRemainders: new Map([['x', 999]]) }),
      blockedJob('refine_metal_plates', { targetCycles: 3, cyclesCompleted: 2 }),
      completedJob('refine_metal_plates', 3),
    ]) {
      expect(() => assertStationState(stationWithJob(job))).not.toThrow()
    }
  })

  it.each<[string, FactoryJob]>([
    ['a pending job', pendingJob('refine_metal_plates')],
    ['an empty blueprint id', blockedJob('')],
    ['a fractional cycle count', blockedJob('refine_metal_plates', { cyclesCompleted: 1.5 })],
    ['a target of zero', blockedJob('refine_metal_plates', { targetCycles: 0 })],
    [
      'a running job at its target',
      runningJob('refine_metal_plates', cycle, { targetCycles: 2, cyclesCompleted: 2 }),
    ],
    [
      'a completed job before its target',
      { ...completedJob('refine_metal_plates', 2), cyclesCompleted: 1 },
    ],
    [
      'a completed continuous job',
      { ...completedJob('refine_metal_plates', 2), targetCycles: null },
    ],
    [
      'a remainder of a whole unit',
      blockedJob('refine_metal_plates', { outputRemainders: new Map([['metal_plates', 1000]]) }),
    ],
    [
      'a negative remainder',
      blockedJob('refine_metal_plates', { outputRemainders: new Map([['metal_plates', -1]]) }),
    ],
    [
      'an unknown blocked reason',
      { ...blockedJob('refine_metal_plates'), blockedReason: 'too_hot' } as unknown as FactoryJob,
    ],
    [
      'a cycle of zero milliseconds',
      runningJob('refine_metal_plates', { ...cycle, durationMs: 0 }),
    ],
    ['a fractional cycle start', runningJob('refine_metal_plates', { ...cycle, startedAt: 0.5 })],
    [
      'a negative output efficiency',
      runningJob('refine_metal_plates', { ...cycle, outputPermille: -1 }),
    ],
  ])('refuses %s with invalid_station_state', (_name, job) => {
    expectDomainError(() => assertStationState(stationWithJob(job)), 'invalid_station_state')
  })
})

describe('removeUnrunnableFactoryJobs', () => {
  it('returns the state itself when the config runs every job', () => {
    const state = stationWithJob(runningJob('refine_metal_plates', cycle))
    expect(removeUnrunnableFactoryJobs(state, testStationRules)).toBe(state)
  })

  it('removes a job whose blueprint is gone or runs in another building', () => {
    for (const state of [
      stationWithJob(runningJob('refine_gold', cycle)),
      stationWithJob(blockedJob('refine_metal_plates'), 'assembler'),
    ]) {
      const cleaned = removeUnrunnableFactoryJobs(state, testStationRules)
      expect(cleaned.buildings.map((building) => building.job)).toEqual([null])
      expect(cleaned.inventory).toBe(state.inventory)
    }
  })
})
