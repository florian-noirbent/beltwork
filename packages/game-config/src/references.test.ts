import { describe, expect, it } from 'vitest'
import type { GameConfig } from './files.js'
import { formatIssue } from './issues.js'
import {
  assetIdsUnique,
  asteroidCompositionResourcesExist,
  blueprintBuildingsExist,
  blueprintBuildingsScaleSpeed,
  blueprintResourcesExist,
  buildingHeatKeysMatchRole,
  buildingPowerKeysMatchRole,
  buildingPowerRoles,
  buildingPrerequisitesAcyclic,
  buildingCostsHoldNoCredits,
  buildingPrerequisitesExist,
  buildingResourcesExist,
  checkReferences,
  factoryLevelsWithinGate,
  generatorsConsumeAboveBaseline,
  largestEssentialDemandWatts,
  largestFactoryLevelGate,
  launchBaselineCoversEssentialDemand,
  hubCommodityResourcesExist,
  hubDistanceLeavesRoom,
  hubPositionsInsideWorld,
  MAX_HUB_EXCLUSION_SHARE,
  REFERENCE_RULES,
  scanRangeGrows,
  startupBuildingPrerequisitesMet,
  startupBuildingsExist,
  startupResourcesExist,
  statReferencesExist,
  tradeDockDefined,
  tradeDockScalesItsStats,
  type ReferenceRule,
} from './references.js'
import { deleteAt, getAt, readRealConfig, setAt } from './test-support/fixtures.js'

/** Runs one rule on the real config after `mutate`, and returns its issues as text. */
function issuesAfter(rule: ReferenceRule, mutate: (config: GameConfig) => void): string[] {
  const config = readRealConfig()
  mutate(config)
  return rule.check(config).map(formatIssue)
}

const KNOWN_RESOURCES =
  'carbon_materials, conductors, coolant_cells, metal_plates, metals, polymer_parts, rig_kits, station_parts, water, wire_spools'
const KNOWN_BUILDINGS =
  'assembler, fusion_reactor, life_support, mining_docks, radiators, refinery, scanner_survey, storage, trade_dock'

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
      setAt(config, ['asteroids', 'scan_rules', 'scan_range_stat'], 'scan_range')
      setAt(config, ['blueprints', 'global_rules', 'speed_scaling_stat'], 'speed')
      setAt(config, ['blueprints', 'global_rules', 'efficiency_scaling_stat'], 'efficiency')
      setAt(config, ['buildings', 'station_constraints', 'storage_capacity_stat'], 'capacity')
      setAt(config, ['buildings', 'station_constraints', 'power_generation_stat'], 'power_kw')
      setAt(config, ['buildings', 'station_constraints', 'heat_dissipation_stat'], 'cooling')
      setAt(config, ['buildings', 'station_constraints', 'factory_gate_stat'], 'gate')
    })
    expect(issues).toHaveLength(9)
    expect(issues[0]).toMatch(
      /^asteroids\.json at mining_rules\.rig_slot_stat: unknown building level_scaling stat "max_rigs" \(not defined in buildings\.json; known: .*max_active_rigs/,
    )
    expect(issues[1]).toMatch(
      /^asteroids\.json at mining_rules\.mining_rate_stat: unknown building level_scaling stat "mining_rate"/,
    )
    expect(issues[2]).toMatch(
      /^asteroids\.json at scan_rules\.scan_range_stat: unknown building level_scaling stat "scan_range"/,
    )
    expect(issues[3]).toMatch(/^blueprints\.json at global_rules\.speed_scaling_stat: /)
    expect(issues[4]).toMatch(/^blueprints\.json at global_rules\.efficiency_scaling_stat: /)
    expect(issues[5]).toMatch(
      /^buildings\.json at station_constraints\.storage_capacity_stat: unknown building level_scaling stat "capacity"/,
    )
    expect(issues[6]).toMatch(
      /^buildings\.json at station_constraints\.power_generation_stat: unknown building level_scaling stat "power_kw"/,
    )
    expect(issues[7]).toMatch(
      /^buildings\.json at station_constraints\.heat_dissipation_stat: unknown building level_scaling stat "cooling"/,
    )
    expect(issues[8]).toMatch(
      /^buildings\.json at station_constraints\.factory_gate_stat: unknown building level_scaling stat "gate"/,
    )
  })
})

describe(factoryLevelsWithinGate.name, () => {
  /** The index of a building of the real config. */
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
      }),
    ).toEqual([
      'buildings.json at buildings[0].power_rules.active_kw: a generator has no active_kw (ADR-0007, section 11)',
      'buildings.json at buildings[1].power_rules.active_kw_scale_per_level: a building without a power role has no active_kw_scale_per_level (ADR-0007, section 11)',
      'buildings.json at buildings[4].power_rules.active_kw: a factory has no active_kw (ADR-0007, section 11)',
      'buildings.json at buildings[5].power_rules.active_kw_scale_per_level: a factory needs active_kw_scale_per_level (ADR-0007, section 11)',
      'buildings.json at buildings[6].power_rules.active_kw: a rig_dock needs active_kw (ADR-0007, section 11)',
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
    // 2 + 6 + 4 + 3 + 3 + 0 kW of idle draw, and the docks at level 10: round(18 000 * 1.11^9) W.
    expect(largestEssentialDemandWatts(readRealConfig())).toBe(18_000 + 46_045)
  })

  it('counts a rig dock whose draw falls with the level at level 1, where it draws most', () => {
    const config = readRealConfig()
    const docks = config.buildings.buildings.findIndex((building) => building.id === 'mining_docks')
    setAt(
      config,
      ['buildings', 'buildings', docks, 'power_rules', 'active_kw_scale_per_level'],
      0.9,
    )
    expect(largestEssentialDemandWatts(config)).toBe(18_000 + 18_000)
  })

  it('reports a baseline below the essential demand, and accepts one equal to it', () => {
    expect(
      issuesAfter(launchBaselineCoversEssentialDemand, (config) =>
        setAt(config, ['buildings', 'buildings', 0, 'operational_rules', 'dry_power_kw'], 64.044),
      ),
    ).toEqual([
      'buildings.json at buildings[0].operational_rules.dry_power_kw: is 64044 W, below the 64045 W that the buildings other than the factories draw with a rig away and each rig dock at the level of its largest draw, while station_constraints.launch_power_check is true (ADR-0007, section 10)',
    ])
    expect(
      issuesAfter(launchBaselineCoversEssentialDemand, (config) =>
        setAt(config, ['buildings', 'buildings', 0, 'operational_rules', 'dry_power_kw'], 64.045),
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

/** Index of the Trade Dock in the real `buildings.json`. */
function tradeDockIndex(config: GameConfig): number {
  return config.buildings.buildings.findIndex((building) => building.id === 'trade_dock')
}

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
  /** Path of the Trade Dock's `level_scaling` entry at `index`. */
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

describe(scanRangeGrows.name, () => {
  /** Path of the scanner's `level_scaling` entry of the scan range. */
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
