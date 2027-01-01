import { describe, expect, it } from 'vitest'
import type { GameConfig } from './files.js'
import { formatIssue } from './issues.js'
import {
  assetIdsUnique,
  asteroidCompositionResourcesExist,
  blueprintBuildingsExist,
  botStrategiesExist,
  blueprintBuildingsScaleSpeed,
  blueprintResourcesExist,
  buildingHeatKeysMatchRole,
  buildingPowerKeysMatchRole,
  buildingPowerRoles,
  buildingLevelsReachable,
  buildingPrerequisitesAcyclic,
  buildingCostsHoldNoCredits,
  buildingPrerequisitesExist,
  buildingResourcesExist,
  checkReferences,
  CONTRACT_RESOURCE_TAG,
  contractBudgetsFillTargetBand,
  contractGateIsTradeDockLevel,
  contractIssuersExist,
  contractResourcesExist,
  contractSeedPricesInRange,
  factoryLevelsWithinGate,
  freighterOutrunsCycler,
  generatorsConsumeAboveBaseline,
  helpCratesFit,
  largestEssentialDemandWatts,
  largestFactoryLevelGate,
  launchBaselineCoversEssentialDemand,
  hubCommodityResourcesExist,
  hubDistanceLeavesRoom,
  hubPositionsInsideWorld,
  MAX_HUB_EXCLUSION_SHARE,
  contractStepsEndAtContractGate,
  objectiveGoalsReachable,
  objectiveReferencesExist,
  objectivesFollowPrerequisites,
  objectivesStayBelowContractGate,
  REFERENCE_RULES,
  scanRangeGrows,
  shopReferencesExist,
  statIncreaseCostsArePaid,
  startupBuildingPrerequisitesMet,
  startupBuildingsExist,
  stationScanGuaranteeFits,
  stationSpawnAreaHasRoom,
  startupResourcesExist,
  statReferencesExist,
  stationThrustersDefined,
  tradeDockDefined,
  tradeDockScalesItsStats,
  type ReferenceRule,
} from './index.js'
import { deleteAt, getAt, readRealConfig, setAt } from './test-support/fixtures.js'

/** On the real config after `mutate`, as text. */
function issuesAfter(rule: ReferenceRule, mutate: (config: GameConfig) => void): string[] {
  const config = readRealConfig()
  mutate(config)
  return rule.check(config).map(formatIssue)
}

const KNOWN_RESOURCES =
  'carbon_materials, conductors, coolant_cells, metal_plates, metals, polymer_parts, rig_kits, station_parts, water, wire_spools'
const KNOWN_BUILDINGS =
  'assembler, fusion_reactor, life_support, mining_docks, radiators, refinery, scanner_survey, station_thrusters, storage, trade_dock'

describe('REFERENCE_RULES', () => {
  it('finds no issue in the real config', () => {
    expect(checkReferences(readRealConfig()).map(formatIssue)).toEqual([])
  })

  it('has unique names and a description for every rule', () => {
    const names = REFERENCE_RULES.map((rule) => rule.name)
    expect(new Set(names).size).toBe(names.length)
    for (const rule of REFERENCE_RULES) {
      expect(rule.description).not.toBe('')
    }
  })

  it.each(REFERENCE_RULES.map((rule) => [rule.name, rule] as const))(
    '%s passes on the real config',
    (_name, rule) => {
      expect(rule.check(readRealConfig())).toEqual([])
    },
  )

  it('runs only the rules it is given', () => {
    const config = readRealConfig()
    setAt(config, ['newStation', 'startup_resources', 0, 'resource_key'], 'gold')
    expect(checkReferences(config, [])).toEqual([])
    expect(checkReferences(config, [startupResourcesExist])).toHaveLength(1)
  })
})

describe(startupResourcesExist.name, () => {
  it('reports a starting resource that is not defined', () => {
    expect(
      issuesAfter(startupResourcesExist, (config) =>
        setAt(config, ['newStation', 'startup_resources', 1, 'resource_key'], 'gold'),
      ),
    ).toEqual([
      `new-station.json at startup_resources[1].resource_key: unknown resource "gold" (not defined in resources.json; known: ${KNOWN_RESOURCES})`,
    ])
  })
})

describe(startupBuildingsExist.name, () => {
  it('reports a startup building that is not defined', () => {
    expect(
      issuesAfter(startupBuildingsExist, (config) =>
        setAt(config, ['newStation', 'startup_buildings', 2, 'building_id'], 'shipyard'),
      ),
    ).toEqual([
      `new-station.json at startup_buildings[2].building_id: unknown building "shipyard" (not defined in buildings.json; known: ${KNOWN_BUILDINGS})`,
    ])
  })

  it('reports a startup level above the max level of the building', () => {
    expect(
      issuesAfter(startupBuildingsExist, (config) =>
        setAt(config, ['newStation', 'startup_buildings', 2, 'level'], 9),
      ),
    ).toEqual([
      'new-station.json at startup_buildings[2].level: scanner_survey level 9 is above its max_level 8',
    ])
  })
})

describe(startupBuildingPrerequisitesMet.name, () => {
  it('reports a startup building whose prerequisite is not a startup building', () => {
    expect(
      issuesAfter(startupBuildingPrerequisitesMet, (config) =>
        setAt(config, ['newStation', 'startup_buildings', 0, 'building_id'], 'refinery'),
      ),
    ).toEqual([
      'new-station.json at startup_buildings[0].building_id: refinery requires life_support:1, which the startup buildings do not meet',
      'new-station.json at startup_buildings[0].building_id: refinery requires radiators:1, which the startup buildings do not meet',
    ])
  })

  it('reports what the level of a startup building requires', () => {
    expect(
      issuesAfter(startupBuildingPrerequisitesMet, (config) =>
        setAt(config, ['newStation', 'startup_buildings', 3, 'level'], 3),
      ),
    ).toEqual([
      'new-station.json at startup_buildings[3].building_id: mining_docks requires scanner_survey:2, which the startup buildings do not meet',
    ])
  })

  it('reports a prerequisite whose startup building has too low a level', () => {
    expect(
      issuesAfter(startupBuildingPrerequisitesMet, (config) =>
        setAt(
          config,
          ['buildings', 'buildings', 6, 'unlock_prereqs', 'buildings_required'],
          ['scanner_survey:2'],
        ),
      ),
    ).toEqual([
      'new-station.json at startup_buildings[3].building_id: mining_docks requires scanner_survey:2, which the startup buildings do not meet',
    ])
  })

  it('ignores a startup building that is not defined', () => {
    expect(
      issuesAfter(startupBuildingPrerequisitesMet, (config) =>
        setAt(config, ['newStation', 'startup_buildings', 0, 'building_id'], 'shipyard'),
      ),
    ).toEqual([])
  })
})

describe(asteroidCompositionResourcesExist.name, () => {
  it('reports a composition resource that is not defined', () => {
    expect(
      issuesAfter(asteroidCompositionResourcesExist, (config) =>
        setAt(config, ['asteroids', 'asteroid_templates', 2, 'composition'], { iridium: 1 }),
      ),
    ).toEqual([
      `asteroids.json at asteroid_templates[2].composition.iridium: unknown resource "iridium" (not defined in resources.json; known: ${KNOWN_RESOURCES})`,
    ])
  })
})

describe(buildingResourcesExist.name, () => {
  it('reports unknown resources in build costs and upkeep', () => {
    expect(
      issuesAfter(buildingResourcesExist, (config) => {
        setAt(config, ['buildings', 'buildings', 1, 'base_build_cost', 'steel'], 5)
        setAt(config, ['buildings', 'buildings', 0, 'operational_rules', 'consumes_per_sec'], {
          deuterium: 0.1,
        })
      }),
    ).toEqual([
      `buildings.json at buildings[0].operational_rules.consumes_per_sec.deuterium: unknown resource "deuterium" (not defined in resources.json; known: ${KNOWN_RESOURCES})`,
      `buildings.json at buildings[1].base_build_cost.steel: unknown resource "steel" (not defined in resources.json; known: ${KNOWN_RESOURCES})`,
    ])
  })

  it('reports unknown resources in extra level costs', () => {
    expect(
      issuesAfter(buildingResourcesExist, (config) =>
        setAt(
          config,
          ['buildings', 'buildings', 2, 'level_extra_costs'],
          [
            { from_level: 3, cost: { station_parts: 1 }, cost_multiplier_per_level: 1 },
            { from_level: 4, cost: { hull_plates: 2 }, cost_multiplier_per_level: 1 },
          ],
        ),
      ),
    ).toEqual([
      `buildings.json at buildings[2].level_extra_costs[1].cost.hull_plates: unknown resource "hull_plates" (not defined in resources.json; known: ${KNOWN_RESOURCES})`,
    ])
  })

  it('reports unknown resources in stat increase costs', () => {
    expect(
      issuesAfter(buildingResourcesExist, (config) =>
        setAt(config, ['buildings', 'buildings', 6, 'stat_increase_costs', 0, 'cost'], {
          rig_kits: 1,
          drill_heads: 2,
        }),
      ),
    ).toEqual([
      `buildings.json at buildings[6].stat_increase_costs[0].cost.drill_heads: unknown resource "drill_heads" (not defined in resources.json; known: ${KNOWN_RESOURCES})`,
    ])
  })
})

describe(buildingPrerequisitesExist.name, () => {
  const requiredPath = ['buildings', 'buildings', 4, 'unlock_prereqs', 'buildings_required']

  it('reports a prerequisite on an unknown building', () => {
    expect(
      issuesAfter(buildingPrerequisitesExist, (config) =>
        setAt(config, requiredPath, ['life_suport:1']),
      ),
    ).toEqual([
      `buildings.json at buildings[4].unlock_prereqs.buildings_required[0]: unknown building "life_suport" (not defined in buildings.json; known: ${KNOWN_BUILDINGS})`,
    ])
  })

  it('reports a building that requires itself', () => {
    expect(
      issuesAfter(buildingPrerequisitesExist, (config) =>
        setAt(config, requiredPath, ['refinery:1']),
      ),
    ).toEqual([
      'buildings.json at buildings[4].unlock_prereqs.buildings_required[0]: a building cannot require itself',
    ])
  })

  it('reports a level above the required building max level', () => {
    expect(
      issuesAfter(buildingPrerequisitesExist, (config) =>
        setAt(config, requiredPath, ['life_support:11']),
      ),
    ).toEqual([
      'buildings.json at buildings[4].unlock_prereqs.buildings_required[0]: requires life_support level 11, but its max_level is 10',
    ])
  })
})

describe('upgrade prerequisites', () => {
  it('are checked like the unlock ones', () => {
    expect(
      issuesAfter(buildingPrerequisitesExist, (config) =>
        setAt(
          config,
          ['buildings', 'buildings', 1, 'upgrade_prereqs'],
          [{ from_level: 3, buildings_required: ['storage:2', 'life_support:11'] }],
        ),
      ),
    ).toEqual([
      'buildings.json at buildings[1].upgrade_prereqs[0].buildings_required[0]: a building cannot require itself',
      'buildings.json at buildings[1].upgrade_prereqs[0].buildings_required[1]: requires life_support level 11, but its max_level is 10',
    ])
  })
})

describe(buildingPrerequisitesAcyclic.name, () => {
  it('reports every cycle between buildings', () => {
    // assembler needs refinery and life_support, and refinery needs life_support. Making
    // life_support need assembler closes two cycles.
    expect(getAt(readRealConfig(), ['buildings', 'buildings', 2, 'id'])).toBe('life_support')
    expect(
      issuesAfter(buildingPrerequisitesAcyclic, (config) =>
        setAt(
          config,
          ['buildings', 'buildings', 2, 'unlock_prereqs', 'buildings_required'],
          ['assembler:1'],
        ),
      ),
    ).toEqual([
      'buildings.json at buildings[2].unlock_prereqs.buildings_required: prerequisite cycle: life_support -> assembler -> refinery -> life_support',
      'buildings.json at buildings[2].unlock_prereqs.buildings_required: prerequisite cycle: life_support -> assembler -> life_support',
    ])
  })

  it('ignores self references and unknown buildings, which other rules report', () => {
    expect(
      issuesAfter(buildingPrerequisitesAcyclic, (config) =>
        setAt(
          config,
          ['buildings', 'buildings', 0, 'unlock_prereqs', 'buildings_required'],
          ['fusion_reactor:1', 'nowhere:1'],
        ),
      ),
    ).toEqual([])
  })
})

describe(buildingLevelsReachable.name, () => {
  const upgradePrereqs = (index: number) => ['buildings', 'buildings', index, 'upgrade_prereqs']

  it('reports two buildings whose upgrades wait for each other', () => {
    expect(getAt(readRealConfig(), ['buildings', 'buildings', 1, 'id'])).toBe('storage')
    expect(getAt(readRealConfig(), ['buildings', 'buildings', 7, 'id'])).toBe('radiators')
    const issues = issuesAfter(buildingLevelsReachable, (config) => {
      setAt(config, upgradePrereqs(1), [{ from_level: 9, buildings_required: ['radiators:9'] }])
      setAt(config, upgradePrereqs(7), [{ from_level: 8, buildings_required: ['storage:9'] }])
    })
    expect(issues).toEqual([
      'buildings.json at buildings[1]: no station can bring it to level 9: it requires radiators:9, which require it first',
      'buildings.json at buildings[7]: no station can bring it to level 8: it requires storage:9, which require it first',
    ])
  })

  it('accepts two buildings that require each other in turn', () => {
    expect(
      issuesAfter(buildingLevelsReachable, (config) => {
        setAt(config, upgradePrereqs(1), [{ from_level: 9, buildings_required: ['radiators:7'] }])
        setAt(config, upgradePrereqs(7), [{ from_level: 8, buildings_required: ['storage:9'] }])
      }),
    ).toEqual([])
  })
})

describe(blueprintBuildingsExist.name, () => {
  it('reports a blueprint hosted by an unknown building', () => {
    expect(
      issuesAfter(blueprintBuildingsExist, (config) =>
        setAt(config, ['blueprints', 'blueprints', 0, 'building_id'], 'smelter'),
      ),
    ).toEqual([
      `blueprints.json at blueprints[0].building_id: unknown building "smelter" (not defined in buildings.json; known: ${KNOWN_BUILDINGS})`,
    ])
  })

  it('reports an unlock level above the host building max level', () => {
    expect(
      issuesAfter(blueprintBuildingsExist, (config) =>
        setAt(config, ['blueprints', 'blueprints', 0, 'unlock_prereqs', 'building_level_min'], 11),
      ),
    ).toEqual([
      'blueprints.json at blueprints[0].unlock_prereqs.building_level_min: needs refinery level 11, but its max_level is 10',
    ])
  })
})

describe(blueprintResourcesExist.name, () => {
  it('reports unknown input and output resources', () => {
    expect(
      issuesAfter(blueprintResourcesExist, (config) => {
        setAt(config, ['blueprints', 'blueprints', 1, 'inputs', 0, 'resource_id'], 'copper')
        setAt(config, ['blueprints', 'blueprints', 1, 'outputs', 0, 'resource_id'], 'cables')
      }),
    ).toEqual([
      `blueprints.json at blueprints[1].inputs[0].resource_id: unknown resource "copper" (not defined in resources.json; known: ${KNOWN_RESOURCES})`,
      `blueprints.json at blueprints[1].outputs[0].resource_id: unknown resource "cables" (not defined in resources.json; known: ${KNOWN_RESOURCES})`,
    ])
  })
})

describe(statReferencesExist.name, () => {
  it('reports each stat name that no building scales', () => {
    const issues = issuesAfter(statReferencesExist, (config) => {
      setAt(config, ['asteroids', 'mining_rules', 'rig_slot_stat'], 'max_rigs')
      setAt(config, ['asteroids', 'mining_rules', 'mining_rate_stat'], 'mining_rate')
      setAt(config, ['asteroids', 'mining_rules', 'rig_cargo_stat'], 'rig_cargo')
      setAt(config, ['asteroids', 'scan_rules', 'scan_range_stat'], 'scan_range')
      setAt(config, ['blueprints', 'global_rules', 'speed_scaling_stat'], 'speed')
      setAt(config, ['blueprints', 'global_rules', 'efficiency_scaling_stat'], 'efficiency')
      setAt(config, ['buildings', 'station_constraints', 'storage_capacity_stat'], 'capacity')
      setAt(config, ['buildings', 'station_constraints', 'power_generation_stat'], 'power_kw')
      setAt(config, ['buildings', 'station_constraints', 'heat_dissipation_stat'], 'cooling')
      setAt(config, ['buildings', 'station_constraints', 'factory_gate_stat'], 'gate')
    })
    expect(issues).toHaveLength(10)
    expect(issues[0]).toMatch(
      /^asteroids\.json at mining_rules\.rig_slot_stat: unknown building level_scaling stat "max_rigs" \(not defined in buildings\.json; known: .*max_active_rigs/,
    )
    expect(issues[1]).toMatch(
      /^asteroids\.json at mining_rules\.mining_rate_stat: unknown building level_scaling stat "mining_rate"/,
    )
    expect(issues[2]).toMatch(
      /^asteroids\.json at mining_rules\.rig_cargo_stat: unknown building level_scaling stat "rig_cargo"/,
    )
    expect(issues[3]).toMatch(
      /^asteroids\.json at scan_rules\.scan_range_stat: unknown building level_scaling stat "scan_range"/,
    )
    expect(issues[4]).toMatch(/^blueprints\.json at global_rules\.speed_scaling_stat: /)
    expect(issues[5]).toMatch(/^blueprints\.json at global_rules\.efficiency_scaling_stat: /)
    expect(issues[6]).toMatch(
      /^buildings\.json at station_constraints\.storage_capacity_stat: unknown building level_scaling stat "capacity"/,
    )
    expect(issues[7]).toMatch(
      /^buildings\.json at station_constraints\.power_generation_stat: unknown building level_scaling stat "power_kw"/,
    )
    expect(issues[8]).toMatch(
      /^buildings\.json at station_constraints\.heat_dissipation_stat: unknown building level_scaling stat "cooling"/,
    )
    expect(issues[9]).toMatch(
      /^buildings\.json at station_constraints\.factory_gate_stat: unknown building level_scaling stat "gate"/,
    )
  })
})

describe(factoryLevelsWithinGate.name, () => {
  function indexOf(config: GameConfig, id: string): number {
    return config.buildings.buildings.findIndex((building) => building.id === id)
  }

  it('reads the gate of life support at its maximum level in the real config', () => {
    // Life support: 1 plus 1 per level, up to level 10.
    expect(largestFactoryLevelGate(readRealConfig())).toBe(10)
  })

  it('reads the larger end of a gate that falls with the level, and 0 without a gate building', () => {
    const config = readRealConfig()
    const lifeSupport = indexOf(config, 'life_support')
    setAt(config, ['buildings', 'buildings', lifeSupport, 'level_scaling', 0], {
      stat: 'max_factory_level_gate',
      base: 12.5,
      per_level_add: -1,
    })
    expect(largestFactoryLevelGate(config)).toBe(12)
    setAt(config, ['buildings', 'buildings', lifeSupport, 'level_scaling'], [])
    expect(largestFactoryLevelGate(config)).toBe(0)
  })

  it('reports a factory whose max_level the gate never allows, and no other building', () => {
    const issues = issuesAfter(factoryLevelsWithinGate, (config) => {
      setAt(config, ['buildings', 'buildings', indexOf(config, 'life_support'), 'max_level'], 8)
      setAt(config, ['buildings', 'buildings', indexOf(config, 'storage'), 'max_level'], 20)
    })
    const message =
      'is 10, above the level 8 that max_factory_level_gate allows a factory at the maximum level of life support, so the levels above it cannot be reached'
    expect(issues).toEqual([
      `buildings.json at buildings[4].max_level: ${message}`,
      `buildings.json at buildings[5].max_level: ${message}`,
    ])
  })
})

describe(buildingPowerRoles.name, () => {
  it('finds the factories, the rig dock and the generator of the real config', () => {
    const config = readRealConfig()
    const roles = buildingPowerRoles(config)
    expect(
      config.buildings.buildings.map((building, index) => [building.id, roles[index]]),
    ).toEqual([
      ['fusion_reactor', ['generator']],
      ['storage', []],
      ['life_support', []],
      ['scanner_survey', []],
      ['refinery', ['factory']],
      ['assembler', ['factory']],
      ['mining_docks', ['rig_dock']],
      ['radiators', []],
      ['trade_dock', []],
      ['station_thrusters', ['thruster']],
    ])
  })
})

describe(buildingPowerKeysMatchRole.name, () => {
  it('reports the power keys that a role does not have or lacks', () => {
    expect(
      issuesAfter(buildingPowerKeysMatchRole, (config) => {
        setAt(config, ['buildings', 'buildings', 0, 'power_rules', 'active_kw'], 120)
        setAt(config, ['buildings', 'buildings', 1, 'power_rules', 'active_kw_scale_per_level'], 1)
        setAt(config, ['buildings', 'buildings', 4, 'power_rules', 'active_kw'], 24)
        deleteAt(config, ['buildings', 'buildings', 5, 'power_rules', 'active_kw_scale_per_level'])
        deleteAt(config, ['buildings', 'buildings', 6, 'power_rules', 'active_kw'])
        deleteAt(config, ['buildings', 'buildings', 6, 'power_rules', 'active_kw_per_rig'])
        setAt(config, ['buildings', 'buildings', 7, 'power_rules', 'active_kw_per_rig'], 2)
      }),
    ).toEqual([
      'buildings.json at buildings[0].power_rules.active_kw: a generator has no active_kw (ADR-0007, section 11)',
      'buildings.json at buildings[1].power_rules.active_kw_scale_per_level: a building without a power role has no active_kw_scale_per_level (ADR-0007, section 11)',
      'buildings.json at buildings[4].power_rules.active_kw: a factory has no active_kw (ADR-0007, section 11)',
      'buildings.json at buildings[5].power_rules.active_kw_scale_per_level: a factory needs active_kw_scale_per_level (ADR-0007, section 11)',
      'buildings.json at buildings[6].power_rules.active_kw: a rig_dock needs active_kw (ADR-0007, section 11)',
      'buildings.json at buildings[6].power_rules.active_kw_per_rig: a rig_dock needs active_kw_per_rig (ADR-0007, section 11)',
      'buildings.json at buildings[7].power_rules.active_kw_per_rig: a building without a power role has no active_kw_per_rig (ADR-0007, section 11)',
    ])
  })

  it('reports a dry baseline outside a generator, and a generator without one', () => {
    expect(
      issuesAfter(buildingPowerKeysMatchRole, (config) => {
        deleteAt(config, ['buildings', 'buildings', 0, 'operational_rules', 'dry_power_kw'])
        setAt(config, ['buildings', 'buildings', 2, 'operational_rules', 'dry_power_kw'], 10)
      }),
    ).toEqual([
      'buildings.json at buildings[0].operational_rules.dry_power_kw: a generator needs dry_power_kw, the power it gives without what it consumes (D17)',
      'buildings.json at buildings[2].operational_rules.dry_power_kw: only a generator has dry_power_kw, and this is a building without a power role',
    ])
  })

  it('reports a building with two power roles', () => {
    expect(
      issuesAfter(buildingPowerKeysMatchRole, (config) =>
        setAt(config, ['buildings', 'buildings', 4, 'level_scaling', 2], {
          stat: 'power_generation_kw',
          base: 10,
          per_level_add: 1,
        }),
      ),
    ).toEqual([
      'buildings.json at buildings[4]: has more than one power role (factory, generator), so its draw is not defined',
    ])
  })
})

describe(buildingHeatKeysMatchRole.name, () => {
  it('accepts the real config', () => {
    expect(buildingHeatKeysMatchRole.check(readRealConfig())).toEqual([])
  })

  it('reports the heat keys that a role does not have or lacks', () => {
    expect(
      issuesAfter(buildingHeatKeysMatchRole, (config) => {
        deleteAt(config, ['buildings', 'buildings', 0, 'heat_rules', 'active_hps'])
        setAt(config, ['buildings', 'buildings', 1, 'heat_rules', 'active_hps'], 0.1)
        setAt(config, ['buildings', 'buildings', 2, 'heat_rules', 'active_hps_scale_per_level'], 1)
        setAt(config, ['buildings', 'buildings', 4, 'heat_rules', 'active_hps'], 2.4)
        deleteAt(config, ['buildings', 'buildings', 5, 'heat_rules', 'active_hps_scale_per_level'])
        deleteAt(config, ['buildings', 'buildings', 6, 'heat_rules', 'active_hps_scale_per_level'])
      }),
    ).toEqual([
      'buildings.json at buildings[0].heat_rules.active_hps: a generator needs active_hps (ADR-0007, section 11)',
      'buildings.json at buildings[1].heat_rules.active_hps: a building without a power role has no active_hps (ADR-0007, section 11)',
      'buildings.json at buildings[2].heat_rules.active_hps_scale_per_level: a building without a power role has no active_hps_scale_per_level (ADR-0007, section 11)',
      'buildings.json at buildings[4].heat_rules.active_hps: a factory has no active_hps (ADR-0007, section 11)',
      'buildings.json at buildings[5].heat_rules.active_hps_scale_per_level: a factory needs active_hps_scale_per_level (ADR-0007, section 11)',
      'buildings.json at buildings[6].heat_rules.active_hps_scale_per_level: a rig_dock needs active_hps_scale_per_level (ADR-0007, section 11)',
    ])
  })

  it('leaves a building with two power roles to the power rule', () => {
    expect(
      issuesAfter(buildingHeatKeysMatchRole, (config) =>
        setAt(config, ['buildings', 'buildings', 4, 'level_scaling', 2], {
          stat: 'power_generation_kw',
          base: 10,
          per_level_add: 1,
        }),
      ),
    ).toEqual([])
  })
})

describe(generatorsConsumeAboveBaseline.name, () => {
  it('reports a generator that consumes nothing', () => {
    expect(
      issuesAfter(generatorsConsumeAboveBaseline, (config) =>
        deleteAt(config, ['buildings', 'buildings', 0, 'operational_rules', 'consumes_per_sec']),
      ),
    ).toEqual([
      'buildings.json at buildings[0].operational_rules.consumes_per_sec: scales power_generation_kw, so it is a generator and must consume a resource',
    ])
  })

  it('reports a baseline above the generation at level 1, and accepts one equal to it', () => {
    expect(
      issuesAfter(generatorsConsumeAboveBaseline, (config) =>
        setAt(config, ['buildings', 'buildings', 0, 'operational_rules', 'dry_power_kw'], 120.001),
      ),
    ).toEqual([
      'buildings.json at buildings[0].operational_rules.dry_power_kw: is 120.001 kW, above the 120 kW of power_generation_kw at level 1',
    ])
    expect(
      issuesAfter(generatorsConsumeAboveBaseline, (config) =>
        setAt(config, ['buildings', 'buildings', 0, 'operational_rules', 'dry_power_kw'], 120),
      ),
    ).toEqual([])
  })
})

describe(launchBaselineCoversEssentialDemand.name, () => {
  it('computes the essential demand of ADR-0007, section 10, from the real config', () => {
    // 2 + 6 + 4 + 3 + 3 + 0 kW of idle draw, and the docks at level 10 with one rig away:
    // round((18 + 6) * 1.11^9 * 1000) W.
    expect(largestEssentialDemandWatts(readRealConfig())).toBe(18_500 + 61_393)
  })

  it('counts the draw of the one rig away (P5-07)', () => {
    const config = readRealConfig()
    setAt(config, ['buildings', 'buildings', 6, 'power_rules', 'active_kw_per_rig'], 0)
    expect(largestEssentialDemandWatts(config)).toBe(18_500 + 46_045)
  })

  it('counts a rig dock whose draw falls with the level at level 1, where it draws most', () => {
    const config = readRealConfig()
    const docks = config.buildings.buildings.findIndex((building) => building.id === 'mining_docks')
    setAt(
      config,
      ['buildings', 'buildings', docks, 'power_rules', 'active_kw_scale_per_level'],
      0.9,
    )
    expect(largestEssentialDemandWatts(config)).toBe(18_500 + 24_000)
  })

  it('reports a baseline below the essential demand, and accepts one equal to it', () => {
    expect(
      issuesAfter(launchBaselineCoversEssentialDemand, (config) =>
        setAt(config, ['buildings', 'buildings', 0, 'operational_rules', 'dry_power_kw'], 79.892),
      ),
    ).toEqual([
      'buildings.json at buildings[0].operational_rules.dry_power_kw: is 79892 W, below the 79893 W that the buildings other than the factories draw with a rig away and each rig dock at the level of its largest draw, while station_constraints.launch_power_check is true (ADR-0007, section 10)',
    ])
    expect(
      issuesAfter(launchBaselineCoversEssentialDemand, (config) =>
        setAt(config, ['buildings', 'buildings', 0, 'operational_rules', 'dry_power_kw'], 79.893),
      ),
    ).toEqual([])
  })

  it('does not check the baseline while launch_power_check is false', () => {
    expect(
      issuesAfter(launchBaselineCoversEssentialDemand, (config) => {
        setAt(config, ['buildings', 'station_constraints', 'launch_power_check'], false)
        setAt(config, ['buildings', 'buildings', 0, 'operational_rules', 'dry_power_kw'], 0)
      }),
    ).toEqual([])
  })
})

describe(blueprintBuildingsScaleSpeed.name, () => {
  it('reports a blueprint host without the speed stat', () => {
    expect(getAt(readRealConfig(), ['buildings', 'buildings', 5, 'id'])).toBe('assembler')
    expect(
      issuesAfter(blueprintBuildingsScaleSpeed, (config) =>
        setAt(config, ['buildings', 'buildings', 5, 'level_scaling'], []),
      ),
    ).toEqual([
      'buildings.json at buildings[5].level_scaling: runs blueprints but has no "production_speed_multiplier" stat (blueprints.json global_rules.speed_scaling_stat)',
    ])
  })
})

function tradeDockIndex(config: GameConfig): number {
  return config.buildings.buildings.findIndex((building) => building.id === 'trade_dock')
}

describe(statIncreaseCostsArePaid.name, () => {
  it('reports a stat that never rises up to max_level, and accepts one that rises once', () => {
    // max_active_rigs adds 1 every 2 levels: it first rises at level 3.
    expect(
      issuesAfter(statIncreaseCostsArePaid, (config) =>
        setAt(config, ['buildings', 'buildings', 6, 'max_level'], 2),
      ),
    ).toEqual([
      'buildings.json at buildings[6].stat_increase_costs[0].stat: max_active_rigs never rises from level 1 to max_level 2, so no level would pay this cost',
    ])
    expect(
      issuesAfter(statIncreaseCostsArePaid, (config) =>
        setAt(config, ['buildings', 'buildings', 6, 'max_level'], 3),
      ),
    ).toEqual([])
  })

  it('leaves a stat that the building does not scale to the buildings schema', () => {
    expect(
      issuesAfter(statIncreaseCostsArePaid, (config) =>
        setAt(config, ['buildings', 'buildings', 6, 'stat_increase_costs', 0, 'stat'], 'speed'),
      ),
    ).toEqual([])
  })
})

describe(buildingCostsHoldNoCredits.name, () => {
  it('reports a building cost that names credits', () => {
    expect(
      issuesAfter(buildingCostsHoldNoCredits, (config) =>
        setAt(
          config,
          ['buildings', 'buildings', tradeDockIndex(config), 'base_build_cost', 'credits'],
          500,
        ),
      ),
    ).toEqual([
      'buildings.json at buildings[8].base_build_cost.credits: credits are for trading only and never a building cost (decision D8, ADR-0008)',
    ])
  })

  it('reports an extra level cost that names credits', () => {
    expect(
      issuesAfter(buildingCostsHoldNoCredits, (config) =>
        setAt(
          config,
          ['buildings', 'buildings', tradeDockIndex(config), 'level_extra_costs'],
          [
            {
              from_level: 4,
              cost: { station_parts: 1, credits: 500 },
              cost_multiplier_per_level: 1,
            },
          ],
        ),
      ),
    ).toEqual([
      'buildings.json at buildings[8].level_extra_costs[0].cost.credits: credits are for trading only and never a building cost (decision D8, ADR-0008)',
    ])
  })

  it('reports a resource named credits, which a cost could then name', () => {
    expect(
      issuesAfter(buildingCostsHoldNoCredits, (config) =>
        setAt(config, ['resources', 'resources', 0, 'id'], 'credits'),
      ),
    ).toEqual([
      'resources.json at resources[0].id: credits are for trading only and never a building cost (decision D8, ADR-0008)',
    ])
  })
})

describe(stationThrustersDefined.name, () => {
  const thrusters = (config: GameConfig) =>
    config.buildings.buildings.findIndex(({ id }) => id === 'station_thrusters')

  it('reports a second building that moves the station', () => {
    expect(
      issuesAfter(stationThrustersDefined, (config) =>
        setAt(config, ['buildings', 'buildings', 1, 'operational_rules'], {
          thruster: { speed_stat: 'x', consumes_per_unit: { water: 1 }, max_course_days: 7 },
        }),
      ),
    ).toEqual([
      'buildings.json at buildings[1].operational_rules.thruster.speed_stat: x is not in its level_scaling',
      'buildings.json at buildings[9].operational_rules.thruster: only one building may move the station (ADR-0020)',
    ])
  })

  it('reports a speed that falls with the level', () => {
    expect(
      issuesAfter(stationThrustersDefined, (config) =>
        setAt(
          config,
          ['buildings', 'buildings', thrusters(config), 'level_scaling', 0, 'per_level_add'],
          -1,
        ),
      ),
    ).toEqual([
      'buildings.json at buildings[9].operational_rules.thruster.speed_stat: drift_speed_units_per_hour must be above 0 at level 1 and not fall with the level',
    ])
  })
})

describe(tradeDockDefined.name, () => {
  it('finds the Trade Dock of the real config', () => {
    const config = readRealConfig()
    expect(
      config.buildings.buildings[tradeDockIndex(config)]?.operational_rules?.freighter,
    ).toEqual({ cargo_units: 500, move_speed_units_per_min: 300 })
  })

  it('reports a config without a building that has a freighter', () => {
    expect(
      issuesAfter(tradeDockDefined, (config) =>
        deleteAt(config, ['buildings', 'buildings', tradeDockIndex(config), 'operational_rules']),
      ),
    ).toEqual([
      'buildings.json at buildings: no building has operational_rules.freighter, so no station could trade (ADR-0009, section 7)',
    ])
  })

  it('reports every building with a freighter after the first', () => {
    expect(
      issuesAfter(tradeDockDefined, (config) =>
        setAt(config, ['buildings', 'buildings', 1, 'operational_rules'], {
          freighter: { cargo_units: 10, move_speed_units_per_min: 10 },
        }),
      ),
    ).toEqual([
      'buildings.json at buildings[8].operational_rules.freighter: has a freighter, as "storage" has: the Trade Dock must be one building',
    ])
  })
})

describe(tradeDockScalesItsStats.name, () => {
  /** In the Trade Dock's definition. */
  const dockScaling = (config: GameConfig, index: number): PropertyKey[] => [
    'buildings',
    'buildings',
    tradeDockIndex(config),
    'level_scaling',
    index,
  ]

  it('reports two stat names that are the same', () => {
    expect(
      issuesAfter(tradeDockScalesItsStats, (config) =>
        setAt(config, ['hubs', 'commission_rate_stat'], 'max_active_freighters'),
      ),
    ).toEqual([
      'hubs.json at commission_rate_stat: names the same stat as freighter_slot_stat ("max_active_freighters")',
    ])
  })

  it('reports a Trade Dock that lacks a stat, or a freighter stat that is not stepped', () => {
    expect(
      issuesAfter(tradeDockScalesItsStats, (config) => {
        setAt(config, ['hubs', 'commission_rate_stat'], 'fee_rate')
        setAt(config, dockScaling(config, 0), {
          stat: 'max_active_freighters',
          base: 1,
          per_level_add: 1,
        })
      }),
    ).toEqual([
      'buildings.json at buildings[8].level_scaling: needs "max_active_freighters" (hubs.json freighter_slot_stat) in the stepped form, since it counts freighters',
      'buildings.json at buildings[8].level_scaling: needs "fee_rate" (hubs.json commission_rate_stat), the commission rate on sales',
    ])
  })

  it('reports a Trade Dock with no freighter at level 1', () => {
    expect(
      issuesAfter(tradeDockScalesItsStats, (config) =>
        setAt(config, [...dockScaling(config, 0), 'base'], 0),
      ),
    ).toEqual([
      'buildings.json at buildings[8].level_scaling: "max_active_freighters" is 0 at level 1, so a station with a Trade Dock would have no freighter',
    ])
  })

  it.each([
    ['a multiplier above 1', { stat: 'commission_rate', base: 0.05, per_level_multiplier: 1.01 }],
    ['a positive addition', { stat: 'commission_rate', base: 0.05, per_level_add: 0.001 }],
    [
      'a growing addition',
      { stat: 'commission_rate', base: 0.05, per_level_add: 0, per_level_add_growth: 0.001 },
    ],
    [
      'the stepped form',
      { stat: 'commission_rate', base: 0, per_level_add_every_n_levels: 2, add_value: 1 },
    ],
  ])('reports a commission that rises with the level: %s', (_label, scaling) => {
    expect(
      issuesAfter(tradeDockScalesItsStats, (config) =>
        setAt(config, dockScaling(config, 1), scaling),
      ),
    ).toEqual([
      'buildings.json at buildings[8].level_scaling: "commission_rate" rises with the level, and a higher Trade Dock level must never raise the commission (ADR-0009, section 7)',
    ])
  })

  it.each([
    [{ stat: 'commission_rate', base: 1, per_level_multiplier: 0.9 }, '1 at level 1 to'],
    [{ stat: 'commission_rate', base: -0.01, per_level_add: 0 }, '-0.01 at level 1 to -0.01'],
    [{ stat: 'commission_rate', base: 0.05, per_level_add: -0.01 }, '0.05 at level 1 to'],
  ])('reports a commission outside [0, 1) at some level: %o', (scaling, range) => {
    const issues = issuesAfter(tradeDockScalesItsStats, (config) =>
      setAt(config, dockScaling(config, 1), scaling),
    )
    expect(issues).toHaveLength(1)
    expect(issues[0]).toContain(`"commission_rate" runs from ${range}`)
    expect(issues[0]).toContain('outside [0, 1)')
  })

  it('accepts a commission that stays flat at zero, or falls to exactly zero at max_level', () => {
    for (const scaling of [
      { stat: 'commission_rate', base: 0, per_level_multiplier: 1 },
      { stat: 'commission_rate', base: 0.09, per_level_add: -0.01 },
    ]) {
      expect(
        issuesAfter(tradeDockScalesItsStats, (config) =>
          setAt(config, dockScaling(config, 1), scaling),
        ),
      ).toEqual([])
    }
  })

  it('reports a building without a freighter that scales a Trade Dock stat', () => {
    expect(
      issuesAfter(tradeDockScalesItsStats, (config) =>
        setAt(config, ['buildings', 'buildings', 1, 'level_scaling', 1], {
          stat: 'commission_rate',
          base: 0.1,
          per_level_add: 0,
        }),
      ),
    ).toEqual([
      'buildings.json at buildings[1].level_scaling: scales "commission_rate", a Trade Dock stat of hubs.json, but has no freighter',
    ])
  })
})

describe(stationScanGuaranteeFits.name, () => {
  const guarantee = ['map', 'asteroid_spawn_rules', 'station_scan_guarantee', 'enabled']
  const keepOut = ['map', 'spawn_constraints', 'min_station_to_asteroid_distance']

  it('accepts the guarantee when the level 1 range is above the keep-out distance', () => {
    expect(
      issuesAfter(stationScanGuaranteeFits, (config) => setAt(config, guarantee, true)),
    ).toEqual([])
  })

  it('reports an enabled guarantee whose level 1 range does not reach past the keep-out distance', () => {
    expect(
      issuesAfter(stationScanGuaranteeFits, (config) => {
        setAt(config, guarantee, true)
        setAt(config, keepOut, 1200)
      }),
    ).toEqual([
      'map.json at asteroid_spawn_rules.station_scan_guarantee.enabled: the level 1 scan range (1200) is not above min_station_to_asteroid_distance (1200), so no asteroid can be placed within the range of a station',
    ])
  })

  it('checks nothing while the guarantee is off', () => {
    expect(
      issuesAfter(stationScanGuaranteeFits, (config) => {
        setAt(config, guarantee, false)
        setAt(config, keepOut, 5000)
      }),
    ).toEqual([])
  })
})

describe(scanRangeGrows.name, () => {
  /** Of the scan range. */
  const rangeScaling = (config: GameConfig): PropertyKey[] => [
    'buildings',
    'buildings',
    config.buildings.buildings.findIndex((building) => building.id === 'scanner_survey'),
    'level_scaling',
    0,
  ]

  it('reports a range that is not above 0 at level 1', () => {
    expect(
      issuesAfter(scanRangeGrows, (config) => setAt(config, [...rangeScaling(config), 'base'], 0)),
    ).toEqual([
      'buildings.json at buildings[3].level_scaling: "scan_range_units" is 0 at level 1, so the scanner would scan nothing',
    ])
  })

  it('reports a range that falls with the level, in the additive and the multiplicative form', () => {
    expect(
      issuesAfter(scanRangeGrows, (config) =>
        setAt(config, [...rangeScaling(config), 'per_level_add'], -10),
      ),
    ).toEqual([
      'buildings.json at buildings[3].level_scaling: "scan_range_units" falls with the level, and an upgrade must never shrink the scan range',
    ])
    expect(
      issuesAfter(scanRangeGrows, (config) =>
        setAt(config, rangeScaling(config), {
          stat: 'scan_range_units',
          base: 1200,
          per_level_multiplier: 0.9,
        }),
      ),
    ).toHaveLength(1)
  })

  it('accepts a stepped range, which always grows', () => {
    expect(
      issuesAfter(scanRangeGrows, (config) =>
        setAt(config, rangeScaling(config), {
          stat: 'scan_range_units',
          base: 1000,
          per_level_add_every_n_levels: 2,
          add_value: 500,
        }),
      ),
    ).toEqual([])
  })

  it('reports a scan range stat that only disabled buildings scale', () => {
    expect(
      issuesAfter(scanRangeGrows, (config) => {
        const path = rangeScaling(config).slice(0, 3)
        setAt(config, [...path, 'enabled'], false)
      }),
    ).toEqual([
      'asteroids.json at scan_rules.scan_range_stat: no enabled building scales "scan_range_units", so no station could scan an asteroid or launch a rig',
    ])
  })

  it('leaves a stat that no building scales to stat-references-exist', () => {
    expect(
      issuesAfter(scanRangeGrows, (config) =>
        setAt(config, ['asteroids', 'scan_rules', 'scan_range_stat'], 'scan_range'),
      ),
    ).toEqual([])
  })
})

describe(hubCommodityResourcesExist.name, () => {
  it('reports a commodity that is not a resource', () => {
    expect(
      issuesAfter(hubCommodityResourcesExist, (config) =>
        setAt(config, ['hubs', 'hubs', 1, 'commodities', 2, 'resource_id'], 'helium_3'),
      ),
    ).toEqual([
      `hubs.json at hubs[1].commodities[2].resource_id: unknown resource "helium_3" (not defined in resources.json; known: ${KNOWN_RESOURCES})`,
    ])
  })
})

describe(hubPositionsInsideWorld.name, () => {
  it('accepts a hub on the edge of the world', () => {
    expect(
      issuesAfter(hubPositionsInsideWorld, (config) => {
        setAt(config, ['hubs', 'hubs', 0, 'x'], 0)
        setAt(config, ['hubs', 'hubs', 0, 'y'], 10_000)
      }),
    ).toEqual([])
  })

  it('reports each coordinate outside the world bounds', () => {
    expect(
      issuesAfter(hubPositionsInsideWorld, (config) => {
        setAt(config, ['hubs', 'hubs', 0, 'x'], -1)
        setAt(config, ['hubs', 'hubs', 1, 'x'], 10_001)
        setAt(config, ['hubs', 'hubs', 1, 'y'], 20_000)
      }),
    ).toEqual([
      'hubs.json at hubs[0].x: -1 is outside the world bounds of map.json (x from 0 to 10000)',
      'hubs.json at hubs[1].x: 10001 is outside the world bounds of map.json (x from 0 to 10000)',
      'hubs.json at hubs[1].y: 20000 is outside the world bounds of map.json (y from 0 to 10000)',
    ])
  })

  it('reads the bounds from map.json', () => {
    expect(
      issuesAfter(hubPositionsInsideWorld, (config) =>
        setAt(config, ['map', 'world_bounds', 'max_y'], 5_000),
      ),
    ).toEqual([
      'hubs.json at hubs[1].y: 8200 is outside the world bounds of map.json (y from 0 to 5000)',
    ])
  })
})

describe(hubDistanceLeavesRoom.name, () => {
  const setHubDistance = (config: GameConfig, radius: number) =>
    setAt(config, ['map', 'spawn_constraints', 'min_hub_distance'], radius)

  it('allows at most half of the world positions to be excluded', () => {
    expect(MAX_HUB_EXCLUSION_SHARE).toBe(0.5)
  })

  it('accepts the largest whole radius whose disks hold at most half the world positions', () => {
    // Two hubs in a world of 10001 by 10001 positions: 2 * PI * (2820 + 0.707)^2 is about
    // 4.9991e7, below half of 10001^2, which is about 5.0010e7.
    expect(issuesAfter(hubDistanceLeavesRoom, (config) => setHubDistance(config, 2_820))).toEqual(
      [],
    )
  })

  it('reports a radius whose disks would cover more than half the world', () => {
    expect(issuesAfter(hubDistanceLeavesRoom, (config) => setHubDistance(config, 2_821))).toEqual([
      'map.json at spawn_constraints.min_hub_distance: the 2 hubs of hubs.json exclude disks of radius 2821 that can hold up to 50026916 positions, more than 0.5 of the 100020001 positions of the world',
    ])
  })

  it('counts every hub, so adding a hub can break the bound', () => {
    expect(
      issuesAfter(hubDistanceLeavesRoom, (config) => {
        setHubDistance(config, 2_820)
        const firstHub = getAt(config, ['hubs', 'hubs', 0]) as object
        setAt(config, ['hubs', 'hubs', 2], { ...firstHub, id: 'third_hub' })
      }),
    ).toHaveLength(1)
  })

  it('counts overlaps twice, so two hubs at one position need the same room as two apart', () => {
    expect(
      issuesAfter(hubDistanceLeavesRoom, (config) => {
        setHubDistance(config, 2_821)
        setAt(config, ['hubs', 'hubs', 1, 'x'], getAt(config, ['hubs', 'hubs', 0, 'x']))
        setAt(config, ['hubs', 'hubs', 1, 'y'], getAt(config, ['hubs', 'hubs', 0, 'y']))
      }),
    ).toHaveLength(1)
  })

  it('reports small disks that still exclude most whole-number positions', () => {
    // A world of 2 by 2 positions with a hub on three of them. Disks of radius 0.1 have a total
    // area of 0.09, far below half the world area, but they exclude 3 of the 4 positions.
    expect(
      issuesAfter(hubDistanceLeavesRoom, (config) => {
        setHubDistance(config, 0.1)
        setAt(config, ['map', 'world_bounds'], { min_x: 0, max_x: 1, min_y: 0, max_y: 1 })
        const firstHub = getAt(config, ['hubs', 'hubs', 0]) as object
        setAt(config, ['hubs', 'hubs', 0], { ...firstHub, x: 0, y: 0 })
        setAt(config, ['hubs', 'hubs', 1, 'x'], 1)
        setAt(config, ['hubs', 'hubs', 1, 'y'], 1)
        setAt(config, ['hubs', 'hubs', 2], { ...firstHub, id: 'third_hub', x: 0, y: 1 })
      }),
    ).toHaveLength(1)
  })

  it('accepts only configs whose hubs exclude at most half of the positions, counted one by one', () => {
    const size = 12
    const hubLayouts = [
      [{ x: 6, y: 6 }],
      [{ x: 0, y: 0 }],
      [
        { x: 3, y: 3 },
        { x: 9, y: 9 },
      ],
      [
        { x: 2, y: 2 },
        { x: 2, y: 10 },
        { x: 10, y: 6 },
      ],
    ]
    let accepted = 0
    for (const layout of hubLayouts) {
      for (let radius = 0.1; radius <= size; radius += 0.1) {
        const issues = issuesAfter(hubDistanceLeavesRoom, (config) => {
          setHubDistance(config, radius)
          setAt(config, ['map', 'world_bounds'], { min_x: 0, max_x: size, min_y: 0, max_y: size })
          const firstHub = getAt(config, ['hubs', 'hubs', 0]) as object
          setAt(
            config,
            ['hubs', 'hubs'],
            layout.map((point, index) => ({ ...firstHub, id: `hub_${String(index)}`, ...point })),
          )
        })
        if (issues.length > 0) {
          continue
        }
        accepted += 1
        let excluded = 0
        for (let x = 0; x <= size; x += 1) {
          for (let y = 0; y <= size; y += 1) {
            if (layout.some((hub) => Math.hypot(x - hub.x, y - hub.y) < radius)) {
              excluded += 1
            }
          }
        }
        expect(excluded).toBeLessThanOrEqual(MAX_HUB_EXCLUSION_SHARE * (size + 1) * (size + 1))
      }
    }
    expect(accepted).toBeGreaterThan(0)
  })

  it('accepts a distance of zero, which excludes no position, in the smallest world', () => {
    expect(
      issuesAfter(hubDistanceLeavesRoom, (config) => {
        setHubDistance(config, 0)
        setAt(config, ['map', 'world_bounds'], { min_x: 0, max_x: 1, min_y: 0, max_y: 1 })
      }),
    ).toEqual([])
  })

  it('reads the world size from map.json', () => {
    expect(
      issuesAfter(hubDistanceLeavesRoom, (config) => {
        setHubDistance(config, 2_000)
        setAt(config, ['map', 'world_bounds', 'max_x'], 5_000)
      }),
    ).toEqual([
      'map.json at spawn_constraints.min_hub_distance: the 2 hubs of hubs.json exclude disks of radius 2000 that can hold up to 25150516 positions, more than 0.5 of the 50015001 positions of the world',
    ])
  })
})

describe(stationSpawnAreaHasRoom.name, () => {
  const border = ['map', 'station_spawn_rules', 'min_border_distance']

  it('accepts a border distance of zero', () => {
    expect(issuesAfter(stationSpawnAreaHasRoom, (config) => setAt(config, border, 0))).toEqual([])
  })

  it('accepts a border distance that leaves one position when the hubs exclude nothing', () => {
    expect(
      issuesAfter(stationSpawnAreaHasRoom, (config) => {
        setAt(config, ['map', 'spawn_constraints', 'min_hub_distance'], 0)
        setAt(config, border, 5_000)
      }),
    ).toEqual([])
  })

  it('reports a border distance that leaves no position', () => {
    // Beyond the middle of the world both sides are negative, and their product must not pass.
    for (const distance of [5_001, 9_000]) {
      expect(
        issuesAfter(stationSpawnAreaHasRoom, (config) => setAt(config, border, distance)),
      ).toEqual([
        `map.json at station_spawn_rules.min_border_distance: a distance of ${String(distance)} from every side of the world leaves no position for a station`,
      ])
    }
  })

  it('reports a border distance whose area the hub disks can fill by more than half', () => {
    expect(issuesAfter(stationSpawnAreaHasRoom, (config) => setAt(config, border, 4_500))).toEqual([
      'map.json at station_spawn_rules.min_border_distance: a distance of 4500 from every side of the world leaves 1002001 positions for stations, and the disks around the hubs can hold up to 1575242 of them, more than 0.5',
    ])
  })
})

describe(assetIdsUnique.name, () => {
  it('reports an icon id reused in another file', () => {
    expect(
      issuesAfter(assetIdsUnique, (config) =>
        setAt(config, ['buildings', 'buildings', 0, 'icon'], 'res_water'),
      ),
    ).toEqual([
      'buildings.json at buildings[0].icon: asset id "res_water" is already used in resources.json',
    ])
  })

  it('reports a generated asset whose id or output path is already used', () => {
    expect(
      issuesAfter(assetIdsUnique, (config) => {
        setAt(config, ['pageAssets', 'page_assets', 0, 'id'], 'ast_default')
        setAt(
          config,
          ['pageAssets', 'page_assets', 1, 'output_path'],
          getAt(config, ['gameAssets', 'game_assets', 1, 'output_path']),
        )
      }),
    ).toEqual([
      'page-assets.json at page_assets[0].id: asset id "ast_default" is already used in game_assets.json',
      'page-assets.json at page_assets[1].output_path: output path "apps/web/public/assets/icons/stations/default_station.png" is already used in game_assets.json',
    ])
  })

  it('leaves duplicates inside one file to that file schema', () => {
    expect(
      issuesAfter(assetIdsUnique, (config) =>
        setAt(config, ['resources', 'resources', 1, 'icon'], 'res_water'),
      ),
    ).toEqual([])
  })
})

describe(contractIssuersExist.name, () => {
  it('reports an issuing hub that hubs.json does not define', () => {
    expect(
      issuesAfter(contractIssuersExist, (config) =>
        setAt(config, ['contracts', 'issuers', 1, 'hub_id'], 'phobos_yard'),
      ),
    ).toEqual([
      'contracts.json at issuers[1].hub_id: unknown hub "phobos_yard" (not defined in hubs.json; known: ares_depot, tranquility_relay)',
    ])
  })
})

/** Of the issuer at `issuerIndex`. */
const templatePath = (issuerIndex: number, ...rest: PropertyKey[]): PropertyKey[] => [
  'contracts',
  'issuers',
  issuerIndex,
  'templates',
  0,
  ...rest,
]

describe(contractResourcesExist.name, () => {
  it('requests advanced components only', () => {
    expect(CONTRACT_RESOURCE_TAG).toBe('advanced_component')
  })

  it('reports a template resource that is not defined', () => {
    expect(
      issuesAfter(contractResourcesExist, (config) =>
        setAt(config, templatePath(0, 'resource_id'), 'warp_cores'),
      ),
    ).toEqual([
      `contracts.json at issuers[0].templates[0].resource_id: unknown resource "warp_cores" (not defined in resources.json; known: ${KNOWN_RESOURCES})`,
    ])
  })

  it('reports a resource without the advanced_component tag', () => {
    expect(
      issuesAfter(contractResourcesExist, (config) =>
        setAt(config, templatePath(1, 'resource_id'), 'metal_plates'),
      ),
    ).toEqual([
      'contracts.json at issuers[1].templates[0].resource_id: "metal_plates" has no tag advanced_component in resources.json, and contracts request advanced components only',
    ])
  })

  it('accepts any resource that carries the tag, whether the hub trades it or not', () => {
    expect(
      issuesAfter(contractResourcesExist, (config) => {
        setAt(config, ['resources', 'resources', 4, 'tags'], ['component', 'advanced_component'])
        setAt(config, templatePath(1, 'resource_id'), 'metal_plates')
      }),
    ).toEqual([])
  })
})

describe(contractSeedPricesInRange.name, () => {
  it('accepts a seed at either end of the price range', () => {
    for (const seed of [4_500, 18_000]) {
      expect(
        issuesAfter(contractSeedPricesInRange, (config) =>
          setAt(config, templatePath(0, 'seed_price_credits'), seed),
        ),
      ).toEqual([])
    }
  })

  it('reports a seed just outside the price range', () => {
    expect(
      issuesAfter(contractSeedPricesInRange, (config) => {
        setAt(config, templatePath(0, 'seed_price_credits'), 4_499)
        setAt(config, templatePath(1, 'seed_price_credits'), 14_401)
      }),
    ).toEqual([
      'contracts.json at issuers[0].templates[0].seed_price_credits: 4499 is outside the price range of "station_parts", 4500 to 18000 credits (reference value 9000)',
      'contracts.json at issuers[1].templates[0].seed_price_credits: 14401 is outside the price range of "rig_kits", 3600 to 14400 credits (reference value 7200)',
    ])
  })

  it('reads the range from the price bounds of contracts.json', () => {
    expect(
      issuesAfter(contractSeedPricesInRange, (config) =>
        setAt(config, ['contracts', 'max_price_permille'], 1_200),
      ),
    ).toEqual([])
    expect(
      issuesAfter(contractSeedPricesInRange, (config) =>
        setAt(config, ['contracts', 'min_price_permille'], 1_001),
      ),
    ).toEqual([
      'contracts.json at issuers[0].templates[0].seed_price_credits: 9000 is outside the price range of "station_parts", 9009 to 18000 credits (reference value 9000)',
      'contracts.json at issuers[1].templates[0].seed_price_credits: 7200 is outside the price range of "rig_kits", 7208 to 14400 credits (reference value 7200)',
    ])
  })

  it('reports a price range that holds no whole number of credits', () => {
    expect(
      issuesAfter(contractSeedPricesInRange, (config) => {
        setAt(config, ['contracts', 'min_price_permille'], 1)
        setAt(config, ['contracts', 'max_price_permille'], 1)
        setAt(config, ['resources', 'resources', 8, 'base_value_credits'], 2_500)
      }),
    ).toEqual([
      // 9,000 credits: from ceil(9) to floor(9), so 9 credits is the whole range and 9,000 is out.
      'contracts.json at issuers[0].templates[0].seed_price_credits: 9000 is outside the price range of "station_parts", 9 to 9 credits (reference value 9000)',
      'contracts.json at issuers[1].templates[0].resource_id: the price range of "rig_kits" holds no whole number of credits (reference value 2500, from 3 to 2)',
    ])
  })

  it('leaves an unknown resource to contract-resources-exist', () => {
    expect(
      issuesAfter(contractSeedPricesInRange, (config) =>
        setAt(config, templatePath(0, 'resource_id'), 'warp_cores'),
      ),
    ).toEqual([])
  })
})

describe(contractBudgetsFillTargetBand.name, () => {
  it('accepts a budget that buys exactly 7 units at the highest price with the first values', () => {
    // station_parts: p_max = 18,000 credits, ceil(1000 / 150) = 7 units.
    expect(
      issuesAfter(contractBudgetsFillTargetBand, (config) =>
        setAt(config, templatePath(0, 'base_budget_credits'), 126_000),
      ),
    ).toEqual([])
  })

  it('reports a budget one credit short', () => {
    expect(
      issuesAfter(contractBudgetsFillTargetBand, (config) =>
        setAt(config, templatePath(0, 'base_budget_credits'), 71_999),
      ),
    ).toEqual([
      'contracts.json at issuers[0].templates[0].base_budget_credits: the smallest budget, 71999 credits (base_budget_credits times min_daily_active_players 1), buys fewer than 4 units at the highest price of "station_parts", 18000 credits: it needs at least 72000',
    ])
  })

  it('counts the floor of daily active players', () => {
    expect(
      issuesAfter(contractBudgetsFillTargetBand, (config) => {
        setAt(config, templatePath(1, 'base_budget_credits'), 50_400)
        setAt(config, ['contracts', 'min_daily_active_players'], 2)
      }),
    ).toEqual([])
  })

  it('asks for more units when the target band narrows', () => {
    // A target of 900 needs 10 units: 10 * 14,400 credits for rig_kits.
    expect(
      issuesAfter(contractBudgetsFillTargetBand, (config) => {
        setAt(config, templatePath(1, 'base_budget_credits'), 143_999)
        setAt(config, ['contracts', 'target_fill_permille'], 900)
      }),
    ).toEqual([
      'contracts.json at issuers[1].templates[0].base_budget_credits: the smallest budget, 143999 credits (base_budget_credits times min_daily_active_players 1), buys fewer than 10 units at the highest price of "rig_kits", 14400 credits: it needs at least 144000',
    ])
  })
})

describe(contractGateIsTradeDockLevel.name, () => {
  it('accepts the max_level of the Trade Dock', () => {
    expect(
      issuesAfter(contractGateIsTradeDockLevel, (config) =>
        setAt(config, ['contracts', 'min_trade_dock_level'], 10),
      ),
    ).toEqual([])
  })

  it('reports a level above it', () => {
    expect(
      issuesAfter(contractGateIsTradeDockLevel, (config) =>
        setAt(config, ['contracts', 'min_trade_dock_level'], 11),
      ),
    ).toEqual([
      'contracts.json at min_trade_dock_level: 11 is above the max_level 10 of the Trade Dock "trade_dock", so no station could deliver',
    ])
  })

  it('leaves a config without a Trade Dock to trade-dock-defined', () => {
    expect(
      issuesAfter(contractGateIsTradeDockLevel, (config) => {
        deleteAt(config, ['buildings', 'buildings', 8, 'operational_rules'])
        setAt(config, ['contracts', 'min_trade_dock_level'], 11)
      }),
    ).toEqual([])
  })
})

describe(freighterOutrunsCycler.name, () => {
  const freighterSpeed = [
    'buildings',
    'buildings',
    8,
    'operational_rules',
    'freighter',
    'move_speed_units_per_min',
  ]

  it('accepts a freighter just faster than the fastest cycler', () => {
    // The fastest cycler of the first map flies about 12,806.25 units in 10,080 minutes.
    expect(
      issuesAfter(freighterOutrunsCycler, (config) => setAt(config, freighterSpeed, 1.271)),
    ).toEqual([])
  })

  it('reports a freighter that is not faster', () => {
    expect(
      issuesAfter(freighterOutrunsCycler, (config) => setAt(config, freighterSpeed, 1.27)),
    ).toEqual([
      'buildings.json at buildings[8].operational_rules.freighter.move_speed_units_per_min: 1.27 units per minute is not faster than the fastest cycler, 1.2705 units per minute on the map of map.json, so a freighter could never meet it',
    ])
  })

  it('reads the map and the edge margin', () => {
    expect(
      issuesAfter(freighterOutrunsCycler, (config) => {
        // Without margins, a map 2,000,000 units wide: the diagonal takes about 281 units per minute.
        setAt(config, ['map', 'world_bounds', 'max_x'], 2_000_000)
        setAt(config, ['map', 'world_bounds', 'max_y'], 2_000_000)
        setAt(config, ['contracts', 'cycler', 'edge_margin_permille'], 0)
      }),
    ).toEqual([])
    expect(
      issuesAfter(freighterOutrunsCycler, (config) => {
        // 2,200,000 units wide: about 309 units per minute, faster than the freighter's 300.
        setAt(config, ['map', 'world_bounds', 'max_x'], 2_200_000)
        setAt(config, ['map', 'world_bounds', 'max_y'], 2_200_000)
        setAt(config, ['contracts', 'cycler', 'edge_margin_permille'], 0)
      }),
    ).toEqual([
      'buildings.json at buildings[8].operational_rules.freighter.move_speed_units_per_min: 300 units per minute is not faster than the fastest cycler, 308.6577 units per minute on the map of map.json, so a freighter could never meet it',
    ])
  })
})

const goalAt = (index: number) => ['objectives', 'objectives', index, 'goal'] as const

describe(objectiveReferencesExist.name, () => {
  it('reports a building that is not defined', () => {
    expect(
      issuesAfter(objectiveReferencesExist, (config) =>
        setAt(config, [...goalAt(1), 'building_id'], 'shipyard'),
      ),
    ).toEqual([
      `objectives.json at objectives[1].goal.building_id: unknown building "shipyard" (not defined in buildings.json; known: ${KNOWN_BUILDINGS})`,
    ])
  })

  it('reports an upgrade of a building that is not defined', () => {
    expect(
      issuesAfter(objectiveReferencesExist, (config) =>
        setAt(config, [...goalAt(5), 'building_id'], 'shipyard'),
      ),
    ).toEqual([
      `objectives.json at objectives[5].goal.building_id: unknown building "shipyard" (not defined in buildings.json; known: ${KNOWN_BUILDINGS})`,
    ])
  })

  it('reports a blueprint that is not defined', () => {
    expect(
      issuesAfter(objectiveReferencesExist, (config) =>
        setAt(config, [...goalAt(4), 'blueprint_id'], 'refine_gold'),
      ),
    ).toEqual([
      'objectives.json at objectives[4].goal.blueprint_id: unknown blueprint "refine_gold" (not defined in blueprints.json; known: assemble_emergency_coolant_pack, assemble_rig_kits, assemble_station_parts, refine_coolant_cells, refine_metal_plates, refine_polymer_parts, refine_wire_spools)',
    ])
  })
})

describe(objectiveGoalsReachable.name, () => {
  it('reports a building to build that the station starts with', () => {
    expect(
      issuesAfter(objectiveGoalsReachable, (config) =>
        setAt(config, [...goalAt(1), 'building_id'], 'mining_docks'),
      ),
    ).toEqual([
      'objectives.json at objectives[1].goal.building_id: "mining_docks" is a startup building of new-station.json: a station starts with it and never constructs it, so the objective could never be done',
    ])
  })

  it('accepts an upgrade of a startup building', () => {
    expect(
      issuesAfter(objectiveGoalsReachable, (config) =>
        setAt(config, goalAt(5), {
          kind: 'building_upgraded',
          building_id: 'mining_docks',
          level: 2,
        }),
      ),
    ).toEqual([])
  })

  it('reports an upgrade above the max level of its building', () => {
    expect(
      issuesAfter(objectiveGoalsReachable, (config) =>
        setAt(config, goalAt(5), {
          kind: 'building_upgraded',
          building_id: 'scanner_survey',
          level: 9,
        }),
      ),
    ).toEqual([
      'objectives.json at objectives[5].goal.level: level 9 is above the max_level of "scanner_survey", 8, so the objective could never be done',
    ])
  })

  it('bounds an upgrade of any building by the highest max level', () => {
    expect(
      issuesAfter(objectiveGoalsReachable, (config) => setAt(config, [...goalAt(5), 'level'], 12)),
    ).toEqual([])
    expect(
      issuesAfter(objectiveGoalsReachable, (config) => setAt(config, [...goalAt(5), 'level'], 13)),
    ).toEqual([
      'objectives.json at objectives[5].goal.level: level 13 is above the highest max_level of buildings.json, 12, so the objective could never be done',
    ])
  })

  it('leaves an unknown building to objective-references-exist', () => {
    expect(
      issuesAfter(objectiveGoalsReachable, (config) =>
        setAt(config, goalAt(5), { kind: 'building_upgraded', building_id: 'shipyard', level: 99 }),
      ),
    ).toEqual([])
  })
})

describe(objectivesFollowPrerequisites.name, () => {
  const without = (config: GameConfig, index: number) =>
    config.objectives.objectives.splice(index, 1)

  it('reports a building whose prerequisites come later in the list', () => {
    expect(issuesAfter(objectivesFollowPrerequisites, (config) => without(config, 2))).toEqual([
      'objectives.json at objectives[2].goal: needs "radiators" at level 1, which neither a startup building of new-station.json nor an earlier objective provides',
    ])
  })

  it('reports a batch before its factory, and a sale before the Trade Dock', () => {
    expect(
      issuesAfter(objectivesFollowPrerequisites, (config) => {
        without(config, 6)
        without(config, 3)
      }),
    ).toEqual([
      'objectives.json at objectives[3].goal: needs "refinery" at level 1, which neither a startup building of new-station.json nor an earlier objective provides',
      'objectives.json at objectives[5].goal: needs "trade_dock" at level 1, which neither a startup building of new-station.json nor an earlier objective provides',
      'objectives.json at contract_steps[1].goal: needs "refinery" at level 1, which neither a startup building of new-station.json nor an earlier objective provides',
      'objectives.json at contract_steps[11].goal: needs "trade_dock" at level 1, which neither a startup building of new-station.json nor an earlier objective provides',
    ])
  })

  it('reports a blueprint whose unlock level no earlier objective reaches', () => {
    expect(
      issuesAfter(objectivesFollowPrerequisites, (config) =>
        setAt(config, ['blueprints', 'blueprints', 0, 'unlock_prereqs', 'building_level_min'], 2),
      ),
    ).toEqual([
      'objectives.json at objectives[4].goal: needs "refinery" at level 2, which neither a startup building of new-station.json nor an earlier objective provides',
    ])
  })

  it('counts the level an earlier upgrade of a named building reaches', () => {
    expect(
      issuesAfter(objectivesFollowPrerequisites, (config) => {
        setAt(config, ['blueprints', 'blueprints', 0, 'unlock_prereqs', 'building_level_min'], 2)
        setAt(config, goalAt(4), { kind: 'building_upgraded', building_id: 'refinery', level: 2 })
        setAt(config, goalAt(5), {
          kind: 'blueprint_produced',
          blueprint_id: 'refine_metal_plates',
        })
      }),
    ).toEqual([])
  })

  it('reports an upgrade of a building that is not built yet', () => {
    expect(
      issuesAfter(objectivesFollowPrerequisites, (config) =>
        setAt(config, goalAt(0), { kind: 'building_upgraded', building_id: 'refinery', level: 2 }),
      ),
    ).toEqual([
      'objectives.json at objectives[0].goal: needs "refinery" at level 1, which neither a startup building of new-station.json nor an earlier objective provides',
    ])
  })

  it('reports an upgrade whose level requires another building first', () => {
    expect(
      issuesAfter(objectivesFollowPrerequisites, (config) =>
        setAt(config, ['objectives', 'contract_steps', 10, 'goal', 'level'], 2),
      ),
    ).toEqual([
      'objectives.json at contract_steps[12].goal: needs "storage" at level 3, which neither a startup building of new-station.json nor an earlier objective provides',
    ])
  })

  it('reports a rig when no startup building docks one', () => {
    expect(
      issuesAfter(objectivesFollowPrerequisites, (config) =>
        config.newStation.startup_buildings.splice(3, 1),
      ),
    ).toEqual([
      'objectives.json at objectives[0].goal: needs "mining_docks" at level 1, which neither a startup building of new-station.json nor an earlier objective provides',
      'objectives.json at contract_steps[8].goal: needs "mining_docks" at level 1, which neither a startup building of new-station.json nor an earlier objective provides',
    ])
  })
})

describe(objectivesStayBelowContractGate.name, () => {
  it('accepts an upgrade of the Trade Dock below the gate', () => {
    expect(
      issuesAfter(objectivesStayBelowContractGate, (config) =>
        setAt(config, goalAt(5), {
          kind: 'building_upgraded',
          building_id: 'trade_dock',
          level: 4,
        }),
      ),
    ).toEqual([])
  })

  it('reports an upgrade of the Trade Dock to the gate', () => {
    expect(
      issuesAfter(objectivesStayBelowContractGate, (config) =>
        setAt(config, goalAt(5), {
          kind: 'building_upgraded',
          building_id: 'trade_dock',
          level: 5,
        }),
      ),
    ).toEqual([
      'objectives.json at objectives[5].goal.level: level 5 is at least the contract gate, min_trade_dock_level 5 of contracts.json, and the Trade Dock can complete this goal: the first session must not lead to a contract (decision D30)',
    ])
  })

  it('reports an upgrade of any building to the gate, which the Trade Dock can complete', () => {
    expect(
      issuesAfter(objectivesStayBelowContractGate, (config) =>
        setAt(config, [...goalAt(5), 'level'], 6),
      ),
    ).toEqual([
      'objectives.json at objectives[5].goal.level: level 6 is at least the contract gate, min_trade_dock_level 5 of contracts.json, and the Trade Dock can complete this goal: the first session must not lead to a contract (decision D30)',
    ])
  })

  it('accepts an upgrade of another building at or above the gate', () => {
    expect(
      issuesAfter(objectivesStayBelowContractGate, (config) =>
        setAt(config, goalAt(5), { kind: 'building_upgraded', building_id: 'refinery', level: 5 }),
      ),
    ).toEqual([])
  })

  it('follows the gate of contracts.json', () => {
    expect(
      issuesAfter(objectivesStayBelowContractGate, (config) =>
        setAt(config, ['contracts', 'min_trade_dock_level'], 3),
      ),
    ).toEqual([
      'objectives.json at objectives[8].goal.level: level 3 is at least the contract gate, min_trade_dock_level 3 of contracts.json, and the Trade Dock can complete this goal: the first session must not lead to a contract (decision D30)',
    ])
  })
})

describe(contractStepsEndAtContractGate.name, () => {
  const issue = (gate: number) =>
    `objectives.json at contract_steps[12].goal: the last contract step must be the upgrade of the Trade Dock to level ${String(gate)}, min_trade_dock_level of contracts.json, which opens the contracts`

  it('follows the gate of contracts.json', () => {
    expect(
      issuesAfter(contractStepsEndAtContractGate, (config) =>
        setAt(config, ['contracts', 'min_trade_dock_level'], 6),
      ),
    ).toEqual([issue(6)])
  })

  it('reports a last step that upgrades another building', () => {
    expect(
      issuesAfter(contractStepsEndAtContractGate, (config) =>
        setAt(config, ['objectives', 'contract_steps', 12, 'goal', 'building_id'], 'refinery'),
      ),
    ).toEqual([issue(5)])
  })

  it('reports a last step that any building or another goal completes', () => {
    for (const goal of [{ kind: 'building_upgraded', level: 5 }, { kind: 'hub_sale' }]) {
      expect(
        issuesAfter(contractStepsEndAtContractGate, (config) =>
          setAt(config, ['objectives', 'contract_steps', 12, 'goal'], goal),
        ),
      ).toEqual([issue(5)])
    }
  })
})

describe('bot-strategies-exist', () => {
  it('accepts the repository config', () => {
    expect(issuesAfter(botStrategiesExist, () => undefined)).toEqual([])
  })

  it('names an unknown building, resource and contract resource', () => {
    const issues = issuesAfter(botStrategiesExist, (config) => {
      const { miner } = config.bots.default_strategies
      miner.build = [{ building: 'casino', level: 1 }]
      miner.sell = [{ resource: 'gold', keep: 0 }]
      miner.deliver = ['water']
    })
    expect(issues).toHaveLength(3)
    expect(issues[0]).toContain('unknown building "casino"')
    expect(issues[1]).toContain('unknown resource "gold"')
    expect(issues[2]).toContain('unknown contract resource "water"')
  })

  it('refuses a level above the maximum of the building', () => {
    const issues = issuesAfter(botStrategiesExist, (config) => {
      config.bots.default_strategies.miner.build = [{ building: 'storage', level: 99 }]
    })
    expect(issues).toHaveLength(1)
    expect(issues[0]).toContain('above the maximum')
  })
})

describe(shopReferencesExist.name, () => {
  it('reports a daily gift with an unknown objective, and a resource that is unknown or worth too much', () => {
    const issues = issuesAfter(shopReferencesExist, (config) => {
      setAt(config, ['shop', 'daily_gift', 'unlock_objective_id'], 'win')
      setAt(config, ['shop', 'daily_gift', 'resource_keys'], ['water', 'gold', 'rig_kits'])
    })
    expect(issues).toHaveLength(3)
    expect(issues[0]).toMatch(
      /^shop\.json at daily_gift\.unlock_objective_id: unknown objective "win"/,
    )
    expect(issues[1]).toMatch(
      /^shop\.json at daily_gift\.resource_keys\[1\]: unknown resource "gold"/,
    )
    expect(issues[2]).toContain('no whole number of units of "rig_kits" is worth 1000 to 2000')
  })

  it('reports an unknown objective and an unknown resource of a deal', () => {
    const issues = issuesAfter(shopReferencesExist, (config) => {
      setAt(config, ['shop', 'deals', 0, 'unlock_objective_id'], 'win')
      setAt(config, ['shop', 'deals', 0, 'contents', 'resources', 1, 'resource_key'], 'gold')
    })
    expect(issues).toHaveLength(2)
    expect(issues[0]).toMatch(
      /^shop\.json at deals\[0\]\.unlock_objective_id: unknown objective "win"/,
    )
    expect(issues[1]).toMatch(
      /^shop\.json at deals\[0\]\.contents\.resources\[1\]\.resource_key: unknown resource "gold"/,
    )
  })
})

describe(helpCratesFit.name, () => {
  it('reports a missing tier, an unknown resource and a crate that no freighter carries', () => {
    const issues = issuesAfter(helpCratesFit, (config) => {
      setAt(config, ['help', 'crates', 0, 'resource_keys', 3], 'gold')
      setAt(config, ['help', 'crates', 1, 'max_value_credits'], 1_000_000)
      config.help.crates.pop()
    })
    expect(issues).toHaveLength(3)
    expect(issues[0]).toContain('has 3 entries, and buildings.json has 4 station tiers')
    expect(issues[1]).toMatch(
      /^help\.json at crates\[0\]\.resource_keys\[3\]: unknown resource "gold"/,
    )
    expect(issues[2]).toContain('a freighter carries')
  })
})
