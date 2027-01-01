import * as fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import {
  isDeliveryTrip,
  TRADE_TRIP_PHASES,
  tradeTripCargoHome,
  tradeTripTransitCredits,
  type DeliveryTripLine,
  type HubTradeTripLine,
  type TradeTrip,
} from '../hub/trip.js'
import { miningDurationMs } from '../mining/durations.js'
import { MINING_RETURN_REASONS, type MiningOperation } from '../mining/operation.js'
import type { LockedAsteroid } from '../mining/waiting-trip.js'
import {
  blockedJob,
  factoryBuilding,
  stationBuilding,
  storageBuilding,
} from '../test-support/factory-jobs.js'
import { quantityMap } from '../test-support/quantity-map.js'
import { REPLAY_TERMS } from '../test-support/replay-terms.js'
import { testMiningRig, testStationRules } from '../test-support/station-rules.js'
import {
  FACTORY_BLOCKED_REASONS,
  factoryCycleParameters,
  FULL_STATION_PERMILLE,
  type FactoryCycle,
  type FactoryJob,
} from './factory.js'
import { plannedBuildings } from './construction-queue.js'
import { observeStationConditions, stationConditionKey } from './conditions.js'
import { stationEfficiency } from './efficiency.js'
import { nextChangeAt } from './next-change.js'
import type { StationRules } from './rules.js'
import { runStartPass, simulateStation, simulateStationWithTerms } from './simulate.js'
import {
  assertStationState,
  isConstructionRunning,
  type StationBuildingState,
  type StationState,
} from './state.js'
import { STATION_TERMS } from './station-terms.js'
import { isStationOverCapacity } from './storage.js'
import { waitingTripAsteroidIds } from './terms/waiting-trips.js'
import { burnFor, burnRates, fuelMillionths } from './water.js'
import type { StationSimulation, StationTerm } from './term.js'
import { stationBuildSpeed } from './vip-speed.js'
import { nextWakeAt, nextWakeAtWithTerms, STATION_WAKE_WINDOW_MS, wakeWindowEnd } from './wake.js'

const START = Date.UTC(2027, 0, 1)
const HOUR_MS = 3_600_000
const RESOURCES = ['metals', 'carbon_materials', 'polymer_parts', 'water', 'coolant_cells']

/**
 * A small storage: 3 m3 at level 1 and 1 m3 more per level. About half of the generated stations
 * with storage are then over capacity, so the properties cover the `storage_full` block as well as
 * free production.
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

/** May finish before the station's `lastSimulatedAt` (overdue) or after it. */
const upgradeArbitrary = fc
  .record({
    startOffset: fc.integer({ min: -2 * HOUR_MS, max: HOUR_MS }),
    duration: fc.integer({ min: 1, max: 3 * HOUR_MS }),
  })
  .map(({ startOffset, duration }) => ({
    startedAt: START + startOffset,
    finishAt: START + startOffset + duration,
  }))

/** Started before the station's `lastSimulatedAt` and may already be overdue. */
const cycleArbitrary: fc.Arbitrary<FactoryCycle> = fc.record({
  startedAt: fc.integer({ min: START - 2 * HOUR_MS, max: START }),
  durationMs: fc.integer({ min: 1_000, max: 2 * HOUR_MS }),
  outputPermille: fc.integer({ min: 900, max: 1_200 }),
})

/** In any stored status. */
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

const WATER_BURNERS = ['fusion_reactor', 'life_support']

function waterBurner(type: string): StationBuildingState {
  return stationBuilding(type, type === 'fusion_reactor' ? 2 : 5)
}

/** In millionths per millisecond. */
function burnRateOf(burners: readonly string[]): number {
  return burners.reduce((sum, type) => sum + (type === 'fusion_reactor' ? 50 : 30), 0)
}

function bySlot(left: StationBuildingState, right: StationBuildingState): number {
  return left.slotIndex - right.slotIndex
}

/**
 * At any level or under construction (one in four): a construction that completes starts its burn
 * in the middle of a run.
 */
function waterBurnerArbitrary(type: string, slotIndex: number): fc.Arbitrary<StationBuildingState> {
  return fc
    .record({
      level: fc.integer({ min: 0, max: 10 }),
      constructing: fc.integer({ min: 0, max: 3 }).map((pick) => pick === 0),
      upgrade: upgradeArbitrary,
      upgrading: fc.boolean(),
    })
    .map(({ level, constructing, upgrade, upgrading }) => ({
      id: `b-${type}`,
      buildingType: type,
      slotIndex,
      level: constructing ? 0 : Math.max(1, level),
      upgrade: constructing || upgrading ? upgrade : null,
      job: null,
    }))
}

/**
 * Any subset of the buildings, with or without upgrades and jobs. The station factor of a start
 * covers the whole range from the floor to full speed (ADR-0007, section 7).
 */
const buildingsArbitrary: fc.Arbitrary<StationBuildingState[]> = fc
  .record({
    factoriesSwapped: fc.boolean(),
    placed: fc.subarray([
      'mining_docks',
      'fusion_reactor',
      'refinery',
      'assembler',
      'life_support',
      'storage',
      'radiators',
      'station_thrusters',
    ]),
  })
  .chain(({ factoriesSwapped, placed }) => {
    const slotOf: Record<string, number> = {
      mining_docks: 1,
      fusion_reactor: 2,
      refinery: factoriesSwapped ? 4 : 3,
      assembler: factoriesSwapped ? 3 : 4,
      life_support: 5,
      storage: 6,
      radiators: 7,
      station_thrusters: 9,
    }
    const types = [...placed].sort((left, right) => (slotOf[left] ?? 0) - (slotOf[right] ?? 0))
    return fc.tuple(
      ...types.map((type) =>
        WATER_BURNERS.includes(type)
          ? waterBurnerArbitrary(type, slotOf[type] ?? 0)
          : fc.record({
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

/** A water remainder, kept only when the inventory has a water row. */
const waterRemainderArbitrary = fc.oneof(fc.constant(0), fc.integer({ min: 1, max: 999_999 }))

/**
 * In any phase, which may have ended before the station's `lastSimulatedAt` (overdue) or end in the
 * hours to come. Its asteroid's template may be one that the config no longer has, whose cargo is
 * lost at the return.
 */
function miningOperationArbitrary(id: string): fc.Arbitrary<MiningOperation> {
  return fc
    .record({
      phase: fc.constantFrom('flying_to_destination', 'mining', 'returning'),
      templateId: fc.constantFrom('common_chondrite', 'icy_rare', 'retired_template'),
      travelMs: fc.integer({ min: 0, max: 2 * HOUR_MS }),
      haul: fc.integer({ min: 0, max: testMiningRig.cargoUnits }),
      miningRateUnitsPerMin: fc.double({ min: 1, max: 200, noNaN: true }),
      finishOffset: fc.integer({ min: -3 * HOUR_MS, max: 3 * HOUR_MS }),
      leftAtLaunch: fc.option(fc.integer({ min: 0, max: 2 }), { nil: null }),
      returnReason: fc.option(fc.constantFrom(...MINING_RETURN_REASONS), { nil: null }),
    })
    .map(
      ({
        phase,
        templateId,
        travelMs,
        haul,
        miningRateUnitsPerMin,
        finishOffset,
        leftAtLaunch,
        returnReason,
      }) => {
        const durationMs =
          phase === 'mining' ? miningDurationMs(haul, miningRateUnitsPerMin) : travelMs
        const phaseFinishAt = START + finishOffset
        const phaseStartedAt = phaseFinishAt - durationMs
        return {
          id,
          asteroidId: `asteroid-${id}`,
          asteroidTemplateId: templateId,
          phase,
          startedAt: phaseStartedAt - (phase === 'flying_to_destination' ? 0 : travelMs),
          phaseStartedAt,
          phaseFinishAt,
          completedAt: null,
          cargoCapacity: testMiningRig.cargoUnits,
          travelMs,
          miningRateUnitsPerMin,
          quantity: phase === 'returning' ? haul : 0,
          quantityTarget: haul,
          returnReason: phase === 'returning' ? returnReason : null,
          estimatedAsteroidRemainingUnits: null,
          asteroidRemainingUnitsAtLaunch: leftAtLaunch,
        }
      },
    )
}

/** In launch order. */
const miningOperationsArbitrary: fc.Arbitrary<MiningOperation[]> = fc
  .integer({ min: 0, max: 3 })
  .chain((count) =>
    fc.tuple(
      ...Array.from({ length: count }, (_, index) => miningOperationArbitrary(`op-${index}`)),
    ),
  )
  .map((operations) =>
    [...operations].sort(
      (left, right) => left.startedAt - right.startedAt || left.id.localeCompare(right.id),
    ),
  )

function stationOf(
  buildings: readonly StationBuildingState[],
  inventory: StationState['inventory'],
  waterRemainder = 0,
  miningOperations: readonly MiningOperation[] = [],
): StationState {
  return {
    id: 'station-1',
    playerId: 'player-1',
    position: { x: 0, y: 0 },
    course: null,
    miningOperations,
    lastSimulatedAt: START,
    buildings,
    inventory,
    tradeTrips: [],
    walletCredits: 0,
    transitCredits: 0,
    vipUntil: null,
    waitingBuilds: [],
    waitingTrips: [],
    incomingCrates: [],
    asteroids: new Map(),
    consumptionRemainders:
      waterRemainder === 0 || !inventory.has('water')
        ? new Map()
        : new Map([['water', waterRemainder]]),
    conditions: [],
  }
}

/** In any stored state. Few of them have two factories that run for many cycles. */
const storedStationArbitrary: fc.Arbitrary<StationState> = fc
  .record({
    buildings: buildingsArbitrary,
    inventory: inventoryArbitrary,
    waterRemainder: waterRemainderArbitrary,
    operations: miningOperationsArbitrary,
    vipOffset: fc.option(fc.integer({ min: -HOUR_MS, max: 3 * HOUR_MS }), { nil: null }),
  })
  .map(({ buildings, inventory, waterRemainder, operations, vipOffset }) => ({
    ...stationOf(buildings, inventory, waterRemainder, operations),
    vipUntil: vipOffset === null ? null : START + vipOffset,
  }))

/**
 * In the middle of a cycle or blocked, with or without an upgrade that finishes in the hours to
 * come.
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
      const parameters = factoryCycleParameters(
        blueprint,
        buildingRules,
        level,
        FULL_STATION_PERMILLE,
      )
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

/** No storage at all for one station in four. */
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
 * The cases of the fast path: both factories hold a job, with amounts small enough for inputs to
 * run out within the hours of a run and large enough for runs of many cycles. Upgrades, dry water,
 * storage that fills or frees, and rigs coming home fall in the middle of a run of cycle ends.
 */
const busyStationArbitrary: fc.Arbitrary<StationState> = fc
  .boolean()
  .chain((factoriesSwapped) =>
    fc.record({
      first: busyFactoryArbitrary(factoriesSwapped ? 'assembler' : 'refinery', 3),
      second: busyFactoryArbitrary(factoriesSwapped ? 'refinery' : 'assembler', 4),
      storage: busyStorageArbitrary,
      burners: fc.subarray(WATER_BURNERS),
      amounts: fc.tuple(...RESOURCES.map(() => fc.integer({ min: 0, max: 1_500 }))),
      waterRemainder: waterRemainderArbitrary,
      operations: miningOperationsArbitrary,
    }),
  )
  .map(({ first, second, storage, burners, amounts, waterRemainder, operations }) =>
    stationOf(
      [...burners.map(waterBurner), first, second, ...(storage === null ? [] : [storage])].sort(
        bySlot,
      ),
      quantityMap(RESOURCES.map((resource, index) => [resource, amounts[index] ?? 0] as const)),
      waterRemainder,
      operations,
    ),
  )

const unqueuedStationArbitrary: fc.Arbitrary<StationState> = fc.oneof(
  storedStationArbitrary,
  busyStationArbitrary,
)

/**
 * The queues of a VIP on top of a stored state: waiting jobs when one runs, and trips to a rich, a
 * nearly empty, a depleted and a vanished asteroid.
 */
const queuedStationArbitrary: fc.Arbitrary<StationState> = fc
  .record({
    station: unqueuedStationArbitrary,
    builds: fc.array(fc.nat(), { maxLength: 3 }),
    targets: fc.array(fc.constantFrom('rich', 'poor', 'empty', 'gone'), { maxLength: 4 }),
  })
  .map(({ station, builds, targets }) => {
    let queued: StationState = {
      ...station,
      incomingCrates: [],
      waitingTrips: targets.map((asteroidId, index) => ({ id: `trip-${index}`, asteroidId })),
      asteroids: new Map([
        ['rich', lockedAsteroid('rich', 5_000)],
        ['poor', lockedAsteroid('poor', 200)],
        ['empty', lockedAsteroid('empty', 0)],
        ['gone', null],
      ]),
    }
    if (!isConstructionRunning(station)) {
      return queued
    }
    for (const [index, pick] of builds.entries()) {
      const planned = plannedBuildings(queued)
      const scanner = {
        id: 'b-scanner_survey',
        buildingType: 'scanner_survey',
        slotIndex: 8,
        level: 0,
      }
      const candidates = planned.some(({ id }) => id === scanner.id)
        ? planned
        : [...planned, scanner]
      const { id: buildingId, ...building } = candidates[pick % candidates.length] ?? scanner
      const job = { id: `job-${index}`, buildingId, ...building, level: building.level + 1 }
      queued = { ...queued, waitingBuilds: [...queued.waitingBuilds, job] }
    }
    return queued
  })

function lockedAsteroid(id: string, remainingUnits: number): LockedAsteroid {
  return {
    id,
    templateId: 'common_chondrite',
    positionAt: () => ({ x: 3_000, y: 4_000 }),
    remainingUnits,
    isDepleted: remainingUnits === 0,
    scannedUnits: remainingUnits,
    visits: [],
    changedAt: null,
  }
}

/** Fast, so that the course burns about as much as a building and ends within the run. */
const courseArbitrary = fc.record({
  to: fc.record({
    x: fc.integer({ min: -300, max: 300 }),
    y: fc.integer({ min: -300, max: 300 }),
  }),
  speedUnitsPerHour: fc.integer({ min: 20, max: 400 }),
})

/** Half of them on a course, which waits when there is no water. */
const stationArbitrary: fc.Arbitrary<StationState> = fc
  .tuple(
    fc.oneof(unqueuedStationArbitrary, queuedStationArbitrary),
    fc.option(courseArbitrary, { nil: null }),
  )
  .map(([station, course]) => ({
    ...station,
    course: course && {
      ...course,
      startedAt: fuelMillionths(station, 'water') > 0n ? station.lastSimulatedAt : null,
    },
  }))

const stepArbitrary = fc.integer({ min: 0, max: 4 * HOUR_MS })

/** Counts elapsed milliseconds in the `clock` inventory. */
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
 * Its rate changes at the instants of another term: it adds the sum of the building levels per
 * millisecond to `level_ms`, as a burn rate depends on levels.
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

/** As text, with the entries of every map sorted, for an equality that ignores order. */
function canonical(state: StationState): string {
  return JSON.stringify(state, (_key, value: unknown) =>
    value instanceof Map
      ? [...(value as Map<string, unknown>)].sort(([left], [right]) => left.localeCompare(right))
      : value,
  )
}

/** As a run of settles does. */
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

/** From the job's state before and after the interval. */
function cyclesStarted(before: FactoryJob, after: FactoryJob): number {
  const running = (job: FactoryJob) => (job.status === 'running' ? 1 : 0)
  return after.cyclesCompleted - before.cyclesCompleted + running(after) - running(before)
}

describe('simulateStation properties', () => {
  it.each(TERM_SETS)('is split-invariant with %s', async (_name, terms) => {
    await fc.assert(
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
    async (_name, terms) => {
      await fc.assert(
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

  it('gives the same result with the fast path as with the cycle-by-cycle replay', async () => {
    await fc.assert(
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

  it('starts every waiting job when the one before it ends, in queue order', async () => {
    await fc.assert(
      fc.property(queuedStationArbitrary, (station) => {
        const { state, journal } = simulateStation(
          station,
          station.lastSimulatedAt,
          station.lastSimulatedAt + 100 * 24 * HOUR_MS,
          rules,
        )

        expect(state.waitingBuilds).toEqual([])
        const planned = plannedBuildings(station)
        expect(state.buildings).toHaveLength(planned.length)
        for (const { id, level } of planned) {
          expect(state.buildings.find((building) => building.id === id)?.level).toBe(level)
        }
        const ends = journal.flatMap((entry) =>
          entry.kind === 'building_construction_completed' ||
          entry.kind === 'building_upgrade_completed'
            ? [entry.occurredAt]
            : [],
        )
        const runningEnd = Math.max(
          ...station.buildings.map(({ upgrade }) => upgrade?.finishAt ?? -Infinity),
        )
        station.waitingBuilds.reduce((startedAt, { level }, index) => {
          const speed = stationBuildSpeed(station, startedAt, rules.vip)
          const end = startedAt + (60_000 * 2 ** (level - 1)) / speed
          expect(ends.at(index - station.waitingBuilds.length)).toBe(end)
          return end
        }, runningEnd)
      }),
    )
  })

  it('launches or drops every waiting trip, at an instant when a rig is free, and loses no unit', async () => {
    await fc.assert(
      fc.property(queuedStationArbitrary, stepArbitrary, (station, step) => {
        const to = station.lastSimulatedAt + step
        const { state, journal } = simulateStation(station, station.lastSimulatedAt, to, rules)

        const known = new Set(station.miningOperations.map(({ id }) => id))
        const launched = state.miningOperations.filter(({ id }) => !known.has(id))
        const dropped = journal.filter((entry) => entry.kind === 'mining_trip_dropped')
        expect(launched.length + dropped.length + state.waitingTrips.length).toBe(
          station.waitingTrips.length,
        )
        // The rest keep their order. Only a trip to an asteroid with an own rig lets a later one pass.
        const waiting = new Set(state.waitingTrips.map(({ id }) => id))
        expect(state.waitingTrips).toEqual(station.waitingTrips.filter(({ id }) => waiting.has(id)))
        const lastGone = station.waitingTrips.map(({ id }) => waiting.has(id)).lastIndexOf(false)
        const passed = station.waitingTrips
          .slice(0, lastGone + 1)
          .filter(({ id }) => waiting.has(id))
        for (const { asteroidId } of passed) {
          expect(launched.map((operation) => operation.asteroidId)).toContain(asteroidId)
        }
        const unitsOf = (asteroids: StationState['asteroids']) =>
          [...asteroids.values()].reduce((sum, row) => sum + (row?.remainingUnits ?? 0), 0)
        expect(unitsOf(state.asteroids)).toBe(
          unitsOf(station.asteroids) -
            launched.reduce((sum, operation) => sum + operation.quantityTarget, 0),
        )
        if (launched.length + dropped.length > 0) {
          expect(waitingTripAsteroidIds(station, to, rules)).toHaveLength(
            station.waitingTrips.length,
          )
        }
        const nextWithTrip = nextWakeAt(state, rules)
        if (state.waitingTrips.length > 0 && nextWithTrip !== null) {
          expect(waitingTripAsteroidIds(state, nextWithTrip - 1, rules)).toEqual([])
        }
      }),
    )
  })

  it('gives every cycle that starts the duration at the station factor of its instant', async () => {
    await fc.assert(
      fc.property(stationArbitrary, stepArbitrary, (station, step) => {
        const from = station.lastSimulatedAt
        const { state } = simulateStation(station, from, from + step, rules)
        for (const building of state.buildings) {
          const job = building.job
          if (job?.status !== 'running' || job.cycle.startedAt <= from) {
            continue
          }
          // The state at the start holds the cycle, so its factor is the one after the start pass.
          const atStart = simulateStation(station, from, job.cycle.startedAt, rules).state
          const { stationPermille } = stationEfficiency(atStart, rules)
          // A level that completes later does not change the cycle: it keeps the level of its start.
          const levelAtStart = atStart.buildings.find((other) => other.id === building.id)?.level
          const blueprint = rules.blueprints.get(job.blueprintId)
          const buildingRules = rules.factoryBuildings.get(building.buildingType)
          if (
            blueprint === undefined ||
            buildingRules === undefined ||
            levelAtStart === undefined
          ) {
            throw new Error('the simulation started a job that the rules cannot run')
          }
          expect(stationPermille).toBeGreaterThanOrEqual(rules.efficiencyFloorPermille)
          expect(job.cycle.durationMs).toBe(
            factoryCycleParameters(blueprint, buildingRules, levelAtStart, stationPermille)
              .durationMs,
          )
        }
      }),
    )
  })

  it('returns a valid state with no negative amount, settled to the end, with no change due', async () => {
    await fc.assert(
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

  it('changes nothing but the burn before nextChangeAt, and something at it', async () => {
    await fc.assert(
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
          const burnedOnly = (at: number) => ({
            ...burnFor(settled, at - from, rules),
            lastSimulatedAt: at,
          })

          expect(before.state).toEqual(burnedOnly(to))
          expect(before.state.buildings).toBe(settled.buildings)
          expect(before.journal).toEqual([])
          expect(nextChangeAt(before.state, rules)).toBe(next)
          if (burnRates(settled, rules).size === 0) {
            expect(before.state.inventory).toBe(settled.inventory)
          }

          if (next !== null) {
            // At the instant, a level, a job or an amount changes beyond the burn, or the water
            // runs dry and the buildings that burn it are no longer supplied, or burning brings
            // the station to capacity, or the journal gets an entry.
            const { state: at, journal } = simulateStation(settled, from, next, rules)
            const justBefore = burnedOnly(next - 1)
            const runsDry =
              fuelMillionths(justBefore, 'water') > 0n && fuelMillionths(at, 'water') === 0n
            const fits =
              isStationOverCapacity(justBefore, rules) && !isStationOverCapacity(at, rules)
            const changes = canonical(at) !== canonical(burnedOnly(next))
            expect(runsDry || fits || journal.length > 0 || changes).toBe(true)
          }
        },
      ),
    )
  })

  it('wakes no earlier than nextChangeAt, at the first change outside the station, or past the look-ahead', async () => {
    await fc.assert(
      fc.property(stationArbitrary, stepArbitrary, (station, step) => {
        const settled = simulateStation(
          station,
          station.lastSimulatedAt,
          station.lastSimulatedAt + step,
          rules,
        ).state
        const from = settled.lastSimulatedAt
        const next = nextChangeAt(settled, rules)
        const wake = nextWakeAt(settled, rules)

        expect(nextWakeAtWithTerms(REPLAY_TERMS, settled, rules)).toBe(wake)
        if (next === null || wake === null) {
          // Every change before the end of the look-ahead was quiet, and none comes after it.
          const end = wakeWindowEnd(from)
          expect(wake).toBeNull()
          expect(simulateStation(settled, from, end - 1, rules).journal).toEqual([])
          expect(nextChangeAt(simulateStation(settled, from, end - 1, rules).state, rules)).toBe(
            null,
          )
          return
        }
        expect(wake).toBeGreaterThanOrEqual(next)

        // Nothing before the wake writes a journal entry, and no term that is not quiet reports
        // an instant before it.
        const before = simulateStation(settled, from, wake - 1, rules)
        expect(before.journal).toEqual([])
        for (const term of STATION_TERMS.filter((candidate) => candidate.quiet !== true)) {
          // A quiet change, such as the water running dry, may put off the arrival of a course
          // (`StationTerm.quiet`), so only the arrival that is left at the wake counts.
          const seen = term.name === 'station_drift' ? before.state : settled
          const at = term.nextChangeAt(seen, rules)
          expect(at === null || at >= wake).toBe(true)
        }
        // At the wake, a term that is not quiet changes or the journal gets an entry, unless the
        // wake is the first change past the end of the look-ahead.
        const loud = STATION_TERMS.some(
          (term) => term.quiet !== true && term.nextChangeAt(before.state, rules) === wake,
        )
        const written = simulateStation(before.state, wake - 1, wake, rules).journal.length > 0
        const pastLookAhead = wake >= wakeWindowEnd(from)
        expect(loud || written || pastLookAhead).toBe(true)
        if (pastLookAhead) {
          expect(
            nextChangeAt(
              simulateStation(settled, from, wakeWindowEnd(from) - 1, rules).state,
              rules,
            ),
          ).toBe(wake)
        }
      }),
    )
  })

  it('finds the same wake from every settle before it in the same wake window', async () => {
    await fc.assert(
      fc.property(
        stationArbitrary,
        stepArbitrary,
        fc.double({ min: 0, max: 1, noNaN: true }),
        (station, step, fraction) => {
          const settled = simulateStation(
            station,
            station.lastSimulatedAt,
            station.lastSimulatedAt + step,
            rules,
          ).state
          const from = settled.lastSimulatedAt
          const wake = nextWakeAt(settled, rules)
          const windowLast =
            (Math.floor(from / STATION_WAKE_WINDOW_MS) + 1) * STATION_WAKE_WINDOW_MS - 1
          const last = wake === null ? windowLast : Math.min(windowLast, wake - 1)
          const at = from + Math.floor((last - from) * fraction)

          const later = simulateStation(settled, from, at, rules).state

          expect(nextWakeAt(later, rules)).toBe(wake)
        },
      ),
    )
  })

  it('gains one level per completed upgrade and one journal entry each', async () => {
    await fc.assert(
      fc.property(unqueuedStationArbitrary, stepArbitrary, (station, step) => {
        const to = station.lastSimulatedAt + step
        const { state, journal } = simulateStation(station, station.lastSimulatedAt, to, rules)

        const completed = station.buildings.filter(
          (building) => building.upgrade !== null && building.upgrade.finishAt <= to,
        )
        expect(
          journal
            .flatMap((entry) =>
              entry.kind === 'building_upgrade_completed' ||
              entry.kind === 'building_construction_completed'
                ? [entry.buildingId]
                : [],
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

  it('writes one entry per batch that finishes, and keeps the condition records of the end state', async () => {
    await fc.assert(
      fc.property(stationArbitrary, stepArbitrary, (station, step) => {
        const to = station.lastSimulatedAt + step
        const { state, journal } = simulateStation(station, station.lastSimulatedAt, to, rules)

        const finished = station.buildings.filter(
          (building, index) =>
            building.job !== null &&
            building.job.status !== 'completed' &&
            state.buildings[index]?.job?.status === 'completed',
        )
        expect(
          journal
            .flatMap((entry) => (entry.kind === 'factory_batch_finished' ? [entry.buildingId] : []))
            .sort(),
        ).toEqual(finished.map((building) => building.id).sort())
        for (const entry of journal) {
          if (entry.kind === 'factory_blocked') {
            const building = station.buildings.find(
              (candidate) => candidate.id === entry.buildingId,
            )
            expect(building?.job?.blueprintId).toBe(entry.blueprintId)
          }
        }
        // The condition records hold exactly the conditions that hold at the end. A job that ends
        // blocked has an open record of its reason, opened by a blocked entry of the interval
        // unless the record was opened before it.
        const first = nextChangeAt(station, rules)
        if (first !== null && first <= to) {
          const open = state.conditions
            .filter((record) => record.clearedAt === null)
            .map((record) => stationConditionKey(record.condition))
          expect(open).toEqual(
            observeStationConditions(state, rules)
              .map((observed) => observed.key)
              .sort(),
          )
        }
        for (const record of state.conditions) {
          if (record.openedAt > station.lastSimulatedAt) {
            const condition = record.condition
            expect(journal).toContainEqual(
              condition.kind === 'station_throttled'
                ? expect.objectContaining({ kind: condition.kind, occurredAt: record.openedAt })
                : { ...condition, occurredAt: record.openedAt },
            )
          }
        }
      }),
    )
  })

  it('conserves inputs and outputs: every unit comes from a cycle or a rig, with the remainders', async () => {
    // No upgrade, so every cycle a job starts has the output efficiency of the building's level.
    const steadyStation = stationArbitrary.map((station) => ({
      ...station,
      buildings: station.buildings.map((building) => ({ ...building, upgrade: null })),
    }))
    await fc.assert(
      fc.property(steadyStation, stepArbitrary, (station, step) => {
        const to = station.lastSimulatedAt + step
        const { state, journal } = simulateStation(station, station.lastSimulatedAt, to, rules)

        const change = new Map<string, number>()
        const book = (resourceKey: string, units: number) =>
          change.set(resourceKey, (change.get(resourceKey) ?? 0) + units)

        let rigBroughtWater = false
        for (const entry of journal) {
          if (entry.kind === 'mining_rig_returned') {
            for (const [resourceKey, units] of entry.cargo) {
              book(resourceKey, units)
              rigBroughtWater ||= resourceKey === 'water' && units > 0
            }
          }
        }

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
            FULL_STATION_PERMILLE,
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

        // Fuel falls by the factory and mining change and by the burn, which is the rate times the
        // time unless the water ran dry. No blueprint makes water, so water that ran dry stays dry
        // unless a rig brings water home.
        const rate = burnRates(station, rules).get('water') ?? 0
        const burned =
          fuelMillionths(station, 'water') +
          BigInt(change.get('water') ?? 0) * 1_000_000n -
          fuelMillionths(state, 'water')
        const fullBurn = BigInt(rate) * BigInt(to - station.lastSimulatedAt)
        expect(burned >= 0n && burned <= fullBurn).toBe(true)
        const hasParked = station.course !== null && state.course === null
        if (fuelMillionths(state, 'water') > 0n && !rigBroughtWater && !hasParked) {
          expect(burned).toBe(fullBurn)
        }

        for (const resource of new Set([...RESOURCES, ...change.keys()])) {
          if (resource === 'water') {
            continue
          }
          expect(
            (state.inventory.get(resource) ?? 0) - (station.inventory.get(resource) ?? 0),
            resource,
          ).toBe(change.get(resource) ?? 0)
        }
      }),
    )
  })

  it('produces floor(n * amount * permille / 1000) units over n cycles of a new job', async () => {
    await fc.assert(
      fc.property(
        fc.integer({ min: 1, max: 10 }),
        fc.integer({ min: 0, max: 2_000 }),
        stepArbitrary,
        (level, metals, step) => {
          const placed: StationState = {
            id: 'station-1',
            playerId: 'player-1',
            position: { x: 0, y: 0 },
            course: null,
            miningOperations: [],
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
            vipUntil: null,
            waitingBuilds: [],
            waitingTrips: [],
            incomingCrates: [],
            asteroids: new Map(),
            consumptionRemainders: new Map(),
            conditions: [],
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
  it('starts no cycle while the station is over capacity, burns nothing and its capacity does not rise', async () => {
    const steadyCapacity = unqueuedStationArbitrary.map((station) => ({
      ...station,
      buildings: station.buildings
        .filter((building) => !WATER_BURNERS.includes(building.buildingType))
        .map((building) =>
          building.buildingType === 'storage' ? { ...building, upgrade: null } : building,
        ),
    }))
    await fc.assert(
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

  it('burns rate times time of water to the millionth, however the interval is split', async () => {
    await fc.assert(
      fc.property(
        fc.subarray(WATER_BURNERS, { minLength: 1 }),
        fc.integer({ min: 0, max: 5_000 }),
        waterRemainderArbitrary,
        fc.array(stepArbitrary, { minLength: 1, maxLength: 4 }),
        (burners, water, remainder, steps) => {
          const station = stationOf(
            [...burners.map(waterBurner), storageBuilding(6, 10)].sort(bySlot),
            quantityMap([['water', water]]),
            remainder,
          )
          const instants = steps.reduce<number[]>(
            (acc, step) => [...acc, (acc.at(-1) ?? START) + step],
            [],
          )
          const end = instants.at(-1) ?? START

          const { state } = simulateInSteps(STATION_TERMS, station, instants)

          const fuel = BigInt(water) * 1_000_000n + BigInt(remainder)
          const left = fuel - BigInt(burnRateOf(burners)) * BigInt(end - START)
          expect(fuelMillionths(state, 'water')).toBe(left > 0n ? left : 0n)
        },
      ),
    )
  })

  it('starts a storage_full job at the instant of the closed formula of ADR-0007, section 8', async () => {
    await fc.assert(
      fc.property(
        fc.subarray(WATER_BURNERS, { minLength: 1 }),
        fc.integer({ min: 1, max: 10 }),
        fc.integer({ min: 10, max: 5_000 }),
        fc.integer({ min: 0, max: 15_000 }),
        waterRemainderArbitrary,
        (burners, storageLevel, metals, water, remainder) => {
          const capacity = (2 + storageLevel) * 1_000_000
          const restCm3 = metals * 800
          const waterMax = Math.floor((capacity - restCm3) / 1_000)
          // Over capacity, and within reach of burning alone.
          fc.pre(restCm3 + water * 1_000 > capacity && waterMax >= 0)
          const station = stationOf(
            [
              ...burners.map(waterBurner),
              factoryBuilding(
                'refinery',
                3,
                1,
                blockedJob('refine_metal_plates', {}, 'storage_full'),
              ),
              storageBuilding(6, storageLevel),
            ].sort(bySlot),
            quantityMap([
              ['metals', metals],
              ['water', water],
            ]),
            remainder,
          )
          const fuel = water * 1_000_000 + remainder
          const fitsAt =
            START + Math.floor((fuel - (waterMax + 1) * 1_000_000) / burnRateOf(burners)) + 1
          const refineryJob = (state: StationState) =>
            state.buildings.find((building) => building.id === 'b-refinery')?.job

          expect(() => assertStationState(station)).not.toThrow()
          expect(nextChangeAt(station, rules)).toBe(fitsAt)
          const before = simulateStation(station, START, fitsAt - 1, rules).state
          expect(refineryJob(before)?.status).toBe('blocked')
          const at = simulateStation(station, START, fitsAt, rules).state
          const job = refineryJob(at)
          expect(job?.status === 'running' && job.cycle.startedAt).toBe(fitsAt)
          expect(at.inventory.get('water')).toBe(waterMax)
        },
      ),
    )
  })

  it('never reduces a delivery: the start pass after it takes only the inputs of the cycles it starts', async () => {
    await fc.assert(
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

  it('brings every rig home with its whole haul at the end of its return, and only then', async () => {
    await fc.assert(
      fc.property(unqueuedStationArbitrary, stepArbitrary, (station, step) => {
        const to = station.lastSimulatedAt + step
        const { state, journal } = simulateStation(station, station.lastSimulatedAt, to, rules)

        expect(state.miningOperations.map((operation) => operation.id)).toEqual(
          station.miningOperations.map((operation) => operation.id),
        )
        station.miningOperations.forEach((before, index) => {
          const after = state.miningOperations[index]
          if (after === undefined) {
            throw new Error(`operation ${before.id} left the state`)
          }
          const returned = journal.filter(
            (entry) => entry.kind === 'mining_rig_returned' && entry.operationId === before.id,
          )
          if (after.completedAt === null) {
            // Still out: its current phase ends after the settle instant.
            expect(after.phaseFinishAt === null || after.phaseFinishAt > to).toBe(true)
            expect(returned).toEqual([])
            return
          }
          expect(after.completedAt).toBeLessThanOrEqual(to)
          expect(after.quantity).toBe(before.quantityTarget)
          const cargo = returned.flatMap((entry) =>
            entry.kind === 'mining_rig_returned' ? [...entry.cargo.values()] : [],
          )
          const credited = cargo.reduce((sum, units) => sum + units, 0)
          const known = rules.mining.compositions.has(before.asteroidTemplateId)
          expect(credited).toBe(known ? before.quantityTarget : 0)
        })
      }),
    )
  })

  it('is split-invariant with mining and an upgrade in the same interval', async () => {
    const docksUpgradingWhileMining = fc
      .record({
        operations: miningOperationsArbitrary.filter((operations) => operations.length > 0),
        upgradeIn: fc.integer({ min: 1, max: 4 * HOUR_MS }),
        level: fc.integer({ min: 1, max: 9 }),
      })
      .map(({ operations, upgradeIn, level }) =>
        stationOf(
          [
            {
              id: 'b-mining_docks',
              buildingType: 'mining_docks',
              slotIndex: 1,
              level,
              upgrade: { startedAt: START - 1, finishAt: START + upgradeIn },
              job: null,
            },
          ],
          quantityMap([]),
          0,
          operations,
        ),
      )
    await fc.assert(
      fc.property(
        docksUpgradingWhileMining,
        fc.array(stepArbitrary, { minLength: 1, maxLength: 5 }),
        (station, steps) => {
          const instants = steps.reduce<number[]>(
            (acc, step) => [...acc, (acc.at(-1) ?? station.lastSimulatedAt) + step],
            [],
          )
          const end = instants.at(-1) ?? station.lastSimulatedAt

          const once = simulateStation(station, station.lastSimulatedAt, end, rules)
          const inSteps = simulateInSteps(STATION_TERMS, station, instants)

          expect(inSteps.state).toEqual(once.state)
          expect(inSteps.journal).toEqual(once.journal)
        },
      ),
    )
  })
})

/** A commission only on a sale. */
const tradeTripLineArbitrary = (resourceId: string): fc.Arbitrary<HubTradeTripLine> =>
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

/** One contract per resource, no commission. */
const deliveryLinesArbitrary: fc.Arbitrary<DeliveryTripLine[]> = fc
  .subarray(RESOURCES, { minLength: 1, maxLength: 3 })
  .chain((resources) =>
    fc.tuple(
      ...resources.map((resourceId) =>
        fc
          .record({
            quantity: fc.integer({ min: 1, max: 2_000 }),
            totalCredits: fc.integer({ min: 1, max: 200_000 }),
          })
          .map(({ quantity, totalCredits }): DeliveryTripLine => ({
            side: 'deliver',
            contractId: `contract-${resourceId}`,
            resourceId,
            quantity,
            totalCredits,
            commissionCredits: 0,
          })),
      ),
    ),
  )
  .map((lines) => [...lines])

/**
 * Launched before the station's `lastSimulatedAt`, in any phase that the station has reached: one
 * whose arrival or return is past may still be overdue.
 */
const tradeTripArbitrary = (id: string): fc.Arbitrary<TradeTrip> =>
  fc
    .record({
      launchOffset: fc.integer({ min: -3 * HOUR_MS, max: 0 }),
      legMs: fc.integer({ min: 0, max: 2 * HOUR_MS }),
      backMs: fc.integer({ min: 0, max: 2 * HOUR_MS }),
      phasePick: fc.constantFrom(...TRADE_TRIP_PHASES),
      toCycler: fc.boolean(),
      hubLines: fc
        .subarray(RESOURCES, { minLength: 1, maxLength: 3 })
        .chain((resources) => fc.tuple(...resources.map(tradeTripLineArbitrary))),
      deliveryLines: deliveryLinesArbitrary,
    })
    .map(
      ({
        launchOffset,
        legMs,
        backMs,
        phasePick,
        toCycler,
        hubLines,
        deliveryLines,
      }): TradeTrip => {
        const launchedAt = START + launchOffset
        const arriveAt = launchedAt + legMs
        const returnAt = arriveAt + (toCycler ? backMs : legMs)
        const reached =
          returnAt <= START
            ? phasePick
            : arriveAt <= START && phasePick !== 'completed'
              ? phasePick
              : 'outbound'
        const times = { id, launchedAt, arriveAt, returnAt, phase: reached }
        return toCycler
          ? {
              ...times,
              destination: 'cycler',
              contractWeekId: 'week-1',
              meetingPoint: { x: 1200.5, y: -340.25 },
              lines: deliveryLines,
            }
          : { ...times, destination: 'hub', hubId: 'moon_relay', lines: [...hubLines] }
      },
    )

/** With transit credits that cover the outbound ones and possibly more. */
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

const tradingStationArbitrary: fc.Arbitrary<StationState> = fc
  .record({ station: stationArbitrary, trips: tradeTripsArbitrary })
  .map(({ station, trips }) => ({ ...station, ...trips }))

/**
 * The first building's upgrade and one more trip's arrival and return fall in the same first hours
 * of a run.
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
    const outMs = tripLaunchOffset + tripLegMs
    const inInterval: TradeTrip = {
      ...trip,
      launchedAt,
      arriveAt: launchedAt + outMs,
      // The return leg of a trip to a hub lasts as long as its outbound leg; a delivery trip keeps
      // the return leg it was drawn with.
      returnAt: launchedAt + outMs + (isDeliveryTrip(trip) ? trip.returnAt - trip.arriveAt : outMs),
      phase: 'outbound',
    }
    return {
      ...station,
      buildings,
      tradeTrips: [...station.tradeTrips, inInterval],
      transitCredits: station.transitCredits + tradeTripTransitCredits(inInterval.lines),
    }
  })

/**
 * Two more trips launched at `START` fall in the same hours as the upgrade: one to a hub that only
 * sells, and a delivery trip whose legs differ.
 */
const deliverySaleAndUpgradeStationArbitrary: fc.Arbitrary<StationState> = fc
  .record({
    station: tripAndUpgradeStationArbitrary,
    saleUnits: fc.integer({ min: 1, max: 2_000 }),
    saleCredits: fc.integer({ min: 0, max: 200_000 }),
    saleLegMs: fc.integer({ min: 1, max: HOUR_MS }),
    deliveryLines: deliveryLinesArbitrary,
    outMs: fc.integer({ min: 1, max: HOUR_MS }),
    backMs: fc.integer({ min: 0, max: HOUR_MS }),
  })
  .map(({ station, saleUnits, saleCredits, saleLegMs, deliveryLines, outMs, backMs }) => {
    const sale: TradeTrip = {
      id: 'trip-sale',
      destination: 'hub',
      hubId: 'moon_relay',
      launchedAt: START,
      arriveAt: START + saleLegMs,
      returnAt: START + 2 * saleLegMs,
      phase: 'outbound',
      lines: [
        {
          resourceId: 'metals',
          side: 'sale',
          quantity: saleUnits,
          totalCredits: saleCredits,
          commissionCredits: Math.ceil(saleCredits / 20),
        },
      ],
    }
    const delivery: TradeTrip = {
      id: 'trip-delivery',
      destination: 'cycler',
      contractWeekId: 'week-1',
      meetingPoint: { x: 2500, y: 1250.75 },
      launchedAt: START,
      arriveAt: START + outMs,
      returnAt: START + outMs + backMs,
      phase: 'outbound',
      lines: deliveryLines,
    }
    return {
      ...station,
      tradeTrips: [...station.tradeTrips, sale, delivery],
      transitCredits:
        station.transitCredits +
        tradeTripTransitCredits(sale.lines) +
        tradeTripTransitCredits(delivery.lines),
    }
  })

/** Their sum always passes the return of the trip in the interval. */
const longStepArbitrary = fc.integer({ min: 0, max: 6 * HOUR_MS })

/** Settling in one run or in up to five long steps must give the same state and journal. */
async function expectSplitInvariant(
  stations: fc.Arbitrary<StationState>,
  terms: Parameters<typeof simulateStationWithTerms>[0],
): Promise<void> {
  await fc.assert(
    fc.property(
      stations,
      fc.array(longStepArbitrary, { minLength: 1, maxLength: 5 }),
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
}

describe('simulateStation properties with trade trips', () => {
  it('builds only valid stations', async () => {
    await fc.assert(
      fc.property(tripAndUpgradeStationArbitrary, (station) => {
        expect(() => assertStationState(station)).not.toThrow()
      }),
    )
    await fc.assert(
      fc.property(deliverySaleAndUpgradeStationArbitrary, (station) => {
        expect(() => assertStationState(station)).not.toThrow()
      }),
    )
  })

  it.each(TERM_SETS)(
    'is split-invariant with a delivery trip, a sale trip and an upgrade in one interval, with %s',
    async (_name, terms) => {
      await expectSplitInvariant(deliverySaleAndUpgradeStationArbitrary, terms)
    },
  )

  it.each(TERM_SETS)(
    'is split-invariant with a trip and an upgrade in one interval, with %s',
    async (_name, terms) => {
      await expectSplitInvariant(tripAndUpgradeStationArbitrary, terms)
    },
  )

  it('changes nothing when settled twice to one instant', async () => {
    await fc.assert(
      fc.property(tradingStationArbitrary, longStepArbitrary, (station, step) => {
        const to = station.lastSimulatedAt + step
        const settled = simulateStation(station, station.lastSimulatedAt, to, rules)
        const again = simulateStation(settled.state, to, to, rules)

        expect(again.state).toEqual(settled.state)
        expect(again.journal).toEqual([])
      }),
    )
  })

  it('applies each step of each trip once, at its own instant, and conserves credits', async () => {
    await fc.assert(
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
          const [arrived, returned] = isDeliveryTrip(before)
            ? ['delivery_trip_arrived', 'delivery_trip_returned']
            : ['trade_trip_arrived', 'trade_trip_returned']
          expect(ownEntries.map(({ kind, occurredAt }) => ({ kind, occurredAt }))).toEqual([
            ...(arrives ? [{ kind: arrived, occurredAt: before.arriveAt }] : []),
            ...(returns ? [{ kind: returned, occurredAt: before.returnAt }] : []),
          ])
          if (arrives) {
            released += tradeTripTransitCredits(before.lines)
          }
        })
        expect(state.walletCredits - station.walletCredits).toBe(released)
      }),
    )
  })

  it('never reduces the goods a trip brings home, over capacity or not', async () => {
    // Without factories, water burners, a course and rigs out, nothing else changes the inventory.
    const storesOnly = tradingStationArbitrary.map((station) => ({
      ...station,
      buildings: station.buildings.filter(
        (building) => building.job === null && !WATER_BURNERS.includes(building.buildingType),
      ),
      course: null,
      miningOperations: [],
      waitingBuilds: [],
    }))
    await fc.assert(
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

  it.each(TERM_SETS)(
    'is split-invariant when a trip brings water home to a station that burns it, with %s',
    async (_name, terms) => {
      // A busy station (burners, factories, rigs) with one more trip that buys water and returns
      // in the run: the return moves the dry and fits instants of the burn.
      const waterTripStation = fc
        .record({
          station: busyStationArbitrary,
          legMs: fc.integer({ min: 1, max: 2 * HOUR_MS }),
          units: fc.integer({ min: 1, max: 2_000 }),
          totalCredits: fc.integer({ min: 0, max: 50_000 }),
        })
        .map(({ station, legMs, units, totalCredits }): StationState => {
          const trip: TradeTrip = {
            id: 'trip-water',
            destination: 'hub',
            hubId: 'moon_relay',
            launchedAt: START,
            arriveAt: START + legMs,
            returnAt: START + 2 * legMs,
            phase: 'outbound',
            lines: [
              {
                resourceId: 'water',
                side: 'purchase',
                quantity: units,
                totalCredits,
                commissionCredits: 0,
              },
            ],
          }
          return {
            ...station,
            tradeTrips: [trip],
            walletCredits: 0,
            transitCredits: tradeTripTransitCredits(trip.lines),
          }
        })
      await fc.assert(
        fc.property(
          waterTripStation,
          fc.array(stepArbitrary, { minLength: 1, maxLength: 5 }),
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

            expect(canonical(inSteps.state)).toEqual(canonical(once.state))
            expect(inSteps.journal).toEqual(once.journal)
          },
        ),
      )
    },
  )
})
