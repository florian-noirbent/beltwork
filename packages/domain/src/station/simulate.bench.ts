import { describe, expect, test } from 'vitest'
import { quantityMap } from '../test-support/quantity-map.js'
import { REPLAY_TERMS } from '../test-support/replay-terms.js'
import { testStationRules } from '../test-support/station-rules.js'
import { stationEfficiency } from './efficiency.js'
import type { FactoryJob } from './factory.js'
import type { StationRules } from './rules.js'
import { runStartPass, simulateStation, simulateStationWithTerms } from './simulate.js'
import type { StationState } from './state.js'
import { nextWakeAt, STATION_WAKE_WINDOW_MS } from './wake.js'

/**
 * Settles 30 simulated days of a station whose refinery makes polymer parts and whose assembler
 * turns them into coolant packs, both continuously and with inputs for the whole time (ADR-0006,
 * Consequences: cost grows with cycles). Run it with `npm run bench -w @beltwork/domain`. The
 * roadmap item `P3-02` asks for well under 50 ms per settle. It also times the wake look-ahead
 * that every settle of such a station runs (`nextWakeAt`, roadmap item `P3-08`).
 *
 * The inputs of 30 days take far more room than a storage of the config holds, so the bench
 * gives its storage building a capacity of 10 000 m3: every start checks the capacity (ADR-0007,
 * section 8), and the check never blocks. A reactor and life support burn water the whole time
 * (ADR-0007, section 6), and the assembler takes water as an input, so the fast path burns between
 * every two cycle ends and looks for the dry instant after each of them. Every start reads the
 * station efficiency factor (ADR-0007, section 7). Radiators at level 10 dissipate the heat of both
 * factories at level 10 and the reactor covers their draw, so the factor stays at full speed and
 * the bench runs the most cycles that the factories can run. With radiators at level 7 the factor
 * of the factories at level 10 is 937: the fast path then computes the factor at every start, for
 * nearly as many cycles, which is its most expensive case.
 */
const START = Date.UTC(2027, 0, 1)
const THIRTY_DAYS_MS = 30 * 24 * 3_600_000

const rules: StationRules = {
  ...testStationRules,
  storage: {
    ...testStationRules.storage,
    capacityScaling: new Map([
      ['storage', { stat: 'inventory_capacity_m3', base: 10_000, per_level_add: 0 }],
    ]),
  },
}

function pending(blueprintId: string): FactoryJob {
  return {
    status: 'pending',
    blueprintId,
    targetCycles: null,
    cyclesCompleted: 0,
    outputRemainders: new Map(),
  }
}

/**
 * The chained station at a level of both factories and a level of its radiators, after the start
 * pass of its two new jobs.
 */
function chainedStation(level: number, radiatorsLevel: number): StationState {
  const placed: StationState = {
    id: 'station-1',
    playerId: 'player-1',
    position: { x: 0, y: 0 },
    miningOperations: [],
    lastSimulatedAt: START,
    buildings: [
      {
        id: 'b-fusion_reactor',
        buildingType: 'fusion_reactor',
        slotIndex: 2,
        level: 1,
        upgrade: null,
        job: null,
      },
      {
        id: 'b-refinery',
        buildingType: 'refinery',
        slotIndex: 3,
        level,
        upgrade: null,
        job: pending('refine_polymer_parts'),
      },
      {
        id: 'b-assembler',
        buildingType: 'assembler',
        slotIndex: 4,
        level,
        upgrade: null,
        job: pending('assemble_emergency_coolant_pack'),
      },
      {
        id: 'b-life_support',
        buildingType: 'life_support',
        slotIndex: 5,
        level: 1,
        upgrade: null,
        job: null,
      },
      {
        id: 'b-storage',
        buildingType: 'storage',
        slotIndex: 6,
        level: 1,
        upgrade: null,
        job: null,
      },
      {
        id: 'b-radiators',
        buildingType: 'radiators',
        slotIndex: 7,
        level: radiatorsLevel,
        upgrade: null,
        job: null,
      },
    ],
    inventory: quantityMap([
      ['carbon_materials', 2_000_000],
      ['polymer_parts', 6],
      ['water', 1_000_000],
    ]),
    tradeTrips: [],
    walletCredits: 0,
    transitCredits: 0,
    consumptionRemainders: new Map(),
    conditions: [],
  }
  return runStartPass(placed, rules).state
}

describe.each([
  { level: 1, radiatorsLevel: 10, permille: 1000 },
  { level: 10, radiatorsLevel: 10, permille: 1000 },
  { level: 10, radiatorsLevel: 7, permille: 937 },
])(
  '30 days of two chained factories at level $level with radiators at level $radiatorsLevel',
  ({ level, radiatorsLevel, permille }) => {
    const station = chainedStation(level, radiatorsLevel)

    test(`starts its cycles at a station factor of ${permille}`, () => {
      expect(stationEfficiency(station, rules).stationPermille).toBe(permille)
    })

    test('runs both factories for the whole 30 days', () => {
      const { state } = simulateStation(station, START, START + THIRTY_DAYS_MS, rules)
      expect(state.buildings.slice(1, 3).map((building) => building.job?.status)).toEqual([
        'running',
        'running',
      ])
    })

    const settle = () => simulateStation(station, START, START + THIRTY_DAYS_MS, rules)
    const replay = () =>
      simulateStationWithTerms(REPLAY_TERMS, station, START, START + THIRTY_DAYS_MS, rules)

    test('settles with the fast path in well under 50 ms, as the replay would', async ({
      bench,
    }) => {
      expect(settle()).toEqual(replay())
      const result = await bench.compare(
        bench('simulateStation (fast path)', settle),
        bench('cycle-by-cycle replay', replay),
        { iterations: 5, warmupIterations: 1 },
      )
      expect(result.get('simulateStation (fast path)').latency.mean).toBeLessThan(50)
    })

    // The settle use case calls `nextWakeAt` after every settle, reads included (roadmap item
    // `P3-08`). Neither job of this station ever blocks, so the look-ahead runs to its end, which
    // from `START`, the start of a wake window, is two whole windows away: its longest case,
    // and the cost of a settle over that span.
    test('finds the wake, two windows ahead, in well under 5 ms', async ({ bench }) => {
      const wake = nextWakeAt(station, rules)
      expect(wake).toBeGreaterThanOrEqual(START + 2 * STATION_WAKE_WINDOW_MS)
      const twoWindows = START + 2 * STATION_WAKE_WINDOW_MS - 1
      const result = await bench.compare(
        bench('nextWakeAt', () => nextWakeAt(station, rules)),
        bench('simulateStation over two windows', () =>
          simulateStation(station, START, twoWindows, rules),
        ),
        { iterations: 20, warmupIterations: 2 },
      )
      expect(result.get('nextWakeAt').latency.mean).toBeLessThan(5)
    })
  },
)
