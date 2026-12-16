import { describe, expect, it } from 'vitest'
import { blockedCondition, conditionRecord } from '../test-support/conditions.js'
import { expectDomainError } from '../test-support/expect-domain-error.js'
import {
  blockedJob,
  completedJob,
  factoryBuilding,
  pendingJob,
  stationBuilding,
  storageBuilding,
} from '../test-support/factory-jobs.js'
import { quantityMap } from '../test-support/quantity-map.js'
import { REPLAY_TERMS } from '../test-support/replay-terms.js'
import { testStationRules as rules } from '../test-support/station-rules.js'
import {
  observeStationConditions,
  STATION_CONDITION_HOLD_MS,
  stationConditionKey,
  StationConditionWatch,
  writesClearedEntry,
  type ObservedStationCondition,
  type ResourceDryCondition,
  type StationCondition,
  type StationThrottledCondition,
  type StorageOverCapacityCondition,
} from './conditions.js'
import type { StationJournalEntry } from './journal.js'
import { nextChangeAt } from './next-change.js'
import { runStartPass, simulateStation, simulateStationWithTerms } from './simulate.js'
import { assertStationState, type StationBuildingState, type StationState } from './state.js'

const START = Date.UTC(2027, 0, 4, 8)
const HOLD = STATION_CONDITION_HOLD_MS
const HOUR = 3_600_000

const THROTTLED: StationThrottledCondition = { kind: 'station_throttled' }
const OVER_CAPACITY: StorageOverCapacityCondition = { kind: 'storage_over_capacity' }
const WATER_DRY: ResourceDryCondition = { kind: 'resource_dry', resourceKey: 'water' }
const ASSEMBLER_WAITS = blockedCondition('assembler', 'assemble_emergency_coolant_pack')

function station(
  buildings: readonly StationBuildingState[],
  inventory: Record<string, number>,
  lastSimulatedAt = START,
): StationState {
  return {
    id: 'station-1',
    playerId: 'player-1',
    position: { x: 0, y: 0 },
    miningOperations: [],
    lastSimulatedAt,
    buildings,
    inventory: quantityMap(Object.entries(inventory)),
    tradeTrips: [],
    walletCredits: 0,
    transitCredits: 0,
    consumptionRemainders: new Map(),
    conditions: [],
  }
}

/** A condition that holds, observed with the warning that carries only the condition. */
function seen(condition: Exclude<StationCondition, { kind: 'station_throttled' }>) {
  return { key: stationConditionKey(condition), condition, warning: condition }
}

/** A command at the station's instant that adds units, then runs the start pass. */
function deliver(state: StationState, resourceKey: string, units: number) {
  const inventory = quantityMap([
    ...state.inventory,
    [resourceKey, (state.inventory.get(resourceKey) ?? 0) + units],
  ])
  return runStartPass({ ...state, inventory }, rules)
}

/**
 * Checks that the journal and the state of `[from, end]` do not depend on the fast path or on
 * where the settle stops.
 */
function expectSplitInvariant(state: StationState, end: number, cuts: readonly number[]): void {
  const once = simulateStation(state, state.lastSimulatedAt, end, rules)
  expect(simulateStationWithTerms(REPLAY_TERMS, state, state.lastSimulatedAt, end, rules)).toEqual(
    once,
  )
  for (const cut of cuts) {
    const first = simulateStation(state, state.lastSimulatedAt, cut, rules)
    const second = simulateStation(first.state, cut, end, rules)
    expect([...first.journal, ...second.journal]).toEqual(once.journal)
    expect(second.state).toEqual(once.state)
  }
}

describe('stationConditionKey', () => {
  it('tells conditions apart by kind and subject', () => {
    expect(stationConditionKey(THROTTLED)).toBe('station_throttled')
    expect(stationConditionKey(OVER_CAPACITY)).toBe('storage_over_capacity')
    expect(stationConditionKey(WATER_DRY)).toBe('resource_dry:water')
    expect(stationConditionKey(ASSEMBLER_WAITS)).toBe(
      'factory_blocked:b-assembler:assemble_emergency_coolant_pack:missing_inputs',
    )
  })
})

describe('StationConditionWatch', () => {
  const observe = (
    watch: StationConditionWatch,
    at: number,
    conditions: readonly ObservedStationCondition[],
  ) => watch.observeAt(at, conditions)

  it('writes the warning when a condition begins, and none while it holds', () => {
    const watch = StationConditionWatch.open([])
    expect(observe(watch, START, [seen(WATER_DRY)])).toEqual([
      { kind: 'resource_dry', occurredAt: START, resourceKey: 'water' },
    ])
    expect(observe(watch, START + 1_000, [seen(WATER_DRY)])).toEqual([])
    expect(watch.toRecords()).toEqual([conditionRecord(WATER_DRY, START)])
    expect(watch.nextCloseAt()).toBeNull()
  })

  it('clears a condition that no longer holds, and continues it when it comes back within the hold', () => {
    const watch = StationConditionWatch.open([conditionRecord(OVER_CAPACITY, START)])
    expect(observe(watch, START + 1_000, [])).toEqual([])
    expect(watch.toRecords()).toEqual([conditionRecord(OVER_CAPACITY, START, START + 1_000)])
    expect(watch.nextCloseAt()).toBe(START + 1_000 + HOLD)

    expect(observe(watch, START + 1_000 + HOLD - 1, [seen(OVER_CAPACITY)])).toEqual([])
    expect(watch.toRecords()).toEqual([conditionRecord(OVER_CAPACITY, START, null, 2)])
    expect(watch.nextCloseAt()).toBeNull()
  })

  it('closes a record at the end of its hold with its summary, before it observes the instant', () => {
    const watch = StationConditionWatch.open([
      conditionRecord(OVER_CAPACITY, START, START + 5_000, 3),
    ])
    const closeAt = START + 5_000 + HOLD
    expect(observe(watch, closeAt - 1, [])).toEqual([])
    // The condition begins again at the very end of the hold: a new record, with its warning.
    expect(observe(watch, closeAt, [seen(OVER_CAPACITY)])).toEqual([
      {
        kind: 'station_condition_cleared',
        occurredAt: closeAt,
        condition: OVER_CAPACITY,
        openedAt: START,
        clearedAt: START + 5_000,
        occurrences: 3,
      },
      { kind: 'storage_over_capacity', occurredAt: closeAt },
    ])
    expect(watch.toRecords()).toEqual([conditionRecord(OVER_CAPACITY, closeAt)])
  })

  it('summarises a factory block only when it came back', () => {
    expect(writesClearedEntry(conditionRecord(ASSEMBLER_WAITS, START, START, 1))).toBe(false)
    expect(writesClearedEntry(conditionRecord(ASSEMBLER_WAITS, START, START, 2))).toBe(true)
    expect(writesClearedEntry(conditionRecord(WATER_DRY, START, START, 1))).toBe(true)

    const watch = StationConditionWatch.open([
      conditionRecord(ASSEMBLER_WAITS, START, START + 10),
      conditionRecord(OVER_CAPACITY, START, START + 10),
    ])
    expect(observe(watch, START + 10 + HOLD, [])).toEqual([
      {
        kind: 'station_condition_cleared',
        occurredAt: START + 10 + HOLD,
        condition: OVER_CAPACITY,
        openedAt: START,
        clearedAt: START + 10,
        occurrences: 1,
      },
    ])
    expect(watch.toRecords()).toEqual([])
    expect(watch.hasChanged()).toBe(true)
  })

  it('keeps its records in key order and reports no change when nothing changed', () => {
    const watch = StationConditionWatch.open([])
    observe(watch, START, [seen(WATER_DRY), seen(ASSEMBLER_WAITS), seen(OVER_CAPACITY)])
    expect(watch.toRecords().map((record) => record.condition)).toEqual([
      ASSEMBLER_WAITS,
      WATER_DRY,
      OVER_CAPACITY,
    ])
    const again = StationConditionWatch.open(watch.toRecords())
    observe(again, START + 1, [seen(WATER_DRY), seen(ASSEMBLER_WAITS), seen(OVER_CAPACITY)])
    expect(again.hasChanged()).toBe(false)
  })
})

describe('observeStationConditions', () => {
  it('reads the throttle only while a factory job can still run cycles', () => {
    // No reactor: no generation, so the factor is the floor of 250.
    const idle = station([storageBuilding(2)], {})
    expect(observeStationConditions(idle, rules)).toEqual([])

    const done = station(
      [
        factoryBuilding('refinery', 3, 1, completedJob('refine_metal_plates', 3)),
        storageBuilding(9),
      ],
      {},
    )
    expect(observeStationConditions(done, rules)).toEqual([])

    const waiting = station(
      [factoryBuilding('refinery', 3, 1, blockedJob('refine_metal_plates')), storageBuilding(9)],
      {},
    )
    expect(observeStationConditions(waiting, rules)).toEqual([
      {
        key: 'station_throttled',
        condition: THROTTLED,
        warning: { kind: 'station_throttled', reason: 'low_power', stationPermille: 250 },
      },
      seen(blockedCondition('refinery', 'refine_metal_plates')),
    ])
  })

  it('reads the storage over capacity and the dry resources', () => {
    // No storage: any unit is over capacity. The reactor burns water, and there is none.
    const dry = station([stationBuilding('fusion_reactor', 1)], { metals: 1 })
    expect(observeStationConditions(dry, rules)).toEqual([seen(OVER_CAPACITY), seen(WATER_DRY)])
  })
})

describe('assertStationState on condition records', () => {
  const base = station([storageBuilding(2)], {})

  it('accepts records in key order', () => {
    expect(() =>
      assertStationState({
        ...base,
        conditions: [
          conditionRecord(WATER_DRY, START - 10, START - 5, 2),
          conditionRecord(OVER_CAPACITY, START),
        ],
      }),
    ).not.toThrow()
  })

  it.each([
    [
      'records out of key order',
      [conditionRecord(OVER_CAPACITY, START), conditionRecord(WATER_DRY, START)],
    ],
    [
      'two records of one condition',
      [conditionRecord(WATER_DRY, START), conditionRecord(WATER_DRY, START)],
    ],
    ['a record opened after lastSimulatedAt', [conditionRecord(WATER_DRY, START + 1)]],
    ['a record cleared before it opened', [conditionRecord(WATER_DRY, START, START - 1)]],
    ['a record cleared after lastSimulatedAt', [conditionRecord(WATER_DRY, START - 1, START + 1)]],
    ['a record without occurrences', [conditionRecord(WATER_DRY, START, null, 0)]],
    [
      'a dry resource without a resource',
      [conditionRecord({ kind: 'resource_dry', resourceKey: '' }, START)],
    ],
    [
      'a block with an unknown reason',
      [
        conditionRecord(
          { ...ASSEMBLER_WAITS, reason: 'tired' } as unknown as StationCondition,
          START,
        ),
      ],
    ],
  ])('refuses %s', (_name, conditions) => {
    expectDomainError(() => assertStationState({ ...base, conditions }), 'invalid_station_state')
  })
})

describe('constraint warnings in the simulation', () => {
  it('summarises a throttle that comes and goes with the cycles over a long absence', () => {
    // The radiators at level 2 dissipate the heat of the refinery but not of both factories: the
    // station runs at 517 while the level 10 assembler runs, and at full speed while it waits for
    // the polymer parts of the slower refinery. So the throttle begins and clears at almost every
    // cycle of the assembler. Each time it comes back within the hold, so the 8 hours write one
    // warning, and its summary once the assembler's batch is done.
    const placed = station(
      [
        stationBuilding('fusion_reactor', 1),
        storageBuilding(2),
        factoryBuilding('refinery', 3, 1, pendingJob('refine_polymer_parts')),
        factoryBuilding(
          'assembler',
          4,
          10,
          pendingJob('assemble_emergency_coolant_pack', { targetCycles: 150 }),
        ),
        stationBuilding('radiators', 5, 2),
      ],
      { carbon_materials: 6_000, water: 20_000 },
    )
    const started = runStartPass(placed, rules)
    expect(started.journal.map((entry) => entry.kind)).toEqual(['factory_blocked'])
    const end = START + 8 * HOUR
    const { journal, state } = simulateStation(started.state, START, end, rules)

    // The refinery's first cycle ends at 08:01:02, and the assembler starts.
    expect(journal[0]).toEqual({
      kind: 'station_throttled',
      occurredAt: START + 62_000,
      reason: 'too_hot',
      stationPermille: 517,
    })
    const finished = journal.find((entry) => entry.kind === 'factory_batch_finished')
    const finishedAt = finished?.occurredAt ?? 0
    const cleared = journal.filter(
      (entry): entry is Extract<StationJournalEntry, { kind: 'station_condition_cleared' }> =>
        entry.kind === 'station_condition_cleared',
    )
    expect(journal.map((entry) => entry.kind)).toEqual([
      'station_throttled',
      'factory_batch_finished',
      'station_condition_cleared',
      'station_condition_cleared',
    ])
    const throttle = cleared.find((entry) => entry.condition.kind === 'station_throttled')
    expect(throttle).toMatchObject({
      occurredAt: finishedAt + HOLD,
      openedAt: START + 62_000,
      clearedAt: finishedAt,
    })
    // The throttle began once per cycle of the assembler, and so did the waits, which the start
    // pass opened: far more than the entries.
    expect(throttle?.occurrences).toBeGreaterThan(100)
    expect(cleared.find((entry) => entry.condition.kind === 'factory_blocked')).toMatchObject({
      openedAt: START,
      occurrences: throttle?.occurrences,
    })
    expect(state.conditions).toEqual([])

    expectSplitInvariant(started.state, end, [
      START + 62_000 - 1,
      START + 62_000,
      START + HOUR,
      finishedAt,
      finishedAt + HOLD - 1,
      finishedAt + HOLD,
    ])
  })

  it('warns when storage goes over capacity and tells when it is back within it', () => {
    // Storage at level 1 holds 60 m3. A delivery of metals brings the station 2 000 cm3 over it,
    // and the reactor burns its 10 water at 0.05 per second, so it fits once 2 water are burned.
    const within = station([stationBuilding('fusion_reactor', 1), storageBuilding(9)], {
      metals: 74_000,
      water: 10,
    })
    const delivered = deliver(within, 'metals', 990)
    expect(delivered.journal).toEqual([{ kind: 'storage_over_capacity', occurredAt: START }])
    const fitsAt = nextChangeAt(delivered.state, rules) ?? 0
    expect(fitsAt).toBe(START + 20_001)

    const end = START + HOUR
    const { journal, state } = simulateStation(delivered.state, START, end, rules)
    expect(journal).toEqual([
      { kind: 'resource_dry', occurredAt: START + 200_000, resourceKey: 'water' },
      {
        kind: 'station_condition_cleared',
        occurredAt: fitsAt + HOLD,
        condition: OVER_CAPACITY,
        openedAt: START,
        clearedAt: fitsAt,
        occurrences: 1,
      },
    ])
    expect(state.conditions).toEqual([conditionRecord(WATER_DRY, START + 200_000)])
    expectSplitInvariant(delivered.state, end, [fitsAt - 1, fitsAt, fitsAt + HOLD])
  })

  it('warns when water runs out and tells when it is back', () => {
    // A reactor and life support burn 100 water dry at 08:20:50 (ADR-0007, example 2). A
    // delivery of 1 000 water at 09:00, enough for more than three hours, is a command that ends
    // the condition, and 30 minutes later its record closes with an info entry.
    const burning = station(
      [
        stationBuilding('fusion_reactor', 1),
        storageBuilding(2),
        stationBuilding('life_support', 4),
      ],
      { water: 100 },
    )
    const dryAt = START + 1_250_000
    const dry = simulateStation(burning, START, START + HOUR, rules)
    expect(dry.journal).toEqual([{ kind: 'resource_dry', occurredAt: dryAt, resourceKey: 'water' }])

    const refilled = deliver(dry.state, 'water', 1_000)
    expect(refilled.journal).toEqual([])
    const back = simulateStation(refilled.state, START + HOUR, START + HOUR + HOLD, rules)
    expect(back.journal).toEqual([
      {
        kind: 'station_condition_cleared',
        occurredAt: START + HOUR + HOLD,
        condition: WATER_DRY,
        openedAt: dryAt,
        clearedAt: START + HOUR,
        occurrences: 1,
      },
    ])
    expect(back.state.conditions).toEqual([])
  })
})
