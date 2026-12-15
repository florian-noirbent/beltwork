import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { nextChangeAt } from './next-change.js'
import { simulateStation, simulateStationWithTerms } from './simulate.js'
import { assertStationState, type StationBuildingState, type StationState } from './state.js'
import { STATION_TERMS } from './station-terms.js'
import type { StationSimulation, StationTerm } from './term.js'
import { quantityMap } from '../test-support/quantity-map.js'

const START = Date.UTC(2027, 0, 1)
const HOUR_MS = 3_600_000
const BUILDING_TYPES = ['mining_docks', 'refinery', 'storage', 'assembler', 'life_support']

/** An upgrade that may finish before the station's `lastSimulatedAt` (overdue) or after it. */
const upgradeArbitrary = fc
  .record({
    startOffset: fc.integer({ min: -2 * HOUR_MS, max: HOUR_MS }),
    duration: fc.integer({ min: 1, max: 3 * HOUR_MS }),
  })
  .map(({ startOffset, duration }) => ({
    startedAt: START + startOffset,
    finishAt: START + startOffset + duration,
  }))

const buildingsArbitrary: fc.Arbitrary<StationBuildingState[]> = fc
  .subarray(BUILDING_TYPES.map((type, index) => ({ type, slotIndex: index + 1 })))
  .chain((placed) =>
    fc.tuple(
      ...placed.map(({ type, slotIndex }) =>
        fc.record({
          id: fc.constant(`b-${type}`),
          buildingType: fc.constant(type),
          slotIndex: fc.constant(slotIndex),
          level: fc.integer({ min: 1, max: 20 }),
          upgrade: fc.option(upgradeArbitrary, { nil: null }),
        }),
      ),
    ),
  )
  .map((buildings) => [...buildings])

const stationArbitrary: fc.Arbitrary<StationState> = fc
  .record({
    buildings: buildingsArbitrary,
    metals: fc.integer({ min: 0, max: 1_000 }),
  })
  .map(({ buildings, metals }) => ({
    id: 'station-1',
    playerId: 'player-1',
    position: { x: 0, y: 0 },
    lastSimulatedAt: START,
    buildings,
    inventory: quantityMap([['metals', metals]]),
  }))

const stepArbitrary = fc.integer({ min: 0, max: 4 * HOUR_MS })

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

/**
 * A continuous term whose rate changes at the instants of another term: it adds the sum of the
 * building levels per millisecond to the `level_ms` inventory, as a burn rate depends on levels.
 */
const levelMeter: StationTerm = {
  name: 'level_meter',
  step: 'arrivals',
  nextChangeAt: () => null,
  applyAt: (state) => ({ state, journal: [] }),
  advance: (state, from, to) => {
    const levels = state.buildings.reduce((sum, building) => sum + building.level, 0)
    return {
      ...state,
      inventory: quantityMap([
        ...state.inventory,
        ['level_ms', (state.inventory.get('level_ms') ?? 0) + levels * (to - from)],
      ]),
    }
  },
}

const TERM_SETS: readonly (readonly [string, readonly StationTerm[]])[] = [
  ['STATION_TERMS', STATION_TERMS],
  ['STATION_TERMS with a continuous term', [...STATION_TERMS, elapsedClock]],
  [
    'STATION_TERMS with a continuous term whose rate changes at an instant',
    [levelMeter, ...STATION_TERMS, elapsedClock],
  ],
]

/** Simulates over each interval in turn, as a run of settles does. */
function simulateInSteps(
  terms: readonly StationTerm[],
  state: StationState,
  instants: readonly number[],
): StationSimulation {
  let current = state
  const journal: StationSimulation['journal'][number][] = []
  for (const to of instants) {
    const result = simulateStationWithTerms(terms, current, current.lastSimulatedAt, to)
    current = result.state
    journal.push(...result.journal)
  }
  return { state: current, journal }
}

describe('simulateStation properties', () => {
  it.each(TERM_SETS)('is split-invariant with %s', (_name, terms) => {
    fc.assert(
      fc.property(
        stationArbitrary,
        fc.array(stepArbitrary, { minLength: 1, maxLength: 5 }),
        (station, steps) => {
          const instants = steps.reduce<number[]>(
            (acc, step) => [...acc, (acc.at(-1) ?? station.lastSimulatedAt) + step],
            [],
          )
          const end = instants.at(-1) ?? station.lastSimulatedAt

          const once = simulateStationWithTerms(terms, station, station.lastSimulatedAt, end)
          const inSteps = simulateInSteps(terms, station, instants)

          expect(inSteps.state).toEqual(once.state)
          expect(inSteps.journal).toEqual(once.journal)
        },
      ),
    )
  })

  it.each(TERM_SETS)(
    'changes nothing when settled twice to one instant with %s',
    (_name, terms) => {
      fc.assert(
        fc.property(stationArbitrary, stepArbitrary, (station, step) => {
          const to = station.lastSimulatedAt + step
          const settled = simulateStationWithTerms(terms, station, station.lastSimulatedAt, to)

          const again = simulateStationWithTerms(terms, settled.state, to, to)

          expect(again.state).toBe(settled.state)
          expect(again.journal).toEqual([])
        }),
      )
    },
  )

  it('returns a valid state, settled to the end, with no change due by then', () => {
    fc.assert(
      fc.property(stationArbitrary, stepArbitrary, (station, step) => {
        const to = station.lastSimulatedAt + step
        const { state, journal } = simulateStation(station, station.lastSimulatedAt, to)

        expect(() => assertStationState(state)).not.toThrow()
        expect(state.lastSimulatedAt).toBe(to)
        const next = nextChangeAt(state)
        expect(next === null || next > to).toBe(true)
        expect(journal.every((entry) => entry.occurredAt <= to)).toBe(true)
        expect(journal.map((entry) => entry.occurredAt)).toEqual(
          journal.map((entry) => entry.occurredAt).sort((left, right) => left - right),
        )
      }),
    )
  })

  it('changes nothing before nextChangeAt, and something at it', () => {
    fc.assert(
      fc.property(
        stationArbitrary,
        stepArbitrary,
        fc.double({ min: 0, max: 1, noNaN: true }),
        (station, step, fraction) => {
          // Settle first, so that no change is overdue.
          const settled = simulateStation(
            station,
            station.lastSimulatedAt,
            station.lastSimulatedAt + step,
          ).state
          const from = settled.lastSimulatedAt
          const next = nextChangeAt(settled)
          const horizon = next === null ? from + 4 * HOUR_MS : next - 1
          const to = from + Math.floor((horizon - from) * fraction)

          const before = simulateStation(settled, from, to)

          expect(before.state).toEqual({ ...settled, lastSimulatedAt: to })
          expect(before.state.buildings).toBe(settled.buildings)
          expect(before.state.inventory).toBe(settled.inventory)
          expect(before.journal).toEqual([])
          expect(nextChangeAt(before.state)).toBe(next)

          if (next !== null) {
            const at = simulateStation(settled, from, next)
            expect(at.journal.length).toBeGreaterThan(0)
            expect(at.state.buildings).not.toEqual(settled.buildings)
          }
        },
      ),
    )
  })

  it('gains one level per completed upgrade and one journal entry each', () => {
    fc.assert(
      fc.property(stationArbitrary, stepArbitrary, (station, step) => {
        const to = station.lastSimulatedAt + step
        const { state, journal } = simulateStation(station, station.lastSimulatedAt, to)

        const completed = station.buildings.filter(
          (building) => building.upgrade !== null && building.upgrade.finishAt <= to,
        )
        expect(journal.map((entry) => entry.buildingId).sort()).toEqual(
          completed.map((building) => building.id).sort(),
        )
        const expected = station.buildings.map((building) =>
          completed.includes(building)
            ? { ...building, level: building.level + 1, upgrade: null }
            : building,
        )
        expect(state.buildings).toEqual(expected)
      }),
    )
  })
})
