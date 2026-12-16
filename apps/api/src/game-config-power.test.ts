import {
  burnRates,
  essentialDemandWithNewRigW,
  isLaunchUnderpowered,
  nextChangeAt,
  powerPermille,
  simulateStation,
  stationPowerBalance,
  toQuantity,
  type FactoryJob,
  type MiningOperation,
  type StationBuildingState,
  type StationRules,
  type StationState,
} from '@beltwork/domain'
import type { GameCatalog } from '@beltwork/game-config'
import { beforeAll, describe, expect, it } from 'vitest'
import { loadApiGameConfig } from './game-config.js'

const START = Date.parse('2027-01-04T10:00:00.000Z')

/** A building at a level, with no job and no upgrade. */
function building(buildingType: string, slotIndex: number, level = 1): StationBuildingState {
  return { id: `b-${slotIndex}`, buildingType, slotIndex, level, upgrade: null, job: null }
}

/** A factory running a cycle of a blueprint, started at `START`. */
function runningFactory(
  buildingType: string,
  slotIndex: number,
  level: number,
  blueprintId: string,
): StationBuildingState {
  const job: FactoryJob = {
    status: 'running',
    blueprintId,
    targetCycles: null,
    cyclesCompleted: 0,
    outputRemainders: new Map(),
    cycle: { startedAt: START, durationMs: 60_000, outputPermille: 1_000 },
  }
  return { ...building(buildingType, slotIndex, level), job }
}

/** A rig away: an operation mining at an asteroid until a day after `START`. */
function rigAway(index: number): MiningOperation {
  return {
    id: `away-${index}`,
    asteroidId: `asteroid-${index}`,
    asteroidTemplateId: 'common_chondrite',
    phase: 'mining',
    startedAt: START,
    phaseStartedAt: START,
    phaseFinishAt: START + 24 * 60 * 60 * 1000,
    completedAt: null,
    cargoCapacity: 600,
    travelMs: 0,
    miningRateUnitsPerMin: 60,
    quantity: 0,
    quantityTarget: 600,
    returnReason: null,
    estimatedAsteroidRemainingUnits: null,
    asteroidRemainingUnitsAtLaunch: null,
  }
}

function station(
  buildings: readonly StationBuildingState[],
  water: number,
  rigsAway = 0,
): StationState {
  return {
    id: 'station-1',
    playerId: 'player-1',
    position: { x: 0, y: 0 },
    lastSimulatedAt: START,
    buildings,
    inventory: new Map([['water', toQuantity(water)]]),
    tradeTrips: [],
    walletCredits: 0,
    transitCredits: 0,
    consumptionRemainders: new Map(),
    conditions: [],
    miningOperations: Array.from({ length: rigsAway }, (_, index) => rigAway(index)),
  }
}

/** The station of example 1 of ADR-0007, row a, with a level per building type. */
function exampleStation(levels: Record<string, number> = {}): StationBuildingState[] {
  const level = (type: string) => levels[type] ?? 1
  return [
    building('fusion_reactor', 1, level('fusion_reactor')),
    building('storage', 2, level('storage')),
    building('life_support', 3, level('life_support')),
    building('scanner_survey', 4, level('scanner_survey')),
    building('mining_docks', 5, level('mining_docks')),
    building('radiators', 6, level('radiators')),
    runningFactory('refinery', 7, level('refinery'), 'refine_metal_plates'),
  ]
}

/**
 * The water and power rules of `@beltwork/domain` built from the repository's `gameconfig/`. The
 * domain tests use fixed copies of the burn rates, draws and generation, because the domain may
 * not load the config. These tests read the real files: a config change that moves the power
 * figures of worked example 1 or the water figures of worked example 2 of ADR-0007 fails here.
 * The power figures are those of the record, and the rows with a rig away include the draw per rig
 * that roadmap item `P5-07` added after the record, as its section 12 states. The burn rates are
 * those of the balancing pass (roadmap item `P7-12`): 0.002 water per second in the reactor and
 * 0.001 in life support, 3 millionths per millisecond together against the record's 80, so example
 * 2 lasts about 27 times as long here.
 */
describe('water and power rules on the repository config', () => {
  let catalog: GameCatalog
  let rules: StationRules

  beforeAll(async () => {
    const config = await loadApiGameConfig()
    catalog = config.catalog
    rules = config.stationRules
  })

  it('reads the generation stat and the launch check that station_constraints names', () => {
    const constraints = catalog.config.buildings.station_constraints
    expect(constraints.power_generation_stat).toBe('power_generation_kw')
    expect(rules.power.launchPowerCheck).toBe(constraints.launch_power_check)
    expect(
      [...rules.power.buildings].map(([type, power]) => [type, power.role.kind]).sort(),
    ).toEqual([
      ['assembler', 'factory'],
      ['fusion_reactor', 'generator'],
      ['life_support', 'passive'],
      ['mining_docks', 'rig_dock'],
      ['radiators', 'passive'],
      ['refinery', 'factory'],
      ['scanner_survey', 'passive'],
      ['storage', 'passive'],
      ['trade_dock', 'passive'],
    ])
  })

  it('burns the water of the reactor and of life support, in millionths per millisecond', () => {
    expect(burnRates(exampleStation(), rules.consumption)).toEqual(new Map([['water', 3]]))
  })

  it('gives the power figures of rows a, b, e and f of example 1 of ADR-0007', () => {
    const rows = {
      a: station(exampleStation(), 1_000),
      b: station(exampleStation(), 1_000, 1),
      e: station(
        exampleStation().filter((entry) => entry.buildingType !== 'radiators'),
        1_000,
      ),
      f: station(exampleStation(), 0),
    }
    const figures = Object.fromEntries(
      Object.entries(rows).map(([row, state]) => {
        const balance = stationPowerBalance(state, rules)
        return [row, { ...balance, power: powerPermille(balance) }]
      }),
    )
    expect(figures).toEqual({
      a: { generationW: 120_000, demandW: 35_000, power: 1000 },
      // The docks draw 18 000 W and 6 000 W for the rig away (P5-07).
      b: { generationW: 120_000, demandW: 55_000, power: 1000 },
      e: { generationW: 120_000, demandW: 32_000, power: 1000 },
      f: { generationW: 80_000, demandW: 35_000, power: 1000 },
    })
  })

  it('gives the power deficit of row g of example 1 of ADR-0007', () => {
    const rowG = station(
      [
        building('fusion_reactor', 1),
        building('storage', 2),
        building('life_support', 3, 10),
        building('scanner_survey', 4),
        building('mining_docks', 5, 10),
        building('radiators', 6, 10),
        runningFactory('refinery', 7, 10, 'refine_coolant_cells'),
        runningFactory('assembler', 8, 10, 'assemble_station_parts'),
      ],
      1_000,
      1,
    )
    // The docks draw round((18 + 6) * 1.11^9 * 1000) = 61 393 W with the rig away (P5-07).
    const balance = stationPowerBalance(rowG, rules)
    expect(balance).toEqual({ generationW: 120_000, demandW: 203_954 })
    expect(powerPermille(balance)).toBe(588)
  })

  it('lets a dry reactor launch the rig of mining docks at their highest level', () => {
    const docks = catalog.config.buildings.buildings.find((entry) => entry.id === 'mining_docks')
    const dry = station(
      [
        building('fusion_reactor', 1),
        building('storage', 2),
        building('life_support', 3),
        building('scanner_survey', 4),
        building('mining_docks', 5, docks?.max_level ?? 1),
        building('radiators', 6),
      ],
      0,
    )
    expect(stationPowerBalance(dry, rules).generationW).toBe(80_000)
    expect(essentialDemandWithNewRigW(dry, rules)).toBe(15_000 + 61_393)
    expect(isLaunchUnderpowered(dry, rules)).toBe(false)
  })

  it('refuses a dry station with docks at their highest level a second rig (P5-07)', () => {
    const docks = catalog.config.buildings.buildings.find((entry) => entry.id === 'mining_docks')
    expect(docks?.power_rules.active_kw_per_rig).toBe(6)
    const dryWithOneRigAway = station(
      [
        building('fusion_reactor', 1),
        building('storage', 2),
        building('life_support', 3),
        building('scanner_survey', 4),
        building('mining_docks', 5, docks?.max_level ?? 1),
        building('radiators', 6),
      ],
      0,
      1,
    )
    // (18 + 2 * 6) * 1.11^9 = 76.741 kW for the docks with the new rig.
    expect(essentialDemandWithNewRigW(dryWithOneRigAway, rules)).toBe(15_000 + 76_741)
    expect(isLaunchUnderpowered(dryWithOneRigAway, rules)).toBe(true)
    const unchecked: StationRules = { ...rules, power: { ...rules.power, launchPowerCheck: false } }
    expect(isLaunchUnderpowered(dryWithOneRigAway, unchecked)).toBe(false)
  })

  it('runs the reactor and life support dry at the instant of example 2 of ADR-0007, at the retuned rates', () => {
    // 100 units burn at 3 millionths per millisecond: dry after ceil(100 000 000 / 3) =
    // 33 333 334 ms, against the 1 250 000 ms of the record. The settle of the example burns
    // 3 * 420 123 = 1 260 369 millionths: two units leave the inventory, and 739 631 millionths of
    // the second are left.
    const supplied = station(
      [building('fusion_reactor', 1), building('storage', 2), building('life_support', 3)],
      100,
    )
    expect(nextChangeAt(supplied, rules)).toBe(START + 33_333_334)
    const settled = simulateStation(supplied, START, START + 420_123, rules).state
    expect(settled.inventory.get('water')).toBe(98)
    expect(settled.consumptionRemainders.get('water')).toBe(739_631)
    expect(nextChangeAt(settled, rules)).toBe(START + 33_333_334)
    const dry = simulateStation(settled, START + 420_123, START + 33_333_334, rules).state
    expect(dry.inventory.get('water')).toBe(0)
    expect(stationPowerBalance(dry, rules).generationW).toBe(80_000)
  })
})
