import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import {
  TRADE_TRIP_PHASES,
  tradeTripCargoHome,
  tradeTripTransitCredits,
  type TradeTrip,
  type TradeTripLine,
} from '../hub/trip.js'
import { quantityMap } from '../test-support/quantity-map.js'
import { REPLAY_TERMS } from '../test-support/replay-terms.js'
import { testStationRules } from '../test-support/station-rules.js'
import {
  FACTORY_BLOCKED_REASONS,
  factoryCycleParameters,
  type FactoryCycle,
  type FactoryJob,
} from './factory.js'
import { nextChangeAt } from './next-change.js'
import type { StationRules } from './rules.js'
import { runStartPass, simulateStation, simulateStationWithTerms } from './simulate.js'
import { assertStationState, type StationBuildingState, type StationState } from './state.js'
import { STATION_TERMS } from './station-terms.js'
import { isStationOverCapacity } from './storage.js'
import type { StationSimulation, StationTerm } from './term.js'

const START = Date.UTC(2027, 0, 1)
const HOUR_MS = 3_600_000
const RESOURCES = ['metals', 'carbon_materials', 'polymer_parts', 'water', 'coolant_cells']

/**
 * The test rules with a small storage: 3 m3 at level 1 and 1 m3 more per level, instead of the
 * 60 m3 and 40 m3 of the config. The amounts of the arbitraries then put about half of the
 * stations with storage over capacity, so the properties cover the `storage_full` block and its
 * end at a storage upgrade as well as free production.
 */
const rules: StationRules = {
  ...testStationRules,
  storage: {
    ...testStationRules.storage,
    capacityScaling: new Map([
      ['storage', { stat: 'inventory_capacity_m3', base: 3, per_level_add: 1 }],
    ]),
  },
}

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

/** A cycle that started before the station's `lastSimulatedAt` and may already be overdue. */
const cycleArbitrary: fc.Arbitrary<FactoryCycle> = fc.record({
  startedAt: fc.integer({ min: START - 2 * HOUR_MS, max: START }),
  durationMs: fc.integer({ min: 1_000, max: 2 * HOUR_MS }),
  outputPermille: fc.integer({ min: 900, max: 1_200 }),
})

/** A stored job of one of the blueprints of a building type, in any stored status. */
function jobArbitrary(blueprintIds: readonly string[]): fc.Arbitrary<FactoryJob> {
  return fc
    .record({
      blueprintId: fc.constantFrom(...blueprintIds),
      targetCycles: fc.option(fc.integer({ min: 1, max: 30 }), { nil: null }),
      done: fc.integer({ min: 0, max: 30 }),
      remainder: fc.integer({ min: 0, max: 999 }),
      status: fc.constantFrom('running', 'blocked', 'completed'),
      blockedReason: fc.constantFrom(...FACTORY_BLOCKED_REASONS),
      cycle: cycleArbitrary,
    })
    .map(
      ({
        blueprintId,
        targetCycles,
        done,
        remainder,
        status,
        blockedReason,
        cycle,
      }): FactoryJob => {
        const output = rules.blueprints.get(blueprintId)?.outputs[0]?.resourceKey ?? 'none'
        const fields = {
          blueprintId,
          targetCycles,
          outputRemainders: remainder === 0 ? new Map() : new Map([[output, remainder]]),
        }
        if (status === 'completed' && targetCycles !== null) {
          return { ...fields, status, cyclesCompleted: targetCycles }
        }
        const cyclesCompleted = targetCycles === null ? done : done % targetCycles
        return status === 'running'
          ? { ...fields, status: 'running', cyclesCompleted, cycle }
          : { ...fields, status: 'blocked', cyclesCompleted, blockedReason }
      },
    )
}

const BLUEPRINTS_BY_TYPE: Record<string, readonly string[]> = {
  refinery: ['refine_metal_plates', 'refine_polymer_parts', 'refine_coolant_cells'],
  assembler: ['assemble_emergency_coolant_pack'],
}

/**
 * Stations with docks, storage and the two factories in any subset, the factories in either slot
 * order, each building with or without an upgrade and each factory with or without a job.
 */
const buildingsArbitrary: fc.Arbitrary<StationBuildingState[]> = fc
  .record({
    factoriesSwapped: fc.boolean(),
    placed: fc.subarray(['mining_docks', 'refinery', 'assembler', 'storage']),
  })
  .chain(({ factoriesSwapped, placed }) => {
    const slotOf: Record<string, number> = {
      mining_docks: 1,
      refinery: factoriesSwapped ? 4 : 3,
      assembler: factoriesSwapped ? 3 : 4,
      storage: 6,
    }
    const types = [...placed].sort((left, right) => (slotOf[left] ?? 0) - (slotOf[right] ?? 0))
    return fc.tuple(
      ...types.map((type) =>
        fc.record({
          id: fc.constant(`b-${type}`),
          buildingType: fc.constant(type),
          slotIndex: fc.constant(slotOf[type] ?? 0),
          level: fc.integer({ min: 1, max: 10 }),
          upgrade: fc.option(upgradeArbitrary, { nil: null }),
          job:
            BLUEPRINTS_BY_TYPE[type] === undefined
              ? fc.constant(null)
              : fc.option(jobArbitrary(BLUEPRINTS_BY_TYPE[type]), { nil: null }),
        }),
      ),
    )
  })
  .map((buildings) => [...buildings])

const inventoryArbitrary = fc
  .tuple(...RESOURCES.map(() => fc.option(fc.integer({ min: 0, max: 3_000 }), { nil: null })))
  .map((amounts) =>
    quantityMap(
      RESOURCES.flatMap((resource, index) => {
        const amount = amounts[index]
        return amount === null || amount === undefined ? [] : [[resource, amount] as const]
      }),
    ),
  )

function stationOf(
  buildings: readonly StationBuildingState[],
  inventory: StationState['inventory'],
): StationState {
  return {
    id: 'station-1',
    playerId: 'player-1',
    position: { x: 0, y: 0 },
    lastSimulatedAt: START,
    buildings,
    inventory,
    tradeTrips: [],
    walletCredits: 0,
    transitCredits: 0,
  }
}

/** Stations in any stored state. Few of them have two factories that run for many cycles. */
const storedStationArbitrary: fc.Arbitrary<StationState> = fc
  .record({ buildings: buildingsArbitrary, inventory: inventoryArbitrary })
  .map(({ buildings, inventory }) => stationOf(buildings, inventory))

/**
 * A factory in the middle of a cycle of its level, or blocked, with a continuous job or a batch,
 * and with or without an upgrade that finishes in the hours to come.
 */
function busyFactoryArbitrary(
  buildingType: 'refinery' | 'assembler',
  slotIndex: number,
): fc.Arbitrary<StationBuildingState> {
  return fc
    .record({
      blueprintId: fc.constantFrom(...(BLUEPRINTS_BY_TYPE[buildingType] ?? [])),
      level: fc.integer({ min: 1, max: 10 }),
      targetCycles: fc.option(fc.integer({ min: 1, max: 60 }), { nil: null }),
      blocked: fc.integer({ min: 0, max: 3 }).map((pick) => pick === 0),
      elapsed: fc.double({ min: 0, max: 1, maxExcluded: true, noNaN: true }),
      upgradeIn: fc.option(fc.integer({ min: 1, max: 4 * HOUR_MS }), { nil: null }),
    })
    .map(({ blueprintId, level, targetCycles, blocked, elapsed, upgradeIn }) => {
      const blueprint = rules.blueprints.get(blueprintId)
      const buildingRules = rules.factoryBuildings.get(buildingType)
      if (blueprint === undefined || buildingRules === undefined) {
        throw new Error(`the test rules do not run ${blueprintId} in a ${buildingType}`)
      }
      const parameters = factoryCycleParameters(blueprint, buildingRules, level)
      const fields = {
        blueprintId,
        targetCycles,
        cyclesCompleted: 0,
        outputRemainders: new Map<string, number>(),
      }
      const job: FactoryJob = blocked
        ? { ...fields, status: 'blocked', blockedReason: 'missing_inputs' }
        : {
            ...fields,
            status: 'running',
            cycle: {
              ...parameters,
              startedAt: START - Math.floor(elapsed * parameters.durationMs),
            },
          }
      return {
        id: `b-${buildingType}`,
        buildingType,
        slotIndex,
        level,
        upgrade: upgradeIn === null ? null : { startedAt: START - 1, finishAt: START + upgradeIn },
        job,
      }
    })
}

/**
 * A storage building at any level, with or without an upgrade that finishes in the hours to come,
 * or no storage at all (one station in four).
 */
const busyStorageArbitrary: fc.Arbitrary<StationBuildingState | null> = fc
  .record({
    present: fc.integer({ min: 0, max: 3 }).map((pick) => pick !== 0),
    level: fc.integer({ min: 1, max: 10 }),
    upgradeIn: fc.option(fc.integer({ min: 1, max: 4 * HOUR_MS }), { nil: null }),
  })
  .map(({ present, level, upgradeIn }) =>
    present
      ? {
          id: 'b-storage',
          buildingType: 'storage',
          slotIndex: 6,
          level,
          upgrade:
            upgradeIn === null ? null : { startedAt: START - 1, finishAt: START + upgradeIn },
          job: null,
        }
      : null,
  )

/**
 * Stations whose refinery and assembler both hold a job, in either slot order, with amounts small
 * enough for inputs to run out within the hours of a run and large enough for runs of many cycles:
 * the cases of the fast path (cycle ends of two factories interleaved, a factory that feeds the
 * other, a job that blocks or completes in the middle of a run, an upgrade during or after it).
 * Most have storage, within or over capacity, and a storage upgrade may end a `storage_full` block.
 */
const busyStationArbitrary: fc.Arbitrary<StationState> = fc
  .boolean()
  .chain((factoriesSwapped) =>
    fc.record({
      first: busyFactoryArbitrary(factoriesSwapped ? 'assembler' : 'refinery', 3),
      second: busyFactoryArbitrary(factoriesSwapped ? 'refinery' : 'assembler', 4),
      storage: busyStorageArbitrary,
      amounts: fc.tuple(...RESOURCES.map(() => fc.integer({ min: 0, max: 1_500 }))),
    }),
  )
  .map(({ first, second, storage, amounts }) =>
    stationOf(
      storage === null ? [first, second] : [first, second, storage],
      quantityMap(RESOURCES.map((resource, index) => [resource, amounts[index] ?? 0] as const)),
    ),
  )

const stationArbitrary: fc.Arbitrary<StationState> = fc.oneof(
  storedStationArbitrary,
  busyStationArbitrary,
)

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
  ['STATION_TERMS without the fast path', REPLAY_TERMS],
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
    const result = simulateStationWithTerms(terms, current, current.lastSimulatedAt, to, rules)
    current = result.state
    journal.push(...result.journal)
  }
  return { state: current, journal }
}

/** Cycles that a job started in an interval, from its state before and after. */
function cyclesStarted(before: FactoryJob, after: FactoryJob): number {
  const running = (job: FactoryJob) => (job.status === 'running' ? 1 : 0)
  return after.cyclesCompleted - before.cyclesCompleted + running(after) - running(before)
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

          const once = simulateStationWithTerms(terms, station, station.lastSimulatedAt, end, rules)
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
          const settled = simulateStationWithTerms(
            terms,
            station,
            station.lastSimulatedAt,
            to,
            rules,
          )

          const again = simulateStationWithTerms(terms, settled.state, to, to, rules)

          expect(again.state).toBe(settled.state)
          expect(again.journal).toEqual([])
        }),
      )
    },
  )

  it('gives the same result with the fast path as with the cycle-by-cycle replay', () => {
    fc.assert(
      fc.property(stationArbitrary, stepArbitrary, (station, step) => {
        const to = station.lastSimulatedAt + step

        const fast = simulateStation(station, station.lastSimulatedAt, to, rules)
        const replay = simulateStationWithTerms(
          REPLAY_TERMS,
          station,
          station.lastSimulatedAt,
          to,
          rules,
        )

        expect(fast).toEqual(replay)
      }),
    )
  })

  it('returns a valid state with no negative amount, settled to the end, with no change due', () => {
    fc.assert(
      fc.property(stationArbitrary, stepArbitrary, (station, step) => {
        const to = station.lastSimulatedAt + step
        const { state, journal } = simulateStation(station, station.lastSimulatedAt, to, rules)

        // assertStationState refuses an amount below zero, and any job waiting for the start pass.
        expect(() => assertStationState(state)).not.toThrow()
        expect(state.lastSimulatedAt).toBe(to)
        const next = nextChangeAt(state, rules)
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
            rules,
          ).state
          const from = settled.lastSimulatedAt
          const next = nextChangeAt(settled, rules)
          const horizon = next === null ? from + 4 * HOUR_MS : next - 1
          const to = from + Math.floor((horizon - from) * fraction)

          const before = simulateStation(settled, from, to, rules)

          expect(before.state).toEqual({ ...settled, lastSimulatedAt: to })
          expect(before.state.buildings).toBe(settled.buildings)
          expect(before.state.inventory).toBe(settled.inventory)
          expect(before.journal).toEqual([])
          expect(nextChangeAt(before.state, rules)).toBe(next)

          if (next !== null) {
            const at = simulateStation(settled, from, next, rules)
            expect(at.state).not.toEqual({ ...settled, lastSimulatedAt: next })
          }
        },
      ),
    )
  })

  it('gains one level per completed upgrade and one journal entry each', () => {
    fc.assert(
      fc.property(stationArbitrary, stepArbitrary, (station, step) => {
        const to = station.lastSimulatedAt + step
        const { state, journal } = simulateStation(station, station.lastSimulatedAt, to, rules)

        const completed = station.buildings.filter(
          (building) => building.upgrade !== null && building.upgrade.finishAt <= to,
        )
        expect(
          journal
            .map((entry) =>
              entry.kind === 'building_upgrade_completed' ? entry.buildingId : entry.kind,
            )
            .sort(),
        ).toEqual(completed.map((building) => building.id).sort())
        const levels = (buildings: readonly StationBuildingState[]) =>
          buildings.map(({ id, level, upgrade }) => ({ id, level, upgrade }))
        expect(levels(state.buildings)).toEqual(
          levels(
            station.buildings.map((building) =>
              completed.includes(building)
                ? { ...building, level: building.level + 1, upgrade: null }
                : building,
            ),
          ),
        )
      }),
    )
  })

  it('conserves inputs and outputs: every unit comes from a cycle, with the remainders', () => {
    // No upgrade, so every cycle a job starts has the output efficiency of the building's level.
    const steadyStation = stationArbitrary.map((station) => ({
      ...station,
      buildings: station.buildings.map((building) => ({ ...building, upgrade: null })),
    }))
    fc.assert(
      fc.property(steadyStation, stepArbitrary, (station, step) => {
        const to = station.lastSimulatedAt + step
        const { state } = simulateStation(station, station.lastSimulatedAt, to, rules)

        const change = new Map<string, number>()
        const book = (resourceKey: string, units: number) =>
          change.set(resourceKey, (change.get(resourceKey) ?? 0) + units)

        station.buildings.forEach((building, index) => {
          const before = building.job
          const after = state.buildings[index]?.job
          if (before === null || after === null || after === undefined) {
            expect(after ?? null).toBe(before)
            return
          }
          const blueprint = rules.blueprints.get(before.blueprintId)
          const buildingRules = rules.factoryBuildings.get(building.buildingType)
          if (blueprint === undefined || buildingRules === undefined) {
            throw new Error('the arbitrary made a job that the rules cannot run')
          }
          const levelPermille = factoryCycleParameters(
            blueprint,
            buildingRules,
            building.level,
          ).outputPermille
          const completed = after.cyclesCompleted - before.cyclesCompleted
          expect(completed).toBeGreaterThanOrEqual(0)
          // The stored cycle keeps its own efficiency; every later cycle has the level's.
          const permilleSum =
            completed === 0
              ? 0
              : (before.status === 'running' ? before.cycle.outputPermille : levelPermille) +
                (completed - 1) * levelPermille

          for (const input of blueprint.inputs) {
            book(input.resourceKey, -input.amount * cyclesStarted(before, after))
          }
          for (const output of blueprint.outputs) {
            const made =
              output.amount * permilleSum + (before.outputRemainders.get(output.resourceKey) ?? 0)
            if (after.status === 'completed' && before.status !== 'completed') {
              // The batch ended in the interval: what is left below one unit is dropped.
              expect(after.outputRemainders.size).toBe(0)
              book(output.resourceKey, Math.floor(made / 1000))
            } else {
              const thousandths = made - (after.outputRemainders.get(output.resourceKey) ?? 0)
              expect(thousandths % 1000).toBe(0)
              book(output.resourceKey, thousandths / 1000)
            }
          }
        })

        for (const resource of RESOURCES) {
          expect(
            (state.inventory.get(resource) ?? 0) - (station.inventory.get(resource) ?? 0),
            resource,
          ).toBe(change.get(resource) ?? 0)
        }
      }),
    )
  })

  it('produces floor(n * amount * permille / 1000) units over n cycles of a new job', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 1, max: 10 }),
        fc.integer({ min: 0, max: 2_000 }),
        stepArbitrary,
        (level, metals, step) => {
          const placed: StationState = {
            id: 'station-1',
            playerId: 'player-1',
            position: { x: 0, y: 0 },
            lastSimulatedAt: START,
            buildings: [
              {
                id: 'b-refinery',
                buildingType: 'refinery',
                slotIndex: 3,
                level,
                upgrade: null,
                job: {
                  status: 'pending',
                  blueprintId: 'refine_metal_plates',
                  targetCycles: null,
                  cyclesCompleted: 0,
                  outputRemainders: new Map(),
                },
              },
              // 12 m3 of storage holds the 2 000 metals (1.6 m3) and what they become.
              {
                id: 'b-storage',
                buildingType: 'storage',
                slotIndex: 6,
                level: 10,
                upgrade: null,
                job: null,
              },
            ],
            inventory: quantityMap([['metals', metals]]),
            tradeTrips: [],
            walletCredits: 0,
            transitCredits: 0,
          }
          const { state } = simulateStation(placed, START, START + step, rules)
          const job = state.buildings[0]?.job
          const permille = Math.round(1000 * 1.02 ** (level - 1))
          const n = job?.cyclesCompleted ?? 0

          expect(state.inventory.get('metal_plates') ?? 0).toBe(
            Math.floor((n * 6 * permille) / 1000),
          )
          expect(state.inventory.get('metals')).toBe(
            metals - 10 * (n + (job?.status === 'running' ? 1 : 0)),
          )
        },
      ),
    )
  })
  it('starts no cycle while the station is over capacity and its capacity does not rise', () => {
    const steadyCapacity = stationArbitrary.map((station) => ({
      ...station,
      buildings: station.buildings.map((building) =>
        building.buildingType === 'storage' ? { ...building, upgrade: null } : building,
      ),
    }))
    fc.assert(
      fc.property(steadyCapacity, stepArbitrary, (station, step) => {
        fc.pre(isStationOverCapacity(station, rules))
        const to = station.lastSimulatedAt + step
        const { state } = simulateStation(station, station.lastSimulatedAt, to, rules)

        // Outputs only add to the use, so the station stays over capacity.
        expect(isStationOverCapacity(state, rules)).toBe(true)
        station.buildings.forEach((building, index) => {
          const before = building.job
          const after = state.buildings[index]?.job
          if (before === null || after === null || after === undefined) {
            return
          }
          expect(cyclesStarted(before, after)).toBe(0)
          if (before.status === 'running' && after.status === 'blocked') {
            expect(after.blockedReason).toBe('storage_full')
          }
        })
      }),
    )
  })

  it('never reduces a delivery: the start pass after it takes only the inputs of the cycles it starts', () => {
    fc.assert(
      fc.property(
        stationArbitrary,
        stepArbitrary,
        fc.constantFrom(...RESOURCES),
        fc.integer({ min: 0, max: 5_000 }),
        (station, step, resourceKey, units) => {
          const settled = simulateStation(
            station,
            station.lastSimulatedAt,
            station.lastSimulatedAt + step,
            rules,
          ).state
          const delivered: StationState = {
            ...settled,
            inventory: quantityMap([
              ...settled.inventory,
              [resourceKey, (settled.inventory.get(resourceKey) ?? 0) + units],
            ]),
          }

          const { state } = runStartPass(delivered, rules)

          const taken = new Map<string, number>()
          delivered.buildings.forEach((building, index) => {
            const before = building.job
            const after = state.buildings[index]?.job
            if (before?.status !== 'running' && after?.status === 'running') {
              for (const input of rules.blueprints.get(after.blueprintId)?.inputs ?? []) {
                taken.set(input.resourceKey, (taken.get(input.resourceKey) ?? 0) + input.amount)
              }
            }
          })
          if (isStationOverCapacity(delivered, rules)) {
            expect(taken.size).toBe(0)
          }
          for (const resource of RESOURCES) {
            expect(state.inventory.get(resource) ?? 0, resource).toBe(
              (delivered.inventory.get(resource) ?? 0) - (taken.get(resource) ?? 0),
            )
          }
        },
      ),
    )
  })
})

/** One line of a committed trip, with a commission only on a sale. */
const tradeTripLineArbitrary = (resourceId: string): fc.Arbitrary<TradeTripLine> =>
  fc
    .record({
      side: fc.constantFrom('sale' as const, 'purchase' as const),
      quantity: fc.integer({ min: 1, max: 2_000 }),
      totalCredits: fc.integer({ min: 0, max: 200_000 }),
      commissionPermille: fc.integer({ min: 0, max: 200 }),
    })
    .map(({ side, quantity, totalCredits, commissionPermille }) => ({
      resourceId,
      side,
      quantity,
      totalCredits,
      commissionCredits:
        side === 'sale' ? Math.ceil((totalCredits * commissionPermille) / 1000) : 0,
    }))

/**
 * A committed trip launched before the station's `lastSimulatedAt`, with legs from zero to two
 * hours, in any phase that the station has reached: one whose arrival is past may still be
 * `outbound` (overdue), and one whose return is past may still be `returning`.
 */
const tradeTripArbitrary = (id: string): fc.Arbitrary<TradeTrip> =>
  fc
    .record({
      launchOffset: fc.integer({ min: -3 * HOUR_MS, max: 0 }),
      legMs: fc.integer({ min: 0, max: 2 * HOUR_MS }),
      phasePick: fc.constantFrom(...TRADE_TRIP_PHASES),
      lines: fc
        .subarray(RESOURCES, { minLength: 1, maxLength: 3 })
        .chain((resources) => fc.tuple(...resources.map(tradeTripLineArbitrary))),
    })
    .map(({ launchOffset, legMs, phasePick, lines }): TradeTrip => {
      const launchedAt = START + launchOffset
      const arriveAt = launchedAt + legMs
      const returnAt = arriveAt + legMs
      const reached =
        returnAt <= START
          ? phasePick
          : arriveAt <= START && phasePick !== 'completed'
            ? phasePick
            : 'outbound'
      return {
        id,
        hubId: 'moon_relay',
        launchedAt,
        arriveAt,
        returnAt,
        phase: reached,
        lines: [...lines],
      }
    })

/**
 * Up to three trips, with transit credits that cover the outbound ones and possibly more, and any
 * wallet balance.
 */
const tradeTripsArbitrary = fc
  .record({
    trips: fc
      .integer({ min: 0, max: 3 })
      .chain((count) =>
        fc.tuple(
          ...Array.from({ length: count }, (_, index) => tradeTripArbitrary(`trip-${index}`)),
        ),
      ),
    extraTransit: fc.integer({ min: 0, max: 50_000 }),
    walletCredits: fc.integer({ min: 0, max: 1_000_000 }),
  })
  .map(({ trips, extraTransit, walletCredits }) => ({
    tradeTrips: [...trips],
    walletCredits,
    transitCredits:
      extraTransit +
      trips
        .filter((trip) => trip.phase === 'outbound')
        .reduce((sum, trip) => sum + tradeTripTransitCredits(trip.lines), 0),
  }))

/** Stations of `stationArbitrary` with trade trips in flight. */
const tradingStationArbitrary: fc.Arbitrary<StationState> = fc
  .record({ station: stationArbitrary, trips: tradeTripsArbitrary })
  .map(({ station, trips }) => ({ ...station, ...trips }))

/**
 * A station of `tradingStationArbitrary` whose first building, or new mining docks if it has
 * none, has an upgrade that finishes in the first hours of a run, and with one more trip whose
 * arrival and return fall in the same hours: a trip and an upgrade in one interval.
 */
const tripAndUpgradeStationArbitrary: fc.Arbitrary<StationState> = fc
  .record({
    station: tradingStationArbitrary,
    upgradeIn: fc.integer({ min: 1, max: 3 * HOUR_MS }),
    trip: tradeTripArbitrary('trip-in-interval'),
    tripLaunchOffset: fc.integer({ min: 0, max: HOUR_MS }),
    tripLegMs: fc.integer({ min: 1, max: HOUR_MS }),
  })
  .map(({ station, upgradeIn, trip, tripLaunchOffset, tripLegMs }) => {
    const upgrade = { startedAt: START - 1, finishAt: START + upgradeIn }
    const [first, ...others] = station.buildings
    const buildings: StationBuildingState[] =
      first === undefined
        ? [
            {
              id: 'b-mining_docks',
              buildingType: 'mining_docks',
              slotIndex: 1,
              level: 1,
              upgrade,
              job: null,
            },
          ]
        : [{ ...first, upgrade }, ...others]
    // Launched at `START` at the latest, so that its arrival and its return lie in the run.
    const launchedAt = START - tripLaunchOffset
    const inInterval: TradeTrip = {
      ...trip,
      launchedAt,
      arriveAt: launchedAt + tripLaunchOffset + tripLegMs,
      returnAt: launchedAt + 2 * (tripLaunchOffset + tripLegMs),
      phase: 'outbound',
    }
    return {
      ...station,
      buildings,
      tradeTrips: [...station.tradeTrips, inInterval],
      transitCredits: station.transitCredits + tradeTripTransitCredits(inInterval.lines),
    }
  })

/** Steps whose sum always passes the return of the trip in the interval: up to 6 hours each. */
const longStepArbitrary = fc.integer({ min: 0, max: 6 * HOUR_MS })

describe('simulateStation properties with trade trips', () => {
  it('builds only valid stations', () => {
    fc.assert(
      fc.property(tripAndUpgradeStationArbitrary, (station) => {
        expect(() => assertStationState(station)).not.toThrow()
      }),
    )
  })

  it.each(TERM_SETS)(
    'is split-invariant with a trip and an upgrade in one interval, with %s',
    (_name, terms) => {
      fc.assert(
        fc.property(
          tripAndUpgradeStationArbitrary,
          fc.array(longStepArbitrary, { minLength: 1, maxLength: 5 }),
          (station, steps) => {
            const instants = steps.reduce<number[]>(
              (acc, step) => [...acc, (acc.at(-1) ?? station.lastSimulatedAt) + step],
              [],
            )
            const end = instants.at(-1) ?? station.lastSimulatedAt

            const once = simulateStationWithTerms(
              terms,
              station,
              station.lastSimulatedAt,
              end,
              rules,
            )
            const inSteps = simulateInSteps(terms, station, instants)

            expect(inSteps.state).toEqual(once.state)
            expect(inSteps.journal).toEqual(once.journal)
          },
        ),
      )
    },
  )

  it('changes nothing when settled twice to one instant', () => {
    fc.assert(
      fc.property(tradingStationArbitrary, longStepArbitrary, (station, step) => {
        const to = station.lastSimulatedAt + step
        const settled = simulateStation(station, station.lastSimulatedAt, to, rules)
        const again = simulateStation(settled.state, to, to, rules)

        expect(again.state).toEqual(settled.state)
        expect(again.journal).toEqual([])
      }),
    )
  })

  it('applies each step of each trip once, at its own instant, and conserves credits', () => {
    fc.assert(
      fc.property(tripAndUpgradeStationArbitrary, longStepArbitrary, (station, step) => {
        const to = station.lastSimulatedAt + step
        const { state, journal } = simulateStation(station, station.lastSimulatedAt, to, rules)

        expect(() => assertStationState(state)).not.toThrow()
        // A release is a transfer between two accounts of the player.
        expect(state.walletCredits + state.transitCredits).toBe(
          station.walletCredits + station.transitCredits,
        )
        let released = 0
        station.tradeTrips.forEach((before, index) => {
          const after = state.tradeTrips[index]
          const arrives = before.phase === 'outbound' && before.arriveAt <= to
          const returns = before.phase !== 'completed' && before.returnAt <= to
          expect(after).toEqual({
            ...before,
            phase: returns
              ? 'completed'
              : arrives || before.phase === 'returning'
                ? 'returning'
                : before.phase,
          })
          const ownEntries = journal.filter(
            (entry) => 'tripId' in entry && entry.tripId === before.id,
          )
          expect(ownEntries.map(({ kind, occurredAt }) => ({ kind, occurredAt }))).toEqual([
            ...(arrives ? [{ kind: 'trade_trip_arrived', occurredAt: before.arriveAt }] : []),
            ...(returns ? [{ kind: 'trade_trip_returned', occurredAt: before.returnAt }] : []),
          ])
          if (arrives) {
            released += tradeTripTransitCredits(before.lines)
          }
        })
        expect(state.walletCredits - station.walletCredits).toBe(released)
      }),
    )
  })

  it('never reduces the goods a trip brings home, over capacity or not', () => {
    // Without factories nothing else changes the inventory.
    const storesOnly = tradingStationArbitrary.map((station) => ({
      ...station,
      buildings: station.buildings.filter((building) => building.job === null),
    }))
    fc.assert(
      fc.property(storesOnly, longStepArbitrary, (station, step) => {
        const to = station.lastSimulatedAt + step
        const { state } = simulateStation(station, station.lastSimulatedAt, to, rules)

        const delivered = new Map<string, number>()
        for (const trip of station.tradeTrips) {
          if (trip.phase !== 'completed' && trip.returnAt <= to) {
            for (const [resourceId, units] of tradeTripCargoHome(trip.lines)) {
              delivered.set(resourceId, (delivered.get(resourceId) ?? 0) + units)
            }
          }
        }
        for (const resource of RESOURCES) {
          expect(state.inventory.get(resource) ?? 0, resource).toBe(
            (station.inventory.get(resource) ?? 0) + (delivered.get(resource) ?? 0),
          )
        }
      }),
    )
  })
})
