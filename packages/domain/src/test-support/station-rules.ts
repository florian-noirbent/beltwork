import type { MiningRig } from '../mining/operation.js'
import type { BuildingConstruction } from '../station/commands/build.js'
import type { FactoryBlueprint, StationRules } from '../station/rules.js'

/**
 * Copies of `gameconfig/` values at the dates of ADR-0006 and ADR-0007, the ones their worked
 * examples use, since the domain may not load the config. The `game-config-*.test.ts` files of
 * `apps/api/src` check the examples against the real config.
 */
const blueprints: readonly FactoryBlueprint[] = [
  {
    id: 'refine_metal_plates',
    buildingType: 'refinery',
    inputs: [{ resourceKey: 'metals', amount: 10 }],
    outputs: [{ resourceKey: 'metal_plates', amount: 6 }],
    baseDurationSec: 60,
    minBuildingLevel: 1,
    basePowerKw: 16,
    baseHeatHps: 1.6,
  },
  {
    id: 'refine_polymer_parts',
    buildingType: 'refinery',
    inputs: [{ resourceKey: 'carbon_materials', amount: 10 }],
    outputs: [{ resourceKey: 'polymer_parts', amount: 7 }],
    baseDurationSec: 62,
    minBuildingLevel: 1,
    basePowerKw: 15,
    baseHeatHps: 1.3,
  },
  {
    id: 'refine_coolant_cells',
    buildingType: 'refinery',
    inputs: [
      { resourceKey: 'water', amount: 14 },
      { resourceKey: 'metals', amount: 4 },
    ],
    outputs: [{ resourceKey: 'coolant_cells', amount: 6 }],
    baseDurationSec: 90,
    minBuildingLevel: 2,
    basePowerKw: 18,
    baseHeatHps: 1.9,
  },
  {
    id: 'assemble_emergency_coolant_pack',
    buildingType: 'assembler',
    inputs: [
      { resourceKey: 'polymer_parts', amount: 6 },
      { resourceKey: 'water', amount: 10 },
    ],
    outputs: [{ resourceKey: 'coolant_cells', amount: 5 }],
    baseDurationSec: 95,
    minBuildingLevel: 1,
    basePowerKw: 20,
    baseHeatHps: 1.8,
  },
  {
    id: 'assemble_station_parts',
    buildingType: 'assembler',
    inputs: [
      { resourceKey: 'metal_plates', amount: 10 },
      { resourceKey: 'wire_spools', amount: 6 },
      { resourceKey: 'coolant_cells', amount: 4 },
    ],
    outputs: [{ resourceKey: 'station_parts', amount: 2 }],
    baseDurationSec: 180,
    minBuildingLevel: 2,
    basePowerKw: 28,
    baseHeatHps: 2.4,
  },
]

/** Level `n` costs `10 * 2 ^ (n - 1)` metals and takes `2 ^ (n - 1)` minutes. */
function testConstruction(buildingsRequired: string[]): BuildingConstruction {
  return {
    max_level: 10,
    unlock_prereqs: { buildings_required: buildingsRequired },
    base_build_cost: { metals: 10 },
    base_build_time_sec: 60,
    upgrade_curve: { cost_multiplier_per_level: 2, time_multiplier_per_level: 2 },
  }
}

export const testStationRules: StationRules = {
  maxBatchCycles: 1000,
  blueprints: new Map(blueprints.map((blueprint) => [blueprint.id, blueprint])),
  factoryBuildings: new Map([
    [
      'refinery',
      {
        speed: { stat: 'production_speed_multiplier', base: 1, per_level_multiplier: 1.12 },
        efficiency: {
          stat: 'blueprint_efficiency_multiplier',
          base: 1,
          per_level_multiplier: 1.02,
        },
      },
    ],
    [
      'assembler',
      {
        speed: { stat: 'production_speed_multiplier', base: 1, per_level_multiplier: 1.1 },
        efficiency: null,
      },
    ],
  ]),
  storage: {
    volumesCm3: new Map([
      ['water', 1000],
      ['metals', 800],
      ['conductors', 700],
      ['carbon_materials', 1200],
      ['metal_plates', 1000],
      ['wire_spools', 1000],
      ['polymer_parts', 1200],
      ['coolant_cells', 1500],
      ['rig_kits', 3000],
      ['station_parts', 4000],
    ]),
    capacityScaling: new Map([
      ['storage', { stat: 'inventory_capacity_m3', base: 60, per_level_add: 40 }],
    ]),
  },
  consumption: new Map([
    ['fusion_reactor', [{ resourceKey: 'water', millionthsPerMs: 50 }]],
    ['life_support', [{ resourceKey: 'water', millionthsPerMs: 30 }]],
  ]),
  power: {
    buildings: new Map([
      [
        'fusion_reactor',
        {
          idleKw: 0,
          role: {
            kind: 'generator',
            generation: { stat: 'power_generation_kw', base: 120, per_level_multiplier: 1.28 },
            dryKw: 80,
          },
        },
      ],
      ['storage', { idleKw: 2, role: { kind: 'passive' } }],
      ['life_support', { idleKw: 6, role: { kind: 'passive' } }],
      ['scanner_survey', { idleKw: 4, role: { kind: 'passive' } }],
      ['refinery', { idleKw: 5, role: { kind: 'factory', activeScalePerLevel: 1.12 } }],
      ['assembler', { idleKw: 6, role: { kind: 'factory', activeScalePerLevel: 1.12 } }],
      [
        'mining_docks',
        {
          idleKw: 4,
          role: { kind: 'rig_dock', activeKw: 18, activeKwPerRig: 0, activeScalePerLevel: 1.11 },
        },
      ],
      ['radiators', { idleKw: 3, role: { kind: 'passive' } }],
      ['station_thrusters', { idleKw: 3, role: { kind: 'thruster' } }],
    ]),
    launchPowerCheck: true,
  },
  heat: {
    buildings: new Map([
      [
        'fusion_reactor',
        { idleHps: 0.8, active: { source: 'building', activeHps: 2.2, scalePerLevel: 1.12 } },
      ],
      ['storage', { idleHps: 0.1, active: null }],
      ['life_support', { idleHps: 0.4, active: null }],
      ['scanner_survey', { idleHps: 0.3, active: null }],
      ['refinery', { idleHps: 0.5, active: { source: 'blueprint', scalePerLevel: 1.1 } }],
      ['assembler', { idleHps: 0.6, active: { source: 'blueprint', scalePerLevel: 1.11 } }],
      [
        'mining_docks',
        { idleHps: 0.4, active: { source: 'building', activeHps: 1.9, scalePerLevel: 1.1 } },
      ],
      ['radiators', { idleHps: 0, active: null }],
      [
        'station_thrusters',
        { idleHps: 0.2, active: { source: 'building', activeHps: 3, scalePerLevel: 1.1 } },
      ],
    ]),
    dissipationScaling: new Map([
      ['radiators', { stat: 'heat_dissipation_hps', base: 3.6, per_level_multiplier: 1.18 }],
    ]),
  },
  lifeSupport: {
    gateScaling: new Map([
      ['life_support', { stat: 'max_factory_level_gate', base: 1, per_level_add: 1 }],
    ]),
  },
  thrusters: {
    buildingType: 'station_thrusters',
    speedScaling: { stat: 'drift_speed_units_per_hour', base: 4, per_level_add: 2 },
    consumesPerUnit: [{ resourceKey: 'water', amount: 1 }],
    maxCourseMs: 7 * 86_400_000,
  },
  efficiencyFloorPermille: 250,
  mining: {
    compositions: new Map([
      ['common_chondrite', { metals: 0.55, carbon_materials: 0.25, water: 0.15, conductors: 0.05 }],
      ['icy_rare', { water: 0.65, conductors: 0.15, metals: 0.1, carbon_materials: 0.1 }],
    ]),
    yieldMultipliers: new Map([
      ['common_chondrite', 1],
      ['icy_rare', 1.3],
    ]),
    docks: {
      buildingType: 'mining_docks',
      moveSpeedUnitsPerMin: 300,
      miningSpeedUnitsPerMin: 60,
      rigSlotScaling: {
        stat: 'max_active_rigs',
        base: 1,
        per_level_add_every_n_levels: 2,
        add_value: 1,
      },
      miningRateScaling: { stat: 'mining_rate_multiplier', base: 1, per_level_multiplier: 1.09 },
      rigCargoScaling: { stat: 'rig_cargo_units', base: 150, per_level_add: 100 },
    },
  },
  rigCargoScaling: new Map([
    ['mining_docks', { stat: 'rig_cargo_units', base: 150, per_level_add: 100 }],
  ]),
  vip: { buildSpeedMultiplier: 1.5, shipSpeedMultiplier: 1.25 },
  construction: new Map([
    ['mining_docks', testConstruction(['scanner_survey:1'])],
    ['scanner_survey', testConstruction([])],
    ['fusion_reactor', testConstruction([])],
    ['refinery', testConstruction(['life_support:1'])],
    ['assembler', testConstruction(['refinery:2'])],
    ['life_support', testConstruction([])],
    ['storage', testConstruction([])],
    ['radiators', testConstruction([])],
    ['station_thrusters', testConstruction([])],
  ]),
  queue: { waitingBuilds: 2, waitingTripsPerRig: 1 },
}

/**
 * {@link testStationRules} with an efficiency floor of 1, so that every cycle runs at full speed
 * whatever the station's power and heat. The worked examples of ADR-0006 come before the station
 * factor.
 */
export const fullSpeedStationRules: StationRules = {
  ...testStationRules,
  efficiencyFloorPermille: 1000,
}

/** The speeds of `buildings.json`, with a fixed cargo of 600 units. */
export const testMiningRig: MiningRig = {
  cargoUnits: 600,
  moveSpeedUnitsPerMin: 300,
  miningSpeedUnitsPerMin: 60,
}
