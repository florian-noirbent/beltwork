import { describe, expect, it } from 'vitest'
import { expectDomainError } from '../test-support/expect-domain-error.js'
import { earliestChangeAt, nextChangeAt } from './next-change.js'
import { simulateStation, simulateStationWithTerms } from './simulate.js'
import type { StationBuildingState, StationState } from './state.js'
import type { StationTerm } from './term.js'
import { upgradeCompletionTerm } from './terms/upgrade-completion.js'
import { toQuantity } from '../quantity.js'
import { quantityMap } from '../test-support/quantity-map.js'
import { testStationRules } from '../test-support/station-rules.js'

const FINISH = 61_000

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
  upgrade: { startedAt: 1_000, finishAt: FINISH },
  job: null,
}

/**
 * A station without storage that holds metals, so it is over capacity, as its stored record of
 * the condition says: the upgrade it completes does not change that, and writes no entry of it.
 */
const station: StationState = {
  id: 'station-1',
  playerId: 'player-1',
  position: { x: 10, y: -20 },
  miningOperations: [],
  lastSimulatedAt: 500,
  buildings: [docks, refinery],
  inventory: quantityMap([['metals', 12]]),
  tradeTrips: [],
  walletCredits: 0,
  transitCredits: 0,
  consumptionRemainders: new Map(),
  conditions: [
    {
      condition: { kind: 'storage_over_capacity' },
      openedAt: 500,
      clearedAt: null,
      occurrences: 1,
    },
  ],
}

const upgradedRefinery: StationBuildingState = { ...refinery, level: 3, upgrade: null }

describe('simulateStation', () => {
  it('leaves an upgrade running when the interval ends before its finish', () => {
    const { state, journal } = simulateStation(station, 500, FINISH - 1, testStationRules)

    expect(state).toEqual({ ...station, lastSimulatedAt: FINISH - 1 })
    expect(state.buildings).toBe(station.buildings)
    expect(state.inventory).toBe(station.inventory)
    expect(journal).toEqual([])
  })

  it('completes an upgrade when the interval ends at its finish', () => {
    const { state, journal } = simulateStation(station, 500, FINISH, testStationRules)

    expect(state).toEqual({
      ...station,
      lastSimulatedAt: FINISH,
      buildings: [docks, upgradedRefinery],
    })
    expect(journal).toEqual([
      {
        kind: 'building_upgrade_completed',
        occurredAt: FINISH,
        buildingId: 'b-refinery',
        buildingType: 'refinery',
        level: 3,
      },
    ])
  })

  it('completes an upgrade after its finish and dates the entry at the finish', () => {
    const { state, journal } = simulateStation(station, 500, FINISH + 3_600_000, testStationRules)

    expect(state.lastSimulatedAt).toBe(FINISH + 3_600_000)
    expect(state.buildings).toEqual([docks, upgradedRefinery])
    expect(journal.map((entry) => entry.occurredAt)).toEqual([FINISH])
  })

  it('does not change the state it was given', () => {
    const copy: StationState = {
      ...station,
      buildings: station.buildings.map((building) => ({ ...building })),
      inventory: new Map(station.inventory),
    }
    simulateStation(station, 500, FINISH, testStationRules)
    expect(station).toEqual(copy)
  })

  it('completes several upgrades in time order, and those of one instant in slot order', () => {
    const several: StationState = {
      ...station,
      buildings: [
        { ...docks, upgrade: { startedAt: 0, finishAt: 9_000 } },
        { ...refinery, upgrade: { startedAt: 0, finishAt: 5_000 } },
        {
          id: 'b-store',
          buildingType: 'storage',
          slotIndex: 6,
          level: 1,
          upgrade: { startedAt: 0, finishAt: 5_000 },
          job: null,
        },
      ],
    }

    const { state, journal } = simulateStation(several, 500, 10_000, testStationRules)

    expect(state.buildings.map((building) => [building.level, building.upgrade])).toEqual([
      [4, null],
      [3, null],
      [2, null],
    ])
    expect(
      journal.map((entry) => [
        entry.occurredAt,
        'buildingId' in entry ? entry.buildingId : entry.kind,
      ]),
    ).toEqual([
      [5_000, 'b-refinery'],
      [5_000, 'b-store'],
      [9_000, 'b-docks'],
    ])
  })

  it('applies an overdue upgrade at its own finish without moving the station back', () => {
    const overdue: StationState = { ...station, lastSimulatedAt: FINISH + 10 }

    const { state, journal } = simulateStation(overdue, FINISH + 10, FINISH + 10, testStationRules)

    expect(state.lastSimulatedAt).toBe(FINISH + 10)
    expect(state.buildings).toEqual([docks, upgradedRefinery])
    expect(journal.map((entry) => entry.occurredAt)).toEqual([FINISH])
  })

  it('changes nothing for an empty interval when nothing is due', () => {
    const { state, journal } = simulateStation(station, 500, 500, testStationRules)
    expect(state).toBe(station)
    expect(journal).toEqual([])
  })

  it.each([
    ['a start other than lastSimulatedAt', 499, 1_000],
    ['an end before the start', 500, 499],
    ['a fractional end', 500, 600.5],
    ['an unsafe end', 500, Number.MAX_SAFE_INTEGER + 1],
    ['a NaN end', 500, Number.NaN],
  ])('refuses %s with invalid_simulation_interval', (_name, from, to) => {
    expectDomainError(
      () => simulateStation(station, from, to, testStationRules),
      'invalid_simulation_interval',
    )
  })
})

describe('nextChangeAt', () => {
  it('is the earliest upgrade finish', () => {
    expect(nextChangeAt(station, testStationRules)).toBe(FINISH)
    expect(
      nextChangeAt(
        {
          ...station,
          buildings: [{ ...docks, upgrade: { startedAt: 0, finishAt: 7_000 } }, refinery],
        },
        testStationRules,
      ),
    ).toBe(7_000)
  })

  it('is null when nothing changes without a command', () => {
    expect(nextChangeAt({ ...station, buildings: [docks] }, testStationRules)).toBeNull()
    expect(
      nextChangeAt(simulateStation(station, 500, FINISH, testStationRules).state, testStationRules),
    ).toBeNull()
  })
})

describe('simulateStationWithTerms', () => {
  /** A term with a continuous part: it counts elapsed milliseconds in the `clock` inventory. */
  const elapsedClock: StationTerm = {
    name: 'elapsed_clock',
    step: 'arrivals',
    nextChangeAt: () => null,
    applyAt: (state) => ({ state, journal: [] }),
    advance: (state, from, to) => ({
      ...state,
      inventory: quantityMap([
        ...state.inventory,
        ['clock', (state.inventory.get('clock') ?? 0) + to - from],
      ]),
    }),
  }

  /** A term that reads the level a term of an earlier step has just set. */
  const levelWitness: StationTerm = {
    name: 'level_witness',
    step: 'start_pass',
    nextChangeAt: () => null,
    applyAt: (state) => ({
      state: {
        ...state,
        inventory: quantityMap([
          ...state.inventory,
          [
            'seen_level',
            state.buildings.find((building) => building.id === 'b-refinery')?.level ?? 0,
          ],
        ]),
      },
      journal: [],
    }),
  }

  it('runs the continuous part over every interval and the steps of an instant in order', () => {
    // The witness is listed first but runs in a later step than the upgrade.
    const terms = [levelWitness, elapsedClock, upgradeCompletionTerm]

    const { state } = simulateStationWithTerms(
      terms,
      station,
      500,
      FINISH + 1_000,
      testStationRules,
    )

    expect(state.inventory.get('clock')).toBe(FINISH + 1_000 - 500)
    expect(state.inventory.get('seen_level')).toBe(3)
  })

  /** A continuous term whose rate is the refinery's level: one unit per level and millisecond. */
  const levelMeter: StationTerm = {
    name: 'level_meter',
    step: 'arrivals',
    nextChangeAt: () => null,
    applyAt: (state) => ({ state, journal: [] }),
    advance: (state, from, to) => {
      const level = state.buildings.find((building) => building.id === 'b-refinery')?.level ?? 0
      return {
        ...state,
        inventory: quantityMap([
          ...state.inventory,
          ['level_ms', (state.inventory.get('level_ms') ?? 0) + level * (to - from)],
        ]),
      }
    },
  }

  /** A term that writes a digit after the ones already in `trace`, at every instant or interval. */
  function tracer(digit: number, step: StationTerm['step'], continuous: boolean): StationTerm {
    const write = (state: StationState): StationState => ({
      ...state,
      inventory: quantityMap([
        ...state.inventory,
        ['trace', (state.inventory.get('trace') ?? 0) * 10 + digit],
      ]),
    })
    return {
      name: `tracer_${digit}`,
      step,
      nextChangeAt: () => null,
      applyAt: (state) => ({ state: continuous ? state : write(state), journal: [] }),
      ...(continuous ? { advance: write } : {}),
    }
  }

  /**
   * A term with an instant of its own, held in the `alarm_at` inventory: at that instant it
   * records the refinery's level and clears the alarm.
   */
  const alarm: StationTerm = {
    name: 'alarm',
    step: 'arrivals',
    nextChangeAt: (state) => state.inventory.get('alarm_at') ?? null,
    applyAt: (state, at) => {
      const alarmAt = state.inventory.get('alarm_at')
      if (alarmAt === undefined || alarmAt > at) {
        return { state, journal: [] }
      }
      const inventory = new Map(state.inventory)
      inventory.delete('alarm_at')
      inventory.set(
        'level_at_alarm',
        toQuantity(state.buildings.find((building) => building.id === 'b-refinery')?.level ?? 0),
      )
      return { state: { ...state, inventory }, journal: [] }
    },
  }

  it('runs the continuous part up to an instant before the changes of that instant', () => {
    const { state } = simulateStationWithTerms(
      [levelMeter, upgradeCompletionTerm],
      station,
      500,
      FINISH + 1_000,
      testStationRules,
    )

    // Level 2 until the upgrade finishes, level 3 for the last second.
    expect(state.inventory.get('level_ms')).toBe(2 * (FINISH - 500) + 3 * 1_000)
  })

  it('runs the terms of one step in list order', () => {
    const terms = [
      tracer(1, 'arrivals', false),
      upgradeCompletionTerm,
      tracer(2, 'arrivals', false),
      tracer(3, 'arrivals', false),
    ]

    const { state } = simulateStationWithTerms(terms, station, 500, FINISH, testStationRules)

    expect(state.inventory.get('trace')).toBe(123)
  })

  it('runs the continuous parts in list order, each on the result of the one before', () => {
    const terms = [tracer(1, 'arrivals', true), tracer(2, 'arrivals', true)]
    const idle: StationState = { ...station, buildings: [docks] }

    const { state } = simulateStationWithTerms(terms, idle, 500, 900, testStationRules)

    expect(state.inventory.get('trace')).toBe(12)
  })

  it('applies the instants of several terms in time order', () => {
    const withAlarm = (alarmAt: number): StationState => ({
      ...station,
      inventory: quantityMap([...station.inventory, ['alarm_at', alarmAt]]),
    })
    const terms = [upgradeCompletionTerm, alarm]
    const levelAtAlarm = (alarmAt: number) =>
      simulateStationWithTerms(
        terms,
        withAlarm(alarmAt),
        500,
        FINISH + 1_000,
        testStationRules,
      ).state.inventory.get('level_at_alarm')

    expect(levelAtAlarm(FINISH - 1)).toBe(2)
    // At the same instant the upgrade completes first: it belongs to an earlier step.
    expect(levelAtAlarm(FINISH)).toBe(3)
    expect(levelAtAlarm(FINISH + 1)).toBe(3)
    expect(earliestChangeAt(terms, withAlarm(FINISH - 1), testStationRules)).toBe(FINISH - 1)
    expect(earliestChangeAt(terms, withAlarm(FINISH + 1), testStationRules)).toBe(FINISH)
  })

  it('throws when a term reports a change it does not apply', () => {
    const stuck: StationTerm = {
      name: 'stuck',
      step: 'level_changes',
      nextChangeAt: () => 1_000,
      applyAt: (state) => ({ state, journal: [] }),
    }
    expect(() => simulateStationWithTerms([stuck], station, 500, 2_000, testStationRules)).toThrow(
      /stuck/,
    )
  })
})

describe('upgradeCompletionTerm', () => {
  it('dates a completion at the upgrade finish when it is applied at a later instant', () => {
    const { state, journal } = upgradeCompletionTerm.applyAt(
      station,
      FINISH + 5_000,
      testStationRules,
    )

    expect(state.buildings).toEqual([docks, upgradedRefinery])
    expect(journal.map((entry) => entry.occurredAt)).toEqual([FINISH])
  })

  it('completes a construction at its finish, from level 0 to level 1', () => {
    const constructing: StationBuildingState = { ...refinery, level: 0 }
    const { state, journal } = upgradeCompletionTerm.applyAt(
      { ...station, buildings: [docks, constructing] },
      FINISH,
      testStationRules,
    )

    expect(state.buildings).toEqual([docks, { ...refinery, level: 1, upgrade: null }])
    expect(journal).toEqual([
      {
        kind: 'building_construction_completed',
        occurredAt: FINISH,
        buildingId: 'b-refinery',
        buildingType: 'refinery',
      },
    ])
  })

  it('returns the state it was given when no upgrade is due', () => {
    const { state, journal } = upgradeCompletionTerm.applyAt(station, FINISH - 1, testStationRules)

    expect(state).toBe(station)
    expect(journal).toEqual([])
  })
})
