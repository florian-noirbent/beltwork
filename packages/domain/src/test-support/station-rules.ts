import type { FactoryBlueprint, StationRules } from '../station/rules.js'

/**
 * Station rules for tests: copies of the factory values of `gameconfig/` at the date of ADR-0006,
 * the ones its worked examples use, of the storage values at the date of ADR-0007 (unit
 * volumes in cm3, and the capacity of storage, 60 m3 plus 40 m3 per level), and of the mining rig
 * and two asteroid compositions at the date of roadmap item `P5-09`. The domain may not
 * load the config, so the tests keep these copies; `apps/api/src/game-config-factory.test.ts` and
 * `apps/api/src/game-config-storage.test.ts` check the worked examples against the real config
 * through `stationRulesFromCatalog`.
 */
const blueprints: readonly FactoryBlueprint[] = [
  {
    id: 'refine_metal_plates',
    buildingType: 'refinery',
    inputs: [{ resourceKey: 'metals', amount: 10 }],
    outputs: [{ resourceKey: 'metal_plates', amount: 6 }],
    baseDurationSec: 60,
    minBuildingLevel: 1,
  },
  {
    id: 'refine_polymer_parts',
    buildingType: 'refinery',
    inputs: [{ resourceKey: 'carbon_materials', amount: 10 }],
    outputs: [{ resourceKey: 'polymer_parts', amount: 7 }],
    baseDurationSec: 62,
    minBuildingLevel: 1,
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
  },
]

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
  mining: {
    rig: { cargoUnits: 600, moveSpeedUnitsPerMin: 300, miningSpeedUnitsPerMin: 60 },
    compositions: new Map([
      ['common_chondrite', { metals: 0.55, carbon_materials: 0.25, water: 0.15, conductors: 0.05 }],
      ['icy_rare', { water: 0.65, conductors: 0.15, metals: 0.1, carbon_materials: 0.1 }],
    ]),
  },
}
