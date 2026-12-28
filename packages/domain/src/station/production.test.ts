import { describe, expect, it } from 'vitest'
import {
  blockedJob,
  completedJob,
  factoryBuilding,
  runningJob,
  storageBuilding,
} from '../test-support/factory-jobs.js'
import { quantityMap } from '../test-support/quantity-map.js'
import { fullSpeedStationRules as rules } from '../test-support/station-rules.js'
import type { FactoryJob } from './factory.js'
import { startFactoryJob, stopFactoryJob, type FactoryJobOrder } from './production.js'
import { runStartPass } from './simulate.js'
import type { StationBuildingState, StationState } from './state.js'

const NOW = Date.UTC(2027, 0, 4, 10)

const CONTINUOUS_PLATES: FactoryJobOrder = {
  blueprintId: 'refine_metal_plates',
  targetCycles: null,
}

/** With the given buildings and a storage building (60 m3) in slot 9. */
function station(
  buildings: readonly StationBuildingState[],
  inventory: Record<string, number>,
): StationState {
  return {
    id: 'station-1',
    playerId: 'player-1',
    position: { x: 0, y: 0 },
    lastSimulatedAt: NOW,
    buildings: [...buildings, storageBuilding(9)],
    inventory: quantityMap(Object.entries(inventory)),
    tradeTrips: [],
    walletCredits: 0,
    transitCredits: 0,
    vipUntil: null,
    waitingBuilds: [],
    waitingTrips: [],
    asteroids: new Map(),
    consumptionRemainders: new Map(),
    conditions: [],
    miningOperations: [],
  }
}

function jobOf(state: StationState, buildingId: string): FactoryJob | null | undefined {
  return state.buildings.find((building) => building.id === buildingId)?.job
}

/** At level 1, started a minute ago. */
const runningPlates = runningJob(
  'refine_metal_plates',
  { startedAt: NOW - 60_000, durationMs: 120_000, outputPermille: 1000 },
  { cyclesCompleted: 3, outputRemainders: new Map([['metal_plates', 400]]) },
)

describe('startFactoryJob', () => {
  it('places a pending continuous job that the start pass then runs', () => {
    const placed = startFactoryJob(
      station([factoryBuilding('refinery', 3, 1, null)], { metals: 25 }),
      'b-refinery',
      CONTINUOUS_PLATES,
      rules,
    )

    expect(placed.ok).toBe(true)
    if (!placed.ok) return
    expect(jobOf(placed.state, 'b-refinery')).toEqual({
      status: 'pending',
      blueprintId: 'refine_metal_plates',
      targetCycles: null,
      cyclesCompleted: 0,
      outputRemainders: new Map(),
    })

    const started = runStartPass(placed.state, rules).state
    expect(jobOf(started, 'b-refinery')).toMatchObject({
      status: 'running',
      cycle: { startedAt: NOW, durationMs: 60_000, outputPermille: 1000 },
    })
    expect(started.inventory.get('metals')).toBe(15)
  })

  it('is never refused for missing inputs: the start pass blocks the job', () => {
    const placed = startFactoryJob(
      station([factoryBuilding('refinery', 3, 1, null)], {}),
      'b-refinery',
      { blueprintId: 'refine_metal_plates', targetCycles: 5 },
      rules,
    )

    expect(placed.ok).toBe(true)
    if (!placed.ok) return
    expect(jobOf(runStartPass(placed.state, rules).state, 'b-refinery')).toMatchObject({
      status: 'blocked',
      blockedReason: 'missing_inputs',
      targetCycles: 5,
    })
  })

  it('replaces a running job as if it were stopped: its inputs come back, its remainder goes', () => {
    const before = station([factoryBuilding('refinery', 3, 1, runningPlates)], { metals: 2 })

    const placed = startFactoryJob(
      before,
      'b-refinery',
      { blueprintId: 'refine_polymer_parts', targetCycles: 2 },
      rules,
    )

    expect(placed.ok).toBe(true)
    if (!placed.ok) return
    expect(placed.state.inventory.get('metals')).toBe(12)
    expect(jobOf(placed.state, 'b-refinery')).toEqual({
      status: 'pending',
      blueprintId: 'refine_polymer_parts',
      targetCycles: 2,
      cyclesCompleted: 0,
      outputRemainders: new Map(),
    })
    expect(before.inventory.get('metals')).toBe(2)
  })

  it('replaces a completed job and starts the same blueprint again from zero', () => {
    const placed = startFactoryJob(
      station([factoryBuilding('refinery', 3, 1, completedJob('refine_metal_plates', 4))], {
        metals: 10,
      }),
      'b-refinery',
      { blueprintId: 'refine_metal_plates', targetCycles: 4 },
      rules,
    )

    expect(placed.ok).toBe(true)
    if (!placed.ok) return
    expect(jobOf(placed.state, 'b-refinery')).toMatchObject({
      status: 'pending',
      cyclesCompleted: 0,
    })
    expect(placed.state.inventory.get('metals')).toBe(10)
  })

  it('accepts a building whose upgrade runs, at the level it has', () => {
    const upgrading: StationBuildingState = {
      ...factoryBuilding('refinery', 3, 1, null),
      upgrade: { startedAt: NOW - 1000, finishAt: NOW + 60_000 },
    }

    expect(
      startFactoryJob(station([upgrading], {}), 'b-refinery', CONTINUOUS_PLATES, rules).ok,
    ).toBe(true)
    expect(
      startFactoryJob(
        station([upgrading], {}),
        'b-refinery',
        { blueprintId: 'refine_coolant_cells', targetCycles: null },
        rules,
      ),
    ).toEqual({ ok: false, refusal: { code: 'building_level_too_low' } })
  })

  it('accepts a batch of exactly the largest size', () => {
    expect(
      startFactoryJob(
        station([factoryBuilding('refinery', 3, 1, null)], {}),
        'b-refinery',
        { blueprintId: 'refine_metal_plates', targetCycles: rules.maxBatchCycles },
        rules,
      ).ok,
    ).toBe(true)
  })

  const underConstruction: StationBuildingState = {
    id: 'b-refinery',
    buildingType: 'refinery',
    slotIndex: 3,
    level: 0,
    upgrade: { startedAt: NOW - 1000, finishAt: NOW + 60_000 },
    job: null,
  }

  const refinery = factoryBuilding('refinery', 3, 1, null)

  it.each<[string, readonly StationBuildingState[], string, FactoryJobOrder, string]>([
    ['an unknown building', [refinery], 'b-other', CONTINUOUS_PLATES, 'building_not_found'],
    [
      'an unknown blueprint',
      [refinery],
      'b-refinery',
      { blueprintId: 'refine_gold', targetCycles: null },
      'blueprint_not_found',
    ],
    [
      'a blueprint of another building type',
      [refinery],
      'b-refinery',
      { blueprintId: 'assemble_emergency_coolant_pack', targetCycles: null },
      'blueprint_not_runnable_in_building',
    ],
    [
      'a building that runs no blueprint',
      [],
      'b-storage',
      CONTINUOUS_PLATES,
      'blueprint_not_runnable_in_building',
    ],
    [
      'a building under construction',
      [underConstruction],
      'b-refinery',
      CONTINUOUS_PLATES,
      'building_under_construction',
    ],
    [
      'a level below building_level_min',
      [refinery],
      'b-refinery',
      { blueprintId: 'refine_coolant_cells', targetCycles: null },
      'building_level_too_low',
    ],
    [
      'a batch of zero cycles',
      [refinery],
      'b-refinery',
      { blueprintId: 'refine_metal_plates', targetCycles: 0 },
      'invalid_batch_count',
    ],
    [
      'a batch above the largest size',
      [refinery],
      'b-refinery',
      { blueprintId: 'refine_metal_plates', targetCycles: rules.maxBatchCycles + 1 },
      'invalid_batch_count',
    ],
    [
      'a batch that is not whole',
      [refinery],
      'b-refinery',
      { blueprintId: 'refine_metal_plates', targetCycles: 1.5 },
      'invalid_batch_count',
    ],
  ])('refuses %s', (_name, buildings, buildingId, order, code) => {
    expect(startFactoryJob(station(buildings, {}), buildingId, order, rules)).toEqual({
      ok: false,
      refusal: { code },
    })
  })
})

describe('stopFactoryJob', () => {
  it('removes a running job and returns the inputs of its cycle, but not its outputs', () => {
    const before = station([factoryBuilding('refinery', 3, 1, runningPlates)], { metals: 0 })

    const stopped = stopFactoryJob(before, 'b-refinery', rules)

    expect(stopped.ok).toBe(true)
    if (!stopped.ok) return
    expect(jobOf(stopped.state, 'b-refinery')).toBeNull()
    expect(stopped.state.inventory.get('metals')).toBe(10)
    expect(stopped.state.inventory.get('metal_plates')).toBeUndefined()
  })

  it('returns inputs that the start pass then gives to a blocked job', () => {
    const coolantCycle = runningJob('refine_coolant_cells', {
      startedAt: NOW - 1000,
      durationMs: 80_358,
      outputPermille: 1020,
    })
    const before = station(
      [
        factoryBuilding('refinery', 3, 2, coolantCycle),
        factoryBuilding('assembler', 4, 1, blockedJob('assemble_emergency_coolant_pack')),
      ],
      { polymer_parts: 6, water: 0, metals: 0 },
    )

    const stopped = stopFactoryJob(before, 'b-refinery', rules)

    expect(stopped.ok).toBe(true)
    if (!stopped.ok) return
    const after = runStartPass(stopped.state, rules).state
    expect(jobOf(after, 'b-assembler')).toMatchObject({
      status: 'running',
      cycle: { startedAt: NOW },
    })
    expect(Object.fromEntries(after.inventory)).toEqual({ polymer_parts: 0, water: 4, metals: 4 })
  })

  it('adds the returned inputs to a resource the station holds none of', () => {
    const stopped = stopFactoryJob(
      station([factoryBuilding('refinery', 3, 1, runningPlates)], {}),
      'b-refinery',
      rules,
    )

    expect(stopped.ok && Object.fromEntries(stopped.state.inventory)).toEqual({ metals: 10 })
  })

  it('removes a blocked job and clears a completed one without touching the inventory', () => {
    for (const job of [blockedJob('refine_metal_plates'), completedJob('refine_metal_plates', 2)]) {
      const before = station([factoryBuilding('refinery', 3, 1, job)], { metals: 3 })

      const stopped = stopFactoryJob(before, 'b-refinery', rules)

      expect(stopped.ok).toBe(true)
      if (!stopped.ok) return
      expect(jobOf(stopped.state, 'b-refinery')).toBeNull()
      expect(stopped.state.inventory).toBe(before.inventory)
    }
  })

  it('refuses an unknown building and a building without a job', () => {
    const state = station([factoryBuilding('refinery', 3, 1, null)], {})

    expect(stopFactoryJob(state, 'b-other', rules)).toEqual({
      ok: false,
      refusal: { code: 'building_not_found' },
    })
    expect(stopFactoryJob(state, 'b-refinery', rules)).toEqual({
      ok: false,
      refusal: { code: 'factory_job_not_found' },
    })
  })
})
