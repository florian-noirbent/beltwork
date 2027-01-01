import { describe, expect, it } from 'vitest'
import { blockedCondition, conditionRecord } from '../test-support/conditions.js'
import { expectDomainError } from '../test-support/expect-domain-error.js'
import {
  blockedJob,
  completedJob,
  factoryBuilding,
  pendingJob,
  runningJob,
  storageBuilding,
} from '../test-support/factory-jobs.js'
import { quantityMap } from '../test-support/quantity-map.js'
import { REPLAY_TERMS } from '../test-support/replay-terms.js'
import { fullSpeedStationRules as rules } from '../test-support/station-rules.js'
import { STATION_CONDITION_HOLD_MS } from './conditions.js'
import type { FactoryBlockedReason, FactoryJob } from './factory.js'
import type { StationJournalEntry } from './journal.js'
import { nextChangeAt } from './next-change.js'
import { runStartPass, simulateStation, simulateStationWithTerms } from './simulate.js'
import type { StationBuildingState, StationState } from './state.js'

const DAY = Date.UTC(2027, 0, 4)

function clock(hours: number, minutes: number, seconds: number, ms = 0): number {
  return DAY + ((hours * 60 + minutes) * 60 + seconds) * 1000 + ms
}

/** After the factories of every test station. */
const STORAGE_SLOT = 9

/**
 * With a storage building at level 1 (60 m3) after the factories, so that its small inventory is
 * within capacity.
 */
function station(
  buildings: readonly StationBuildingState[],
  inventory: Record<string, number>,
  lastSimulatedAt: number,
): StationState {
  return {
    id: 'station-1',
    playerId: 'player-1',
    position: { x: 0, y: 0 },
    course: null,
    miningOperations: [],
    lastSimulatedAt,
    buildings: [...buildings, storageBuilding(STORAGE_SLOT)],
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

function amounts(state: StationState): Record<string, number> {
  return Object.fromEntries(state.inventory)
}

function jobOf(state: StationState, buildingType: string): FactoryJob | null | undefined {
  return state.buildings.find((building) => building.buildingType === buildingType)?.job
}

/** From the state's `lastSimulatedAt`. */
function settle(state: StationState, to: number): StationState {
  return simulateStation(state, state.lastSimulatedAt, to, rules).state
}

function blockedEntry(
  buildingType: 'refinery' | 'assembler',
  blueprintId: string,
  occurredAt: number,
  reason: FactoryBlockedReason = 'missing_inputs',
): StationJournalEntry {
  return {
    kind: 'factory_blocked',
    occurredAt,
    buildingId: `b-${buildingType}`,
    buildingType,
    blueprintId,
    reason,
  }
}

function firstCycleEntry(
  buildingType: 'refinery' | 'assembler',
  blueprintId: string,
  occurredAt: number,
): StationJournalEntry {
  return {
    kind: 'factory_first_cycle_finished',
    occurredAt,
    buildingId: `b-${buildingType}`,
    buildingType,
    blueprintId,
  }
}

function batchFinishedEntry(
  buildingType: 'refinery' | 'assembler',
  blueprintId: string,
  occurredAt: number,
  cyclesCompleted: number,
): StationJournalEntry {
  return {
    kind: 'factory_batch_finished',
    occurredAt,
    buildingId: `b-${buildingType}`,
    buildingType,
    blueprintId,
    cyclesCompleted,
  }
}

/** A command at the station's `lastSimulatedAt`, then the start pass. */
function deliver(state: StationState, resourceKey: string, units: number): StationState {
  const inventory = quantityMap([
    ...state.inventory,
    [resourceKey, (state.inventory.get(resourceKey) ?? 0) + units],
  ])
  return runStartPass({ ...state, inventory }, rules).state
}

describe('ADR-0006 worked example 1: one continuous job, a block and an unblock', () => {
  const start = clock(10, 0, 0)
  const placed = station(
    [factoryBuilding('refinery', 3, 3, pendingJob('refine_metal_plates'))],
    { metals: 45 },
    start,
  )
  const started = runStartPass(placed, rules).state
  const plates = (remainder: number) => new Map([['metal_plates', remainder]])

  it('starts cycle 1 at once with the duration and output of level 3', () => {
    expect(jobOf(started, 'refinery')).toEqual(
      runningJob('refine_metal_plates', {
        startedAt: start,
        durationMs: 47_832,
        outputPermille: 1040,
      }),
    )
    expect(amounts(started)).toEqual({ metals: 35 })
  })

  it.each([
    [clock(10, 0, 47, 832), 25, 6, 240, 1],
    [clock(10, 1, 35, 664), 15, 12, 480, 2],
    [clock(10, 2, 23, 496), 5, 18, 720, 3],
  ])('at %i has %i metals and %i plates, and runs the next cycle', (at, metals, made, rest, n) => {
    const state = settle(started, at)
    expect(amounts(state)).toEqual({ metals, metal_plates: made })
    expect(jobOf(state, 'refinery')).toEqual(
      runningJob(
        'refine_metal_plates',
        { startedAt: at, durationMs: 47_832, outputPermille: 1040 },
        { cyclesCompleted: n, outputRemainders: plates(rest) },
      ),
    )
  })

  it('blocks on missing_inputs after cycle 4, with no change to come', () => {
    const blocked = settle(started, clock(10, 3, 11, 328))
    expect(amounts(blocked)).toEqual({ metals: 5, metal_plates: 24 })
    expect(jobOf(blocked, 'refinery')).toEqual(
      blockedJob('refine_metal_plates', { cyclesCompleted: 4, outputRemainders: plates(960) }),
    )
    expect(nextChangeAt(blocked, rules)).toBeNull()
    expect(settle(blocked, clock(10, 20, 0)).buildings).toBe(blocked.buildings)
  })

  it('starts cycle 5 when a rig brings 30 metals, and cycle 5 adds 7 plates', () => {
    const resumed = deliver(settle(started, clock(10, 20, 0)), 'metals', 30)
    expect(amounts(resumed)).toEqual({ metals: 25, metal_plates: 24 })
    expect(jobOf(resumed, 'refinery')?.status).toBe('running')

    const after = settle(resumed, clock(10, 20, 47, 832))
    expect(amounts(after)).toEqual({ metals: 15, metal_plates: 31 })
    expect(jobOf(after, 'refinery')).toEqual(
      runningJob(
        'refine_metal_plates',
        { startedAt: clock(10, 20, 47, 832), durationMs: 47_832, outputPermille: 1040 },
        { cyclesCompleted: 5, outputRemainders: plates(200) },
      ),
    )
  })

  it('stores cycle 2 on a settle at 10:01:00.000, and settling on from there gives the same', () => {
    const midway = settle(started, clock(10, 1, 0))
    expect(jobOf(midway, 'refinery')).toEqual(
      runningJob(
        'refine_metal_plates',
        { startedAt: clock(10, 0, 47, 832), durationMs: 47_832, outputPermille: 1040 },
        { cyclesCompleted: 1, outputRemainders: plates(240) },
      ),
    )
    expect(settle(midway, clock(10, 15, 0))).toEqual(settle(started, clock(10, 15, 0)))
  })
})

describe('ADR-0006 worked example 2: two chained factories', () => {
  const start = clock(9, 0, 0)
  const placed = station(
    [
      factoryBuilding('refinery', 3, 2, pendingJob('refine_polymer_parts')),
      factoryBuilding(
        'assembler',
        4,
        1,
        pendingJob('assemble_emergency_coolant_pack', { targetCycles: 2 }),
      ),
    ],
    { carbon_materials: 20, polymer_parts: 0, water: 100 },
    start,
  )
  const started = runStartPass(placed, rules).state

  it('starts the refinery and blocks the assembler at 09:00:00.000', () => {
    expect(jobOf(started, 'refinery')?.status).toBe('running')
    expect(jobOf(started, 'assembler')).toEqual(
      blockedJob('assemble_emergency_coolant_pack', { targetCycles: 2 }),
    )
    expect(amounts(started)).toEqual({ carbon_materials: 10, polymer_parts: 0, water: 100 })
  })

  it.each([
    [clock(9, 0, 55, 358), 0, 1, 90, undefined, 'running', 'running'],
    [clock(9, 1, 50, 716), 0, 8, 90, undefined, 'blocked', 'running'],
    [clock(9, 2, 30, 358), 0, 2, 80, 5, 'blocked', 'running'],
    [clock(9, 4, 5, 358), 0, 2, 80, 10, 'blocked', 'completed'],
  ])(
    'at %i has the amounts and states of the table',
    (at, carbon, polymer, water, coolant, refinery, assembler) => {
      const state = settle(started, at)
      expect(amounts(state)).toEqual({
        carbon_materials: carbon,
        polymer_parts: polymer,
        water,
        ...(coolant === undefined ? {} : { coolant_cells: coolant }),
      })
      expect(jobOf(state, 'refinery')?.status).toBe(refinery)
      expect(jobOf(state, 'assembler')?.status).toBe(assembler)
    },
  )

  it('starts the assembler at the instant the refinery output arrives', () => {
    const state = settle(started, clock(9, 0, 55, 358))
    const assembler = jobOf(state, 'assembler')
    expect(assembler?.status === 'running' && assembler.cycle.startedAt).toBe(clock(9, 0, 55, 358))
  })

  it('ends with the batch completed, the refinery remainder of 280 and nothing to come', () => {
    const state = settle(started, clock(9, 4, 5, 358))
    expect(jobOf(state, 'assembler')).toEqual(completedJob('assemble_emergency_coolant_pack', 2))
    expect(jobOf(state, 'refinery')).toEqual(
      blockedJob('refine_polymer_parts', {
        cyclesCompleted: 2,
        outputRemainders: new Map([['polymer_parts', 280]]),
      }),
    )
    // The record of the assembler's wait closes at the end of its hold without an entry. The
    // refinery's wait still holds.
    const closeAt = clock(9, 0, 55, 358) + STATION_CONDITION_HOLD_MS
    expect(nextChangeAt(state, rules)).toBe(closeAt)
    const closed = simulateStation(state, state.lastSimulatedAt, closeAt, rules)
    expect(closed.journal).toEqual([])
    expect(closed.state.conditions).toEqual([
      conditionRecord(blockedCondition('refinery', 'refine_polymer_parts'), clock(9, 1, 50, 716)),
    ])
    expect(nextChangeAt(closed.state, rules)).toBeNull()
  })
})

describe('ADR-0006 worked example 3: contention at one instant', () => {
  const blocked = station(
    [
      factoryBuilding('refinery', 3, 2, blockedJob('refine_coolant_cells', { targetCycles: 1 })),
      factoryBuilding('assembler', 4, 1, blockedJob('assemble_emergency_coolant_pack')),
    ],
    { water: 0, metals: 50, polymer_parts: 30 },
    clock(12, 0, 0),
  )

  it('lets the earlier slot take the water, and completes the batch with 6 coolant cells', () => {
    const resumed = deliver(blocked, 'water', 20)
    expect(amounts(resumed)).toEqual({ water: 6, metals: 46, polymer_parts: 30 })
    expect(jobOf(resumed, 'refinery')).toEqual(
      runningJob(
        'refine_coolant_cells',
        { startedAt: clock(12, 0, 0), durationMs: 80_358, outputPermille: 1020 },
        { targetCycles: 1 },
      ),
    )
    expect(jobOf(resumed, 'assembler')?.status).toBe('blocked')

    const done = settle(resumed, clock(12, 1, 20, 358))
    expect(amounts(done)).toEqual({ water: 6, metals: 46, polymer_parts: 30, coolant_cells: 6 })
    // The remainder of 120 thousandths is dropped with the batch (ADR-0006, section 3).
    expect(jobOf(done, 'refinery')).toEqual(completedJob('refine_coolant_cells', 1))
    expect(jobOf(done, 'assembler')?.status).toBe('blocked')
  })
})

describe('factory cycles in simulateStation', () => {
  const START = clock(8, 0, 0)
  const CYCLE = { startedAt: START, durationMs: 60_000, outputPermille: 1000 }
  /** 10 metals in, 6 plates out, 60 s. */
  const refineryWith = (job: FactoryJob, metals: number, level = 1) =>
    station([factoryBuilding('refinery', 3, level, job)], { metals }, START)

  it('produces nothing before the cycle ends, and applies an end at the end of the interval', () => {
    const state = refineryWith(runningJob('refine_metal_plates', CYCLE), 100)
    const before = simulateStation(state, START, START + 59_999, rules).state
    expect(before.buildings).toBe(state.buildings)
    expect(before.inventory).toBe(state.inventory)
    expect(nextChangeAt(before, rules)).toBe(START + 60_000)

    const at = settle(state, START + 60_000)
    expect(amounts(at)).toEqual({ metals: 90, metal_plates: 6 })
  })

  it.each([
    [2, 10, 2],
    [3, 5, 3],
  ])('stops a batch of %i cycles at its target over %i cycles of time', (target, cycles, made) => {
    const state = refineryWith(
      runningJob('refine_metal_plates', CYCLE, { targetCycles: target }),
      1_000,
    )
    const end = settle(state, START + cycles * 60_000)
    expect(jobOf(end, 'refinery')).toMatchObject({ status: 'completed', cyclesCompleted: made })
    expect(amounts(end)).toEqual({ metals: 1_000 - 10 * (made - 1), metal_plates: 6 * made })
    expect(nextChangeAt(end, rules)).toBeNull()
  })

  it('never completes a continuous job while inputs last', () => {
    const end = settle(
      refineryWith(runningJob('refine_metal_plates', CYCLE), 1_000),
      START + 180_000,
    )
    expect(jobOf(end, 'refinery')).toMatchObject({ status: 'running', cyclesCompleted: 3 })
    expect(amounts(end)).toEqual({ metals: 970, metal_plates: 18 })
  })

  it('blocks a job whose inputs run out instead of cancelling it, and resumes it later', () => {
    // Inputs for one more cycle: cycle 1 runs, cycle 2 runs, then the job blocks.
    const end = settle(refineryWith(runningJob('refine_metal_plates', CYCLE), 10), START + 180_000)
    expect(jobOf(end, 'refinery')).toMatchObject({
      status: 'blocked',
      blockedReason: 'missing_inputs',
      cyclesCompleted: 2,
    })
    expect(amounts(end)).toEqual({ metals: 0, metal_plates: 12 })

    const resumed = deliver(end, 'metals', 10)
    expect(jobOf(resumed, 'refinery')).toMatchObject({
      status: 'running',
      cycle: { startedAt: START + 180_000 },
    })
  })

  it('changes nothing when a completed job is settled again', () => {
    const done = settle(
      refineryWith(runningJob('refine_metal_plates', CYCLE, { targetCycles: 1 }), 0),
      START + 60_000,
    )
    const again = simulateStation(
      done,
      done.lastSimulatedAt,
      done.lastSimulatedAt + 3_600_000,
      rules,
    )
    expect(again.state.buildings).toBe(done.buildings)
    expect(again.state.inventory).toBe(done.inventory)
  })

  it('keeps a running cycle as started when its building is upgraded', () => {
    const upgrading: StationState = refineryWith(runningJob('refine_metal_plates', CYCLE), 100)
    const withUpgrade: StationState = {
      ...upgrading,
      buildings: [
        { ...upgrading.buildings[0]!, upgrade: { startedAt: START, finishAt: START + 30_000 } },
        ...upgrading.buildings.slice(1),
      ],
    }
    const end = settle(withUpgrade, START + 60_000)
    expect(end.buildings[0]?.level).toBe(2)
    // The cycle that ended kept its 60 s; the next one uses level 2.
    expect(jobOf(end, 'refinery')).toMatchObject({
      cycle: { startedAt: START + 60_000, durationMs: 53_572 },
    })
  })

  it('starts a cycle at the instant of an upgrade with the new level, and during it with the old', () => {
    const during = refineryWith(runningJob('refine_metal_plates', CYCLE), 100)
    const finishingAtCycleEnd: StationState = {
      ...during,
      buildings: [
        { ...during.buildings[0]!, upgrade: { startedAt: START, finishAt: START + 60_000 } },
        ...during.buildings.slice(1),
      ],
    }
    const finishingLater: StationState = {
      ...during,
      buildings: [
        { ...during.buildings[0]!, upgrade: { startedAt: START, finishAt: START + 60_001 } },
        ...during.buildings.slice(1),
      ],
    }
    expect(jobOf(settle(finishingAtCycleEnd, START + 60_000), 'refinery')).toMatchObject({
      cycle: { durationMs: 53_572 },
    })
    expect(jobOf(settle(finishingLater, START + 60_001), 'refinery')).toMatchObject({
      cycle: { durationMs: 60_000 },
    })
  })

  it('starts a stored pending job at lastSimulatedAt, reported as an overdue change', () => {
    const pending = refineryWith(pendingJob('refine_metal_plates'), 100)
    expect(nextChangeAt(pending, rules)).toBe(START)
    const state = simulateStation(pending, START, START, rules).state
    expect(jobOf(state, 'refinery')).toMatchObject({
      status: 'running',
      cycle: { startedAt: START },
    })
  })

  it('starts a stored blocked job that could start at lastSimulatedAt', () => {
    const blocked = refineryWith(blockedJob('refine_metal_plates'), 100)
    expect(nextChangeAt(blocked, rules)).toBe(START)
    expect(jobOf(settle(blocked, START + 1), 'refinery')).toMatchObject({
      status: 'running',
      cycle: { startedAt: START },
    })
    expect(nextChangeAt(refineryWith(blockedJob('refine_metal_plates'), 9), rules)).toBeNull()
  })

  it('keeps the remainder of the current output lines only', () => {
    const job = runningJob('refine_metal_plates', CYCLE, {
      outputRemainders: new Map([
        ['metal_plates', 500],
        ['old_output', 300],
      ]),
    })
    expect(jobOf(settle(refineryWith(job, 0), START + 60_000), 'refinery')).toMatchObject({
      outputRemainders: new Map([['metal_plates', 500]]),
    })
  })

  it('refuses a job that the rules cannot run', () => {
    const state = refineryWith(runningJob('refine_gold', CYCLE), 0)
    expectDomainError(
      () => simulateStation(state, START, START + 60_000, rules),
      'invalid_station_state',
    )
  })

  describe('the bound of the fast path', () => {
    /** Checks the fast path and compares it with the replay. */
    function settleBothWays(state: StationState, to: number): StationState {
      const fast = simulateStation(state, state.lastSimulatedAt, to, rules)
      expect(fast).toEqual(
        simulateStationWithTerms(REPLAY_TERMS, state, state.lastSimulatedAt, to, rules),
      )
      return fast.state
    }
    const withUpgrade = (state: StationState, finishAt: number): StationState => ({
      ...state,
      buildings: state.buildings.map((building, index) =>
        index === 0 ? { ...building, upgrade: { startedAt: START, finishAt } } : building,
      ),
    })
    const running = refineryWith(runningJob('refine_metal_plates', CYCLE), 1_000)

    it('leaves a cycle that ends one millisecond after the settle instant running', () => {
      const end = settleBothWays(running, START + 119_999)
      expect(jobOf(end, 'refinery')).toMatchObject({
        status: 'running',
        cyclesCompleted: 1,
        cycle: { startedAt: START + 60_000 },
      })
      expect(amounts(end)).toEqual({ metals: 990, metal_plates: 6 })
    })

    it('stops at the settle instant when the next instant of another term is later', () => {
      const end = settleBothWays(withUpgrade(running, START + 600_000), START + 150_000)
      expect(jobOf(end, 'refinery')).toMatchObject({
        cyclesCompleted: 2,
        cycle: { startedAt: START + 120_000 },
      })
      expect(amounts(end)).toEqual({ metals: 980, metal_plates: 12 })
    })

    it('leaves a cycle end at the instant of another term to that instant, after the level change', () => {
      // Cycle 1 ends alone at 60 s. Cycle 2 ends at 120 s, as the upgrade to level 2 finishes.
      const end = settleBothWays(withUpgrade(running, START + 120_000), START + 120_000)
      expect(end.buildings[0]?.level).toBe(2)
      expect(jobOf(end, 'refinery')).toMatchObject({
        cyclesCompleted: 2,
        cycle: { startedAt: START + 120_000, durationMs: 53_572 },
      })
    })

    it('ends each cycle of two factories at its own instant, and feeds the later slot at once', () => {
      // Level 1: the refinery makes 7 polymer every 62 s, the assembler takes 6 every 95 s.
      const chained = station(
        [
          factoryBuilding(
            'refinery',
            3,
            1,
            runningJob('refine_polymer_parts', {
              startedAt: START,
              durationMs: 62_000,
              outputPermille: 1000,
            }),
          ),
          factoryBuilding('assembler', 4, 1, blockedJob('assemble_emergency_coolant_pack')),
        ],
        { carbon_materials: 30, polymer_parts: 0, water: 25 },
        START,
      )
      // Refinery: ends at 62, 124, 186 and 248 s, then has no carbon. Assembler: starts at 62 s
      // with the first polymer, again at 157 s, and at 252 s has water for no third cycle.
      const end = settleBothWays(chained, START + 3_600_000)
      expect(jobOf(end, 'refinery')).toEqual(
        blockedJob('refine_polymer_parts', { cyclesCompleted: 4 }),
      )
      expect(jobOf(end, 'assembler')).toEqual(
        blockedJob('assemble_emergency_coolant_pack', { cyclesCompleted: 2 }),
      )
      expect(amounts(end)).toEqual({
        carbon_materials: 0,
        polymer_parts: 16,
        water: 5,
        coolant_cells: 10,
      })

      const midway = settleBothWays(chained, START + 157_000)
      expect(jobOf(midway, 'refinery')).toMatchObject({
        cyclesCompleted: 2,
        cycle: { startedAt: START + 124_000 },
      })
      expect(jobOf(midway, 'assembler')).toMatchObject({
        cyclesCompleted: 1,
        cycle: { startedAt: START + 157_000 },
      })
    })
  })

  it('gives the same result with and without the fast path across an upgrade', () => {
    const base = refineryWith(runningJob('refine_metal_plates', CYCLE), 3_000)
    const state: StationState = {
      ...base,
      buildings: [
        { ...base.buildings[0]!, upgrade: { startedAt: START, finishAt: START + 1_234_567 } },
        ...base.buildings.slice(1),
      ],
    }
    const end = START + 6 * 3_600_000
    const fast = simulateStation(state, START, end, rules)
    const replay = simulateStationWithTerms(REPLAY_TERMS, state, START, end, rules)
    expect(fast).toEqual(replay)
    expect(jobOf(fast.state, 'refinery')?.status).toBe('blocked')
  })
})

describe('runStartPass', () => {
  const AT = clock(7, 0, 0)

  it('returns the state itself when no job waits for the start pass', () => {
    const idle = station([factoryBuilding('refinery', 3, 1, null)], { metals: 100 }, AT)
    expect(runStartPass(idle, rules)).toEqual({ state: idle, journal: [] })
    expect(runStartPass(idle, rules).state).toBe(idle)
  })

  it('starts a new job at lastSimulatedAt or blocks it, without moving the station', () => {
    const placed = station(
      [factoryBuilding('refinery', 3, 1, pendingJob('refine_metal_plates'))],
      { metals: 9 },
      AT,
    )
    const { state, journal } = runStartPass(placed, rules)
    expect(state.lastSimulatedAt).toBe(AT)
    expect(jobOf(state, 'refinery')).toEqual(blockedJob('refine_metal_plates'))
    expect(journal).toEqual([blockedEntry('refinery', 'refine_metal_plates', AT)])
  })

  it('serves the buildings in slot order', () => {
    const contended = station(
      [
        factoryBuilding('refinery', 2, 2, pendingJob('refine_coolant_cells')),
        factoryBuilding('assembler', 5, 1, pendingJob('assemble_emergency_coolant_pack')),
      ],
      { water: 20, metals: 4, polymer_parts: 6 },
      AT,
    )
    const state = runStartPass(contended, rules).state
    expect(jobOf(state, 'refinery')?.status).toBe('running')
    expect(jobOf(state, 'assembler')?.status).toBe('blocked')
    expect(amounts(state)).toEqual({ water: 6, metals: 0, polymer_parts: 6 })
  })
})

describe('factory journal entries', () => {
  const START = clock(8, 0, 0)
  const HOUR = 3_600_000
  const CYCLE = { startedAt: START, durationMs: 60_000, outputPermille: 1000 }
  /** 10 metals in, 6 plates out, 60 s. */
  const refineryWith = (job: FactoryJob, metals: number) =>
    station([factoryBuilding('refinery', 3, 1, job)], { metals }, START)

  it('writes only the first cycle for 8 hours of continuous production with enough inputs', () => {
    const state = refineryWith(runningJob('refine_metal_plates', CYCLE), 10_000)
    const { state: end, journal } = simulateStation(state, START, START + 8 * HOUR, rules)
    expect(jobOf(end, 'refinery')).toMatchObject({ status: 'running', cyclesCompleted: 480 })
    expect(journal).toEqual([firstCycleEntry('refinery', 'refine_metal_plates', START + 60_000)])
  })

  it('writes the first cycle and one block for 8 hours in which the inputs run out once', () => {
    const state = refineryWith(runningJob('refine_metal_plates', CYCLE), 1_000)
    const { journal } = simulateStation(state, START, START + 8 * HOUR, rules)
    // 1 000 metals are 100 cycles after the running one: the job blocks at the end of cycle 101.
    expect(journal).toEqual([
      firstCycleEntry('refinery', 'refine_metal_plates', START + 60_000),
      blockedEntry('refinery', 'refine_metal_plates', START + 101 * 60_000),
    ])
  })

  it('writes the same entries with and without the fast path, and wherever the settle stops', () => {
    const state = refineryWith(runningJob('refine_metal_plates', CYCLE), 1_000)
    const end = START + 8 * HOUR
    const fast = simulateStation(state, START, end, rules)
    expect(simulateStationWithTerms(REPLAY_TERMS, state, START, end, rules).journal).toEqual(
      fast.journal,
    )
    const middle = START + 101 * 60_000 - 1
    const first = simulateStation(state, START, middle, rules)
    const second = simulateStation(first.state, middle, end, rules)
    expect([...first.journal, ...second.journal]).toEqual(fast.journal)
  })

  it('writes no first cycle for a batch of one cycle, only its end', () => {
    const state = refineryWith(runningJob('refine_metal_plates', CYCLE, { targetCycles: 1 }), 0)
    expect(simulateStation(state, START, START + HOUR, rules).journal).toEqual([
      batchFinishedEntry('refinery', 'refine_metal_plates', START + 60_000, 1),
    ])
  })

  it('writes a batch that finishes once, at the end of its last cycle', () => {
    const state = refineryWith(runningJob('refine_metal_plates', CYCLE, { targetCycles: 3 }), 1_000)
    const { journal } = simulateStation(state, START, START + 8 * HOUR, rules)
    expect(journal).toEqual([
      firstCycleEntry('refinery', 'refine_metal_plates', START + 60_000),
      batchFinishedEntry('refinery', 'refine_metal_plates', START + 180_000, 3),
    ])
  })

  it('writes the changes of ADR-0006 worked example 2, and not its later cycles', () => {
    const placed = station(
      [
        factoryBuilding('refinery', 3, 2, pendingJob('refine_polymer_parts')),
        factoryBuilding(
          'assembler',
          4,
          1,
          pendingJob('assemble_emergency_coolant_pack', { targetCycles: 2 }),
        ),
      ],
      { carbon_materials: 20, polymer_parts: 0, water: 100 },
      clock(9, 0, 0),
    )
    const started = runStartPass(placed, rules)
    expect(started.journal).toEqual([
      blockedEntry('assembler', 'assemble_emergency_coolant_pack', clock(9, 0, 0)),
    ])

    const { journal } = simulateStation(started.state, clock(9, 0, 0), clock(9, 30, 0), rules)
    expect(journal).toEqual([
      firstCycleEntry('refinery', 'refine_polymer_parts', clock(9, 0, 55, 358)),
      blockedEntry('refinery', 'refine_polymer_parts', clock(9, 1, 50, 716)),
      firstCycleEntry('assembler', 'assemble_emergency_coolant_pack', clock(9, 2, 30, 358)),
      batchFinishedEntry('assembler', 'assemble_emergency_coolant_pack', clock(9, 4, 5, 358), 2),
    ])
  })

  it('summarises the waits of a factory that a slower one feeds in one entry when they stop', () => {
    // A level 10 assembler blocks after most of its cycles and resumes at the refinery's next cycle
    // end. Each wait comes back within the hold of the one before, so the 8 hours write no entry
    // per wait. The record closes one hold after the last wait, with the summary of the waits.
    const placed = station(
      [
        factoryBuilding('refinery', 3, 1, pendingJob('refine_polymer_parts')),
        factoryBuilding(
          'assembler',
          4,
          10,
          pendingJob('assemble_emergency_coolant_pack', { targetCycles: 300 }),
        ),
      ],
      { carbon_materials: 6_000, water: 6_000 },
      START,
    )
    const started = runStartPass(placed, rules)
    expect(started.journal).toEqual([
      blockedEntry('assembler', 'assemble_emergency_coolant_pack', START),
    ])
    const end = START + 8 * HOUR
    const fast = simulateStation(started.state, START, end, rules)

    const finished = fast.journal[2]
    expect(finished).toMatchObject({ kind: 'factory_batch_finished', cyclesCompleted: 300 })
    const finishedAt = finished?.occurredAt ?? 0
    const lastWaitEnd = finishedAt - 40_290
    const closeAt = lastWaitEnd + STATION_CONDITION_HOLD_MS
    expect(fast.journal.slice(0, 2).map((entry) => entry.kind)).toEqual([
      'factory_first_cycle_finished',
      'factory_first_cycle_finished',
    ])
    expect(fast.journal.slice(2)).toEqual([
      finished,
      {
        kind: 'station_condition_cleared',
        occurredAt: closeAt,
        condition: blockedCondition('assembler', 'assemble_emergency_coolant_pack'),
        openedAt: START,
        clearedAt: lastWaitEnd,
        occurrences: 216,
      },
    ])
    expect(fast.state.conditions).toEqual([])

    expect(simulateStationWithTerms(REPLAY_TERMS, started.state, START, end, rules)).toEqual(fast)
    for (const middle of [START + HOUR, lastWaitEnd, finishedAt, closeAt - 1, closeAt]) {
      const first = simulateStation(started.state, START, middle, rules)
      const second = simulateStation(first.state, middle, end, rules)
      expect([...first.journal, ...second.journal]).toEqual(fast.journal)
      expect(second.state).toEqual(fast.state)
    }
  })

  it('writes no second entry while a blocked job retries for the same reason', () => {
    const blocked = refineryWith(blockedJob('refine_metal_plates'), 5)
    // A stored blocked job has the record of its condition, opened by the entry of its block.
    const base: StationState = {
      ...blocked,
      conditions: [conditionRecord(blockedCondition('refinery', 'refine_metal_plates'), START)],
    }
    // The upgrade completion is an instant at which the start pass tries the job again.
    const state: StationState = {
      ...base,
      buildings: [
        { ...base.buildings[0]!, upgrade: { startedAt: START, finishAt: START + HOUR } },
        ...base.buildings.slice(1),
      ],
    }
    const { state: end, journal } = simulateStation(state, START, START + 2 * HOUR, rules)
    expect(journal.map((entry) => entry.kind)).toEqual(['building_upgrade_completed'])
    expect(jobOf(end, 'refinery')).toEqual(blockedJob('refine_metal_plates'))
    // A command that adds too little for a cycle leaves the job blocked, with no entry either.
    const topped = { ...end, inventory: quantityMap([...end.inventory, ['metals', 6]]) }
    expect(runStartPass(topped, rules)).toMatchObject({ journal: [] })
  })

  it('writes an entry when the reason of a blocked job changes', () => {
    const state = refineryWith(blockedJob('refine_metal_plates', {}, 'storage_full'), 5)
    const { state: after, journal } = runStartPass(state, rules)
    expect(jobOf(after, 'refinery')).toEqual(blockedJob('refine_metal_plates'))
    expect(journal).toEqual([blockedEntry('refinery', 'refine_metal_plates', START)])
  })
})
