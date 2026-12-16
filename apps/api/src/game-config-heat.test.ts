import {
  heatPermille,
  runStartPass,
  stationEfficiency,
  stationHeatBalance,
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

/** A building at a level, with a job or none and no upgrade. */
function building(
  buildingType: string,
  slotIndex: number,
  level = 1,
  job: FactoryJob | null = null,
): StationBuildingState {
  return { id: `b-${slotIndex}`, buildingType, slotIndex, level, upgrade: null, job }
}

/** A job that the next start pass starts. */
function pending(blueprintId: string): FactoryJob {
  return {
    status: 'pending',
    blueprintId,
    targetCycles: null,
    cyclesCompleted: 0,
    outputRemainders: new Map(),
  }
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

/** A station that holds enough water and inputs for the cycles the start pass starts. */
function station(buildings: readonly StationBuildingState[], water = 1_000, rigsAway = 0) {
  const state: StationState = {
    id: 'station-1',
    playerId: 'player-1',
    position: { x: 0, y: 0 },
    lastSimulatedAt: START,
    buildings,
    inventory: new Map([
      ['water', toQuantity(water)],
      ['metals', toQuantity(100)],
      ['metal_plates', toQuantity(100)],
      ['wire_spools', toQuantity(100)],
      ['coolant_cells', toQuantity(100)],
    ]),
    tradeTrips: [],
    walletCredits: 0,
    transitCredits: 0,
    consumptionRemainders: new Map(),
    conditions: [],
    miningOperations: Array.from({ length: rigsAway }, (_, index) => rigAway(index)),
  }
  return state
}

/** The station of example 1 of ADR-0007 with a level per building type, before its start pass. */
function exampleStation(levels: Record<string, number> = {}): StationBuildingState[] {
  const level = (type: string) => levels[type] ?? 1
  return [
    building('fusion_reactor', 1, level('fusion_reactor')),
    building('storage', 2, level('storage')),
    building('life_support', 3, level('life_support')),
    building('scanner_survey', 4, level('scanner_survey')),
    building('mining_docks', 5, level('mining_docks')),
    building('radiators', 6, level('radiators')),
    building('refinery', 7, level('refinery'), pending('refine_metal_plates')),
  ]
}

/** The duration of the cycle that a building runs, or `null` when it runs none. */
function cycleMs(state: StationState, slotIndex: number): number | null {
  const job = state.buildings.find((entry) => entry.slotIndex === slotIndex)?.job
  return job?.status === 'running' ? job.cycle.durationMs : null
}

/**
 * The heat rules and the station factor of `@beltwork/domain` built from the repository's
 * `gameconfig/`. The domain tests use fixed copies of the heat values, because the domain may not
 * load the config. These tests read the real files: a config change that moves the heat figures or
 * the factors of worked example 1 of ADR-0007 fails here. The situations are those of the record.
 * The dissipation is that of the constraint pass (roadmap item `P4-08`): radiators at level 1
 * dissipate 7.5 heat units per second instead of the record's 3.6, so every row with radiators
 * runs its refinery at full speed here, where the record's rows a to c are slowed by heat. The
 * balancing pass (roadmap item `P7-12`) then doubled every cycle time (Metal Plating lasts 120
 * seconds, 480 at the floor) and set the growth of the dissipation to 1.15 per level.
 */
describe('heat rules and the station factor on the repository config', () => {
  let catalog: GameCatalog
  let rules: StationRules

  beforeAll(async () => {
    const config = await loadApiGameConfig()
    catalog = config.catalog
    rules = config.stationRules
  })

  it('reads the dissipation stat and the floor that station_constraints names', () => {
    const constraints = catalog.config.buildings.station_constraints
    expect(constraints.heat_dissipation_stat).toBe('heat_dissipation_hps')
    expect(constraints.efficiency_floor).toBe(0.25)
    expect(rules.efficiencyFloorPermille).toBe(250)
    expect([...rules.heat.dissipationScaling.keys()]).toEqual(['radiators'])
    expect(
      [...rules.heat.buildings].map(([type, heat]) => [type, heat.active?.source ?? null]).sort(),
    ).toEqual([
      ['assembler', 'blueprint'],
      ['fusion_reactor', 'building'],
      ['life_support', null],
      ['mining_docks', 'building'],
      ['radiators', null],
      ['refinery', 'blueprint'],
      ['scanner_survey', null],
      ['storage', null],
      ['trade_dock', null],
    ])
  })

  // Rows b and c add the 6 000 W of the rig away (P5-07) to the figures of the record: power is
  // still covered, so the factors do not change.
  it.each([
    ['a', {}, 0, 35_000, 5_000, 7_500, 1000, 120_000],
    ['b', {}, 1, 55_000, 6_500, 7_500, 1000, 120_000],
    ['c', { radiators: 3 }, 1, 55_000, 6_500, 9_919, 1000, 120_000],
    ['d', { radiators: 3 }, 0, 35_000, 5_000, 9_919, 1000, 120_000],
  ])(
    'gives row %s of example 1 of ADR-0007',
    (_row, levels, rigsAway, demand, heat, dissipation, factor, durationMs) => {
      const started = runStartPass(station(exampleStation(levels), 1_000, rigsAway), rules).state
      expect(stationEfficiency(started, rules)).toMatchObject({
        power: { generationW: 120_000, demandW: demand },
        heat: { productionMhps: heat, dissipationMhps: dissipation },
        stationPermille: factor,
      })
      expect(cycleMs(started, 7)).toBe(durationMs)
    },
  )

  it('gives row e of example 1 of ADR-0007: no radiators, the floor', () => {
    const buildings = exampleStation().filter((entry) => entry.buildingType !== 'radiators')
    const started = runStartPass(station(buildings), rules).state
    expect(stationEfficiency(started, rules)).toMatchObject({
      power: { generationW: 120_000, demandW: 32_000 },
      heat: { productionMhps: 5_000, dissipationMhps: 0 },
      heatPermille: 0,
      stationPermille: 250,
    })
    expect(cycleMs(started, 7)).toBe(480_000)
  })

  it('gives row f of example 1 of ADR-0007: water has run out, and dry life support holds the floor', () => {
    const dry = runStartPass(station(exampleStation(), 0), rules).state
    const balance = stationHeatBalance(dry, rules)
    expect(balance).toEqual({ productionMhps: 3_600, dissipationMhps: 7_500 })
    expect(heatPermille(balance)).toBe(1000)
    expect(stationEfficiency(dry, rules)).toMatchObject({
      powerPermille: 1000,
      heatPermille: 1000,
      lifeSupportDry: true,
      stationPermille: 250,
    })
    expect(cycleMs(dry, 7)).toBe(480_000)
  })

  it('gives row g of example 1 of ADR-0007: power is the lower factor', () => {
    const placed = station(
      [
        building('fusion_reactor', 1),
        building('storage', 2),
        building('life_support', 3, 10),
        building('scanner_survey', 4),
        building('mining_docks', 5, 10),
        building('radiators', 6, 10),
        building('refinery', 7, 10, pending('refine_coolant_cells')),
        building('assembler', 8, 10, pending('assemble_station_parts')),
      ],
      1_000,
      1,
    )
    const started = runStartPass(placed, rules).state
    // The docks draw 61 393 W with the rig away (P5-07) instead of the record's 46 045 W, and the
    // radiators at level 10 dissipate round(7 500 * 1.15^9) = 26 384 mhps (P7-12).
    expect(stationEfficiency(started, rules)).toEqual({
      power: { generationW: 120_000, demandW: 203_954 },
      heat: { productionMhps: 18_099, dissipationMhps: 26_384 },
      powerPermille: 588,
      heatPermille: 1000,
      lifeSupportDry: false,
      stationPermille: 588,
    })
  })
})
