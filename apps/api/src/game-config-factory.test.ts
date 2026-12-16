import {
  evaluateStat,
  factoryCycleDurationMs,
  runStartPass,
  STATION_CONDITION_HOLD_MS,
  simulateStation,
  stationRulesFromCatalog,
  toQuantity,
  type StationRules,
  type StationState,
} from '@beltwork/domain'
import type { GameCatalog } from '@beltwork/game-config'
import { beforeAll, describe, expect, it } from 'vitest'
import { loadApiGameConfig } from './game-config.js'

/**
 * The factory rules of `@beltwork/domain` built from the repository's `gameconfig/`. The domain
 * tests use fixed copies of the factory values, because the domain may not load the config. These
 * tests read the real files: a config change that the rules cannot work with, or that moves the
 * numbers of the worked examples of ADR-0006, fails here.
 */
describe('factory rules on the repository config', () => {
  let catalog: GameCatalog
  let rules: StationRules

  beforeAll(async () => {
    const config = await loadApiGameConfig()
    catalog = config.catalog
    rules = config.stationRules
  })

  it('has every blueprint, and the stats of every building that runs one', () => {
    expect([...rules.blueprints.keys()].sort()).toEqual([...catalog.blueprintsById.keys()].sort())
    for (const blueprint of rules.blueprints.values()) {
      const source = catalog.blueprintsById.get(blueprint.id)
      expect(blueprint).toEqual({
        id: source?.id,
        buildingType: source?.building_id,
        inputs: source?.inputs.map((line) => ({
          resourceKey: line.resource_id,
          amount: line.amount,
        })),
        outputs: source?.outputs.map((line) => ({
          resourceKey: line.resource_id,
          amount: line.amount,
        })),
        baseDurationSec: source?.base_duration_sec,
        minBuildingLevel: source?.unlock_prereqs.building_level_min,
        basePowerKw: source?.base_power_kw,
        baseHeatHps: source?.base_heat_hps,
      })
    }
    expect([...rules.factoryBuildings.keys()].sort()).toEqual(['assembler', 'refinery'])
    expect(rules.factoryBuildings.get('refinery')?.efficiency?.stat).toBe(
      'blueprint_efficiency_multiplier',
    )
    expect(rules.factoryBuildings.get('assembler')?.efficiency).toBeNull()
  })

  it('takes the largest batch from global_rules.max_batch_cycles', () => {
    expect(rules.maxBatchCycles).toBe(catalog.config.blueprints.global_rules.max_batch_cycles)
    expect(rules.maxBatchCycles).toBe(1000)
  })

  it('refuses a config in which a building that runs a blueprint does not scale the speed stat', () => {
    const { asteroids, blueprints, buildings, resources } = catalog.config
    const withoutSpeed = {
      config: {
        asteroids,
        blueprints,
        resources,
        buildings: {
          ...buildings,
          buildings: buildings.buildings.map((building) =>
            building.id === 'assembler' ? { ...building, level_scaling: [] } : building,
          ),
        },
      },
    }
    expect(() => stationRulesFromCatalog(withoutSpeed)).toThrow(
      /assembler runs blueprints but does not scale production_speed_multiplier/,
    )
  })

  it('gives the numbers of worked example 1 of ADR-0006', () => {
    const start = Date.parse('2027-01-04T10:00:00.000Z')
    const placed: StationState = {
      id: 'station-1',
      playerId: 'player-1',
      position: { x: 0, y: 0 },
      miningOperations: [],
      lastSimulatedAt: start,
      buildings: [
        {
          id: 'b-refinery',
          buildingType: 'refinery',
          slotIndex: 3,
          level: 3,
          upgrade: null,
          job: {
            status: 'pending',
            blueprintId: 'refine_metal_plates',
            targetCycles: null,
            cyclesCompleted: 0,
            outputRemainders: new Map(),
          },
        },
        // The example's station is within storage capacity (ADR-0007, section 8).
        {
          id: 'b-storage',
          buildingType: 'storage',
          slotIndex: 4,
          level: 1,
          upgrade: null,
          job: null,
        },
      ],
      inventory: new Map([['metals', toQuantity(45)]]),
      tradeTrips: [],
      walletCredits: 0,
      transitCredits: 0,
      consumptionRemainders: new Map(),
      conditions: [],
    }
    // The example comes before the station factor of ADR-0007 and its station has no reactor or
    // radiators, so a floor of 1 keeps its cycles at full speed (ADR-0007, section 7).
    const fullSpeed: StationRules = { ...rules, efficiencyFloorPermille: 1000 }
    const started = runStartPass(placed, fullSpeed).state
    // Metal Plating lasts 120 seconds since the balancing pass (P7-12), twice the record's 60: a
    // cycle at level 3 lasts ceil(120 000 / 1.2544) = 95 664 ms, and the fourth ends 382 656 ms in.
    const blockedAt = Date.parse('2027-01-04T10:06:22.656Z')

    const { state } = simulateStation(started, start, blockedAt, fullSpeed)

    expect(Object.fromEntries(state.inventory)).toEqual({ metals: 5, metal_plates: 24 })
    expect(state.buildings[0]?.job).toMatchObject({
      status: 'blocked',
      blockedReason: 'missing_inputs',
      cyclesCompleted: 4,
      outputRemainders: new Map([['metal_plates', 960]]),
    })
  })

  // The journal summarises the waits of a factory that a slower one feeds because each wait falls
  // within the hold of its condition record (roadmap item `P4-07`, ADR-0007, section 9). That
  // holds while every cycle, at the slowest speed of its building and at the efficiency floor, is
  // shorter than the hold, which is a constant of the domain and not a value of the config.
  it('runs every cycle at the efficiency floor in less than the condition hold', () => {
    for (const blueprint of rules.blueprints.values()) {
      const building = rules.factoryBuildings.get(blueprint.buildingType)
      if (building === undefined) {
        throw new Error(`no factory rules for ${blueprint.buildingType}`)
      }
      const slowest = factoryCycleDurationMs(
        blueprint.baseDurationSec,
        evaluateStat(building.speed, blueprint.minBuildingLevel),
        rules.efficiencyFloorPermille,
      )
      expect(slowest, blueprint.id).toBeLessThan(STATION_CONDITION_HOLD_MS)
    }
  })
})
