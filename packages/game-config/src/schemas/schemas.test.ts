import { describe, expect, it } from 'vitest'
import type { z } from 'zod'
import { GAME_CONFIG_FILES, GAME_CONFIG_KEYS } from '../files.js'
import { formatIssuePath } from '../issues.js'
import { deleteAt, getAt, readRealRawConfig, setAt } from '../test-support/fixtures.js'
import { asteroidsConfigSchema } from './asteroids.js'
import { gameAssetsConfigSchema, pageAssetsConfigSchema } from './assets.js'
import { blueprintsConfigSchema } from './blueprints.js'
import {
  buildingsConfigSchema,
  isWholeThousandths,
  levelScalingSchema,
  parseBuildingRequirement,
  steppedLevelScalingSchema,
} from './buildings.js'
import { idSchema, textSchema } from './common.js'
import {
  hubsConfigSchema,
  MAX_WHOLE_STOCK_COST_CREDITS,
  resolveHubCommodityPricing,
  wholeMaxStockCost,
  type HubCommodityPricing,
} from './hubs.js'
import { mapConfigSchema } from './map.js'
import { newStationConfigSchema } from './new-station.js'
import {
  isWholeCubicCentimetres,
  MIN_BASE_VALUE_CREDITS,
  resourcesConfigSchema,
} from './resources.js'

/** A fresh copy, as parsed JSON, for building broken variants. */
function realFile(key: keyof typeof GAME_CONFIG_FILES): object {
  return readRealRawConfig()[key] as object
}

/** Each issue as `path: message`. Empty when valid. */
function issuesOf(schema: z.ZodType, value: unknown): string[] {
  const result = schema.safeParse(value)
  return result.success
    ? []
    : result.error.issues.map((issue) => `${formatIssuePath(issue.path)}: ${issue.message}`)
}

describe('every config file schema', () => {
  it.each(GAME_CONFIG_KEYS)('accepts the real %s file', (key) => {
    expect(issuesOf(GAME_CONFIG_FILES[key].schema, readRealRawConfig()[key])).toEqual([])
  })

  it.each(GAME_CONFIG_KEYS)('rejects an unknown top-level key in %s', (key) => {
    const file = { ...realFile(key), unexpected_key: 1 }
    expect(issuesOf(GAME_CONFIG_FILES[key].schema, file)).toEqual([
      '(root): Unrecognized key: "unexpected_key"',
    ])
  })

  it.each(GAME_CONFIG_KEYS)('rejects a non-object %s file', (key) => {
    expect(issuesOf(GAME_CONFIG_FILES[key].schema, [])).toHaveLength(1)
  })
})

describe('common field schemas', () => {
  it('accepts snake_case ids only', () => {
    expect(idSchema.safeParse('metal_plates').success).toBe(true)
    expect(idSchema.safeParse('Metal-Plates').success).toBe(false)
    expect(idSchema.safeParse('1st').success).toBe(false)
    expect(idSchema.safeParse('').success).toBe(false)
  })

  it('rejects empty or padded text', () => {
    expect(textSchema.safeParse('Water').success).toBe(true)
    expect(textSchema.safeParse('').success).toBe(false)
    expect(textSchema.safeParse(' Water').success).toBe(false)
  })
})

describe('resourcesConfigSchema', () => {
  it('rejects duplicate resource ids', () => {
    const file = realFile('resources')
    setAt(file, ['resources', 1, 'id'], 'water')
    expect(issuesOf(resourcesConfigSchema, file)).toEqual([
      'resources[1].id: duplicate resource id "water" (first defined at index 0)',
    ])
  })

  it('rejects an unknown tag and an empty tag list', () => {
    const file = realFile('resources')
    setAt(file, ['resources', 1, 'tags'], ['ore'])
    setAt(file, ['resources', 2, 'tags'], [])
    expect(issuesOf(resourcesConfigSchema, file)).toEqual([
      'resources[1].tags[0]: Invalid option: expected one of "raw"|"component"|"advanced_component"',
      'resources[2].tags: must list at least one tag',
    ])
  })

  it('rejects a repeated tag', () => {
    const file = realFile('resources')
    setAt(file, ['resources', 0, 'tags'], ['raw', 'raw'])
    expect(issuesOf(resourcesConfigSchema, file)).toEqual([
      'resources[0].tags[1]: duplicate tag "raw" (first defined at index 0)',
    ])
  })

  it('rejects non-positive mass and volume', () => {
    const file = realFile('resources')
    setAt(file, ['resources', 0, 'base_mass_kg'], 0)
    setAt(file, ['resources', 0, 'base_volume_m3'], -1)
    expect(issuesOf(resourcesConfigSchema, file)).toHaveLength(2)
  })

  it('gives every real resource a whole base value of at least 100 credits', () => {
    const { resources } = resourcesConfigSchema.parse(realFile('resources'))
    for (const resource of resources) {
      expect(Number.isInteger(resource.base_value_credits), resource.id).toBe(true)
      expect(resource.base_value_credits, resource.id).toBeGreaterThanOrEqual(
        MIN_BASE_VALUE_CREDITS,
      )
    }
  })

  it('accepts a base value of exactly 100 credits', () => {
    const file = realFile('resources')
    setAt(file, ['resources', 0, 'base_value_credits'], MIN_BASE_VALUE_CREDITS)
    expect(issuesOf(resourcesConfigSchema, file)).toEqual([])
  })

  it.each([
    [99, 'resources[0].base_value_credits: must be at least 100 credits'],
    [0, 'resources[0].base_value_credits: must be at least 100 credits'],
    [150.5, 'resources[0].base_value_credits: Invalid input: expected int, received number'],
  ])('rejects a base value of %s credits', (value, issue) => {
    const file = realFile('resources')
    setAt(file, ['resources', 0, 'base_value_credits'], value)
    expect(issuesOf(resourcesConfigSchema, file)).toEqual([issue])
  })

  it('gives every real resource a volume of a whole number of cubic centimetres', () => {
    const { resources } = resourcesConfigSchema.parse(realFile('resources'))
    for (const resource of resources) {
      expect(isWholeCubicCentimetres(resource.base_volume_m3), resource.id).toBe(true)
    }
  })

  it.each([0.0007, 0.0012, 0.000001, 2.5])('accepts a volume of %s m3', (volume) => {
    const file = realFile('resources')
    setAt(file, ['resources', 0, 'base_volume_m3'], volume)
    expect(issuesOf(resourcesConfigSchema, file)).toEqual([])
  })

  it.each([0.0000015, 0.0000001, 0.00123456789])('rejects a volume of %s m3', (volume) => {
    const file = realFile('resources')
    setAt(file, ['resources', 0, 'base_volume_m3'], volume)
    expect(issuesOf(resourcesConfigSchema, file)).toEqual([
      'resources[0].base_volume_m3: must be a whole number of cubic centimetres (a multiple of 0.000001 m3)',
    ])
  })

  it('refuses the deleted inventory_model block', () => {
    const file = realFile('resources')
    setAt(file, ['inventory_model'], { primary_capacity_metric: 'volume_m3' })
    expect(issuesOf(resourcesConfigSchema, file)).toEqual([
      '(root): Unrecognized key: "inventory_model"',
    ])
  })

  it('rejects an unknown field on a resource', () => {
    const file = realFile('resources')
    setAt(file, ['resources', 0, 'base_mas_kg'], 1)
    expect(issuesOf(resourcesConfigSchema, file)).toEqual([
      'resources[0]: Unrecognized key: "base_mas_kg"',
    ])
  })
})

describe('buildingsConfigSchema', () => {
  it('rejects duplicate building ids and duplicate stats', () => {
    const file = realFile('buildings')
    setAt(file, ['buildings', 1, 'id'], 'fusion_reactor')
    setAt(
      file,
      ['buildings', 0, 'level_scaling', 1],
      getAt(file, ['buildings', 0, 'level_scaling', 0]),
    )
    expect(issuesOf(buildingsConfigSchema, file)).toEqual([
      'buildings[1].id: duplicate building id "fusion_reactor" (first defined at index 0)',
      'buildings[0].level_scaling[1].stat: duplicate level_scaling stat "power_generation_kw" (first defined at index 0)',
    ])
  })

  it('accepts a freighter with whole cargo and a positive speed, and rejects other values', () => {
    const dock = (file: object): number =>
      (getAt(file, ['buildings']) as Array<{ id: string }>).findIndex(
        (building) => building.id === 'trade_dock',
      )
    const valid = realFile('buildings')
    expect(getAt(valid, ['buildings', dock(valid), 'operational_rules', 'freighter'])).toBeDefined()
    expect(issuesOf(buildingsConfigSchema, valid)).toEqual([])

    const invalid = realFile('buildings')
    const index = dock(invalid)
    const freighter = ['buildings', index, 'operational_rules', 'freighter']
    setAt(invalid, [...freighter, 'cargo_units'], 0.5)
    setAt(invalid, [...freighter, 'move_speed_units_per_min'], 0)
    setAt(invalid, [...freighter, 'mining_speed_units_per_min'], 60)
    expect(issuesOf(buildingsConfigSchema, invalid)).toEqual([
      `buildings[${String(index)}].operational_rules.freighter.cargo_units: Invalid input: expected int, received number`,
      `buildings[${String(index)}].operational_rules.freighter.move_speed_units_per_min: Too small: expected number to be >0`,
      `buildings[${String(index)}].operational_rules.freighter: Unrecognized key: "mining_speed_units_per_min"`,
    ])
  })

  it('requires station_constraints with a storage capacity stat id', () => {
    const missing = realFile('buildings')
    deleteAt(missing, ['station_constraints'])
    expect(issuesOf(buildingsConfigSchema, missing)).toEqual([
      'station_constraints: Invalid input: expected object, received undefined',
    ])

    const malformed = realFile('buildings')
    setAt(malformed, ['station_constraints', 'storage_capacity_stat'], 'Capacity')
    expect(issuesOf(buildingsConfigSchema, malformed)).toEqual([
      'station_constraints.storage_capacity_stat: must be a lowercase snake_case id (a-z, 0-9, _)',
    ])
  })

  it('requires the power keys of station_constraints', () => {
    const missing = realFile('buildings')
    deleteAt(missing, ['station_constraints', 'power_generation_stat'])
    deleteAt(missing, ['station_constraints', 'launch_power_check'])
    expect(issuesOf(buildingsConfigSchema, missing)).toEqual([
      'station_constraints.power_generation_stat: Invalid input: expected string, received undefined',
      'station_constraints.launch_power_check: Invalid input: expected boolean, received undefined',
    ])

    const malformed = realFile('buildings')
    setAt(malformed, ['station_constraints', 'launch_power_check'], 'yes')
    expect(issuesOf(buildingsConfigSchema, malformed)).toEqual([
      'station_constraints.launch_power_check: Invalid input: expected boolean, received string',
    ])
  })

  it('refuses a negative power value, the old form of generation', () => {
    const file = realFile('buildings')
    setAt(file, ['buildings', 0, 'power_rules', 'active_kw'], -120)
    setAt(file, ['buildings', 1, 'power_rules', 'idle_kw'], -1)
    setAt(file, ['buildings', 0, 'operational_rules', 'dry_power_kw'], -80)
    expect(issuesOf(buildingsConfigSchema, file)).toEqual([
      'buildings[0].power_rules.active_kw: Too small: expected number to be >=0',
      'buildings[0].operational_rules.dry_power_kw: Too small: expected number to be >=0',
      'buildings[1].power_rules.idle_kw: Too small: expected number to be >=0',
    ])
  })

  it('requires the heat keys of station_constraints', () => {
    const missing = realFile('buildings')
    deleteAt(missing, ['station_constraints', 'heat_dissipation_stat'])
    deleteAt(missing, ['station_constraints', 'efficiency_floor'])
    expect(issuesOf(buildingsConfigSchema, missing)).toEqual([
      'station_constraints.heat_dissipation_stat: Invalid input: expected string, received undefined',
      'station_constraints.efficiency_floor: Invalid input: expected number, received undefined',
    ])
  })

  it('requires the factory gate stat of station_constraints', () => {
    const missing = realFile('buildings')
    deleteAt(missing, ['station_constraints', 'factory_gate_stat'])
    expect(issuesOf(buildingsConfigSchema, missing)).toEqual([
      'station_constraints.factory_gate_stat: Invalid input: expected string, received undefined',
    ])
  })

  it('refuses an efficiency floor that is not a whole number of thousandths in (0, 1]', () => {
    const floorIssues = (floor: number): string[] => {
      const file = realFile('buildings')
      setAt(file, ['station_constraints', 'efficiency_floor'], floor)
      return issuesOf(buildingsConfigSchema, file)
    }
    expect(floorIssues(0.001)).toEqual([])
    expect(floorIssues(1)).toEqual([])
    expect(floorIssues(0)).toEqual([
      'station_constraints.efficiency_floor: Too small: expected number to be >0',
    ])
    expect(floorIssues(1.001)).toEqual([
      'station_constraints.efficiency_floor: Too big: expected number to be <=1',
    ])
    expect(floorIssues(0.2505)).toEqual([
      'station_constraints.efficiency_floor: must be a whole number of thousandths (a multiple of 0.001)',
    ])
  })

  it('refuses a negative heat value, the old form of dissipation', () => {
    const file = realFile('buildings')
    setAt(file, ['buildings', 7, 'heat_rules', 'idle_hps'], -1)
    setAt(file, ['buildings', 7, 'heat_rules', 'active_hps'], -3.6)
    expect(issuesOf(buildingsConfigSchema, file)).toEqual([
      'buildings[7].heat_rules.idle_hps: Too small: expected number to be >=0',
      'buildings[7].heat_rules.active_hps: Too small: expected number to be >=0',
    ])
  })

  it('refuses a consumption rate that is not a whole number of thousandths per second', () => {
    expect(isWholeThousandths(0.05)).toBe(true)
    expect(isWholeThousandths(0.03)).toBe(true)
    expect(isWholeThousandths(1.001)).toBe(true)
    expect(isWholeThousandths(0.0005)).toBe(false)
    expect(isWholeThousandths(0.0301)).toBe(false)

    const file = realFile('buildings')
    setAt(file, ['buildings', 0, 'operational_rules', 'consumes_per_sec', 'water'], 0.0505)
    expect(issuesOf(buildingsConfigSchema, file)).toEqual([
      'buildings[0].operational_rules.consumes_per_sec.water: must be a whole number of thousandths of a unit per second (a multiple of 0.001)',
    ])
  })

  it('rejects a malformed prerequisite', () => {
    const file = realFile('buildings')
    setAt(
      file,
      ['buildings', 4, 'unlock_prereqs', 'buildings_required'],
      ['life_support', 'life_support:0'],
    )
    expect(issuesOf(buildingsConfigSchema, file)).toEqual([
      'buildings[4].unlock_prereqs.buildings_required[0]: must have the form "<building_id>:<level>", such as "life_support:2"',
      'buildings[4].unlock_prereqs.buildings_required[1]: must have the form "<building_id>:<level>", such as "life_support:2"',
    ])
  })

  it('rejects an upgrade prerequisite above the last level or without a building', () => {
    const file = realFile('buildings')
    setAt(
      file,
      ['buildings', 0, 'upgrade_prereqs'],
      [{ from_level: 11, buildings_required: ['radiators:2'] }],
    )
    expect(issuesOf(buildingsConfigSchema, file)).toEqual([
      'buildings[0].upgrade_prereqs[0].from_level: must be at most max_level 10, or no level would require it',
    ])
    setAt(file, ['buildings', 0, 'upgrade_prereqs'], [{ from_level: 1, buildings_required: [] }])
    expect(issuesOf(buildingsConfigSchema, file)).toHaveLength(2)
  })

  it('rejects a station level prerequisite, since there is no station level (D5)', () => {
    const file = realFile('buildings')
    setAt(file, ['buildings', 0, 'unlock_prereqs', 'station_level_min'], 1)
    expect(issuesOf(buildingsConfigSchema, file)).toEqual([
      'buildings[0].unlock_prereqs: Unrecognized key: "station_level_min"',
    ])
  })

  it('rejects a level multiplier below 1, so no level is cheaper or faster than the one below', () => {
    const file = realFile('buildings')
    setAt(file, ['buildings', 0, 'upgrade_curve', 'cost_multiplier_per_level'], 0.9)
    setAt(file, ['buildings', 0, 'upgrade_curve', 'time_multiplier_per_level'], 1)
    setAt(file, ['defaults', 'upgrade_time_multiplier_per_level'], 0.5)
    expect(issuesOf(buildingsConfigSchema, file)).toEqual([
      'defaults.upgrade_time_multiplier_per_level: Too small: expected number to be >=1',
      'buildings[0].upgrade_curve.cost_multiplier_per_level: Too small: expected number to be >=1',
    ])
  })

  it('rejects fractional build costs and a zero max level', () => {
    const file = realFile('buildings')
    setAt(file, ['buildings', 0, 'base_build_cost', 'metals'], 1.5)
    setAt(file, ['buildings', 0, 'max_level'], 0)
    expect(issuesOf(buildingsConfigSchema, file)).toEqual([
      'buildings[0].max_level: Too small: expected number to be >0',
      'buildings[0].base_build_cost.metals: Invalid input: expected int, received number',
    ])
  })

  it('accepts a building without level_extra_costs and one with an extra cost from level 2', () => {
    const file = realFile('buildings')
    deleteAt(file, ['buildings', 0, 'level_extra_costs'])
    setAt(
      file,
      ['buildings', 1, 'level_extra_costs'],
      [{ from_level: 2, cost: { station_parts: 1 }, cost_multiplier_per_level: 1 }],
    )
    expect(issuesOf(buildingsConfigSchema, file)).toEqual([])
  })

  it('refuses an extra cost from level 1, empty, fractional, shrinking or with an unknown key', () => {
    const file = realFile('buildings')
    setAt(
      file,
      ['buildings', 0, 'level_extra_costs'],
      [
        { from_level: 1, cost: { station_parts: 1 }, cost_multiplier_per_level: 1 },
        { from_level: 3, cost: {}, cost_multiplier_per_level: 1 },
        { from_level: 3, cost: { station_parts: 1.5 }, cost_multiplier_per_level: 0.9 },
        { from_level: 3, cost: { station_parts: 1 }, cost_multiplier_per_level: 1, extra: 1 },
      ],
    )
    expect(issuesOf(buildingsConfigSchema, file)).toEqual([
      'buildings[0].level_extra_costs[0].from_level: Too small: expected number to be >=2',
      'buildings[0].level_extra_costs[1].cost: must name at least one resource',
      'buildings[0].level_extra_costs[2].cost.station_parts: Invalid input: expected int, received number',
      'buildings[0].level_extra_costs[2].cost_multiplier_per_level: Too small: expected number to be >=1',
      'buildings[0].level_extra_costs[3]: Unrecognized key: "extra"',
    ])
  })

  it('refuses icon level looks above max_level or out of order', () => {
    const file = realFile('buildings')
    expect(getAt(file, ['buildings', 0, 'max_level'])).toBe(10)
    setAt(
      file,
      ['buildings', 0, 'icon_level_visuals'],
      [
        { from_level: 5, icon_visual_description: 'a bigger reactor' },
        { from_level: 5, icon_visual_description: 'the same stage again' },
        { from_level: 11, icon_visual_description: 'a reactor past its cap' },
      ],
    )
    expect(issuesOf(buildingsConfigSchema, file)).toEqual([
      'buildings[0].icon_level_visuals[1].from_level: must be above 5: looks are listed by ascending from_level',
      'buildings[0].icon_level_visuals[2].from_level: 11 is above max_level 10, so no level would show this look',
    ])
  })

  it('refuses an icon level look from level 1, which is the base icon', () => {
    const file = realFile('buildings')
    setAt(
      file,
      ['buildings', 0, 'icon_level_visuals'],
      [{ from_level: 1, icon_visual_description: 'the base look' }],
    )
    expect(issuesOf(buildingsConfigSchema, file)).toEqual([
      'buildings[0].icon_level_visuals[0].from_level: Too small: expected number to be >=2',
    ])
  })

  it('refuses station tiers that are misnumbered, do not start at 0 or do not rise', () => {
    const file = realFile('buildings')
    setAt(
      file,
      ['station_tiers'],
      [
        { tier: 1, name: 'Outpost', min_total_levels: 2 },
        { tier: 3, name: 'Colony', min_total_levels: 30 },
        { tier: 3, name: 'Citadel', min_total_levels: 30 },
      ],
    )
    expect(issuesOf(buildingsConfigSchema, file)).toEqual([
      'station_tiers[0].min_total_levels: must be 0, so every station has a tier',
      'station_tiers[1].tier: must be 2: tiers are numbered from 1 in list order',
      'station_tiers[2].min_total_levels: must be above 30, the threshold of the tier before',
    ])
  })

  it('refuses an extra cost whose from_level is above the max_level of its building', () => {
    const file = realFile('buildings')
    expect(getAt(file, ['buildings', 0, 'max_level'])).toBe(10)
    setAt(
      file,
      ['buildings', 0, 'level_extra_costs'],
      [{ from_level: 11, cost: { station_parts: 1 }, cost_multiplier_per_level: 1 }],
    )
    expect(issuesOf(buildingsConfigSchema, file)).toEqual([
      'buildings[0].level_extra_costs[0].from_level: 11 is above max_level 10, so no level would pay this cost',
    ])
  })

  it('accepts a building without stat_increase_costs, and the rig kits of the mining docks', () => {
    const file = realFile('buildings')
    expect(getAt(file, ['buildings', 6, 'stat_increase_costs'])).toEqual([
      { stat: 'max_active_rigs', cost: { rig_kits: 8 }, cost_multiplier_per_increase: 2 },
    ])
    deleteAt(file, ['buildings', 6, 'stat_increase_costs'])
    expect(issuesOf(buildingsConfigSchema, file)).toEqual([])
  })

  it('refuses a stat increase cost that is empty, fractional, shrinking or with an unknown key', () => {
    const file = realFile('buildings')
    setAt(
      file,
      ['buildings', 6, 'stat_increase_costs'],
      [
        { stat: 'max_active_rigs', cost: {}, cost_multiplier_per_increase: 1 },
        { stat: 'max_active_rigs', cost: { rig_kits: 1.5 }, cost_multiplier_per_increase: 0.9 },
        { stat: 'max_active_rigs', cost: { rig_kits: 1 }, cost_multiplier_per_increase: 1, x: 1 },
      ],
    )
    expect(issuesOf(buildingsConfigSchema, file)).toEqual([
      'buildings[6].stat_increase_costs[0].cost: must name at least one resource',
      'buildings[6].stat_increase_costs[1].cost.rig_kits: Invalid input: expected int, received number',
      'buildings[6].stat_increase_costs[1].cost_multiplier_per_increase: Too small: expected number to be >=1',
      'buildings[6].stat_increase_costs[2]: Unrecognized key: "x"',
    ])
  })

  it('refuses a stat increase cost on a stat that its building does not scale', () => {
    const file = realFile('buildings')
    setAt(
      file,
      ['buildings', 0, 'stat_increase_costs'],
      [{ stat: 'max_active_rigs', cost: { rig_kits: 1 }, cost_multiplier_per_increase: 1 }],
    )
    expect(issuesOf(buildingsConfigSchema, file)).toEqual([
      'buildings[0].stat_increase_costs[0].stat: max_active_rigs is not in the level_scaling of fusion_reactor, so no level would pay this cost',
    ])
  })

  it('refuses a negative draw per rig', () => {
    const file = realFile('buildings')
    setAt(file, ['buildings', 6, 'power_rules', 'active_kw_per_rig'], -1)
    expect(issuesOf(buildingsConfigSchema, file)).toEqual([
      'buildings[6].power_rules.active_kw_per_rig: Too small: expected number to be >=0',
    ])
  })

  it('rejects an invalid rig', () => {
    const file = realFile('buildings')
    expect(getAt(file, ['buildings', 6, 'id'])).toBe('mining_docks')
    setAt(file, ['buildings', 6, 'operational_rules', 'rig', 'move_speed_units_per_min'], 0)
    expect(issuesOf(buildingsConfigSchema, file)).toEqual([
      'buildings[6].operational_rules.rig.move_speed_units_per_min: Too small: expected number to be >0',
    ])
  })

  it('rejects a non-boolean enabled flag', () => {
    const file = realFile('buildings')
    setAt(file, ['buildings', 0, 'enabled'], 'yes')
    expect(issuesOf(buildingsConfigSchema, file)).toEqual([
      'buildings[0].enabled: Invalid input: expected boolean, received string',
    ])
  })
})

describe('levelScalingSchema', () => {
  it.each([
    { stat: 'a', base: 1, per_level_multiplier: 1.1 },
    { stat: 'a', base: 1, per_level_add: 2, per_level_add_growth: 1 },
    { stat: 'a', base: 1, per_level_add: 2, semantics: 'some_meaning' },
    { stat: 'a', base: 1, per_level_add_every_n_levels: 3, add_value: 1 },
    { stat: 'a', base: 1, first_add_level: 2, per_level_add_every_n_levels: 3, add_value: 1 },
  ])('accepts each form: %o', (scaling) => {
    expect(levelScalingSchema.safeParse(scaling).success).toBe(true)
  })

  it('rejects an entry that mixes or misspells the growth field', () => {
    expect(levelScalingSchema.safeParse({ stat: 'a', base: 1, per_level_ad: 3 }).success).toBe(
      false,
    )
    expect(
      levelScalingSchema.safeParse({
        stat: 'a',
        base: 1,
        per_level_add: 1,
        per_level_multiplier: 2,
      }).success,
    ).toBe(false)
  })

  it.each([
    ['no growth', { per_level_add: 1, per_level_add_growth: 0 }],
    ['a negative growth', { per_level_add: 1, per_level_add_growth: -1 }],
    ['a fall that turns into a rise', { per_level_add: -3, per_level_add_growth: 2 }],
    ['another form', { per_level_multiplier: 2, per_level_add_growth: 1 }],
  ])('rejects a growing addition with %s', (_label, growth) => {
    expect(levelScalingSchema.safeParse({ stat: 'a', base: 10, ...growth }).success).toBe(false)
  })

  it('accepts a stepped stat that starts at zero', () => {
    expect(
      levelScalingSchema.safeParse({
        stat: 'a',
        base: 0,
        per_level_add_every_n_levels: 2,
        add_value: 1,
      }).success,
    ).toBe(true)
  })

  it.each([
    [{ base: 1.5 }, 'base: Invalid input: expected int, received number'],
    [{ base: -1 }, 'base: Too small: expected number to be >=0'],
    [{ first_add_level: 1 }, 'first_add_level: Too small: expected number to be >=2'],
    [{ add_value: 0.5 }, 'add_value: Invalid input: expected int, received number'],
    [{ add_value: 0 }, 'add_value: Too small: expected number to be >0'],
    [{ add_value: -1 }, 'add_value: Too small: expected number to be >0'],
  ])('rejects a stepped stat with %o, which is not a count', (override, expected) => {
    const scaling = { stat: 'a', base: 1, per_level_add_every_n_levels: 2, add_value: 1 }
    expect(issuesOf(steppedLevelScalingSchema, { ...scaling, ...override })).toEqual([expected])
  })
})

describe('parseBuildingRequirement', () => {
  it('splits the building id and level', () => {
    expect(parseBuildingRequirement('life_support:12')).toEqual({
      buildingId: 'life_support',
      level: 12,
    })
  })
})

describe('blueprintsConfigSchema', () => {
  it('rejects duplicate blueprint ids and repeated resources on one side', () => {
    const file = realFile('blueprints')
    setAt(file, ['blueprints', 1, 'id'], getAt(file, ['blueprints', 0, 'id']))
    setAt(file, ['blueprints', 3, 'inputs', 2], { resource_id: 'water', amount: 1 })
    expect(issuesOf(blueprintsConfigSchema, file)).toEqual([
      'blueprints[1].id: duplicate blueprint id "refine_metal_plates" (first defined at index 0)',
      'blueprints[3].inputs[2].resource_id: duplicate input resource id "water" (first defined at index 0)',
    ])
  })

  it('rejects a mode, empty outputs and a non-integer amount', () => {
    const file = realFile('blueprints')
    setAt(file, ['blueprints', 0, 'mode'], 'batch')
    setAt(file, ['blueprints', 0, 'outputs'], [])
    setAt(file, ['blueprints', 1, 'inputs', 0, 'amount'], 0.5)
    expect(issuesOf(blueprintsConfigSchema, file)).toEqual([
      'blueprints[0].outputs: must list at least one output',
      'blueprints[0]: Unrecognized key: "mode"',
      'blueprints[1].inputs[0].amount: Invalid input: expected int, received number',
    ])
  })

  it('requires the global rules', () => {
    const file = realFile('blueprints')
    deleteAt(file, ['global_rules', 'speed_scaling_stat'])
    deleteAt(file, ['global_rules', 'efficiency_scaling_stat'])
    deleteAt(file, ['global_rules', 'max_batch_cycles'])
    expect(issuesOf(blueprintsConfigSchema, file)).toEqual([
      'global_rules.speed_scaling_stat: Invalid input: expected string, received undefined',
      'global_rules.efficiency_scaling_stat: Invalid input: expected string, received undefined',
      'global_rules.max_batch_cycles: Invalid input: expected number, received undefined',
    ])
  })

  it('bounds the batch size by the factory_jobs integer columns', () => {
    const file = realFile('blueprints')
    setAt(file, ['global_rules', 'max_batch_cycles'], 2_147_483_648)
    expect(issuesOf(blueprintsConfigSchema, file)).toEqual([
      'global_rules.max_batch_cycles: Too big: expected number to be <=2147483647',
    ])
    setAt(file, ['global_rules', 'max_batch_cycles'], 0)
    expect(issuesOf(blueprintsConfigSchema, file)).toEqual([
      'global_rules.max_batch_cycles: Too small: expected number to be >0',
    ])
  })
})

describe('asteroidsConfigSchema', () => {
  it('rejects a composition that does not sum to 1', () => {
    const file = realFile('asteroids')
    setAt(file, ['asteroid_templates', 0, 'composition', 'metals'], 0.6)
    expect(issuesOf(asteroidsConfigSchema, file)).toEqual([
      'asteroid_templates[0].composition: fractions must sum to 1, got 1.05',
    ])
  })

  it('rejects an empty composition and a fraction above 1', () => {
    const file = realFile('asteroids')
    setAt(file, ['asteroid_templates', 0, 'composition'], {})
    setAt(file, ['asteroid_templates', 1, 'composition'], { water: 1.5 })
    expect(issuesOf(asteroidsConfigSchema, file)).toEqual([
      'asteroid_templates[0].composition: must name at least one resource',
      'asteroid_templates[1].composition.water: Too big: expected number to be <=1',
      'asteroid_templates[1].composition: fractions must sum to 1, got 1.5',
    ])
  })

  it('rejects duplicate template ids', () => {
    const file = realFile('asteroids')
    setAt(file, ['asteroid_templates', 1, 'id'], 'common_chondrite')
    expect(issuesOf(asteroidsConfigSchema, file)).toEqual([
      'asteroid_templates[1].id: duplicate template id "common_chondrite" (first defined at index 0)',
    ])
  })

  it('requires scan_rules with exactly its scan range stat', () => {
    const missing = realFile('asteroids')
    setAt(missing, ['scan_rules'], undefined)
    expect(issuesOf(asteroidsConfigSchema, missing)).toEqual([
      'scan_rules: Invalid input: expected object, received undefined',
    ])
    const extra = realFile('asteroids')
    setAt(extra, ['scan_rules', 'rare_chance_stat'], 'rare_asteroid_chance')
    expect(issuesOf(asteroidsConfigSchema, extra)).toEqual([
      'scan_rules: Unrecognized key: "rare_chance_stat"',
    ])
  })

  it('rejects a non-integer depletion and a zero spawn weight', () => {
    const file = realFile('asteroids')
    setAt(file, ['asteroid_templates', 0, 'depletion_units'], 10.5)
    setAt(file, ['asteroid_templates', 0, 'spawn_weight'], 0)
    expect(issuesOf(asteroidsConfigSchema, file)).toHaveLength(2)
  })
})

describe('hubsConfigSchema', () => {
  /** In the first hub. */
  const commodityPath = (commodityIndex: number, ...rest: PropertyKey[]): PropertyKey[] => [
    'hubs',
    0,
    'commodities',
    commodityIndex,
    ...rest,
  ]

  it('defines at least two hubs, one per operator, with different commodity lists', () => {
    const { hubs } = hubsConfigSchema.parse(realFile('hubs'))
    expect(new Set(hubs.map((hub) => hub.operator))).toEqual(new Set(['mars', 'moon']))
    const lists = hubs.map((hub) =>
      hub.commodities
        .map((commodity) => commodity.resource_id)
        .sort()
        .join(','),
    )
    expect(new Set(lists).size).toBe(hubs.length)
  })

  it('keeps the cost of buying every real whole max_stock below the bound', () => {
    const { defaults, hubs } = hubsConfigSchema.parse(realFile('hubs'))
    for (const hub of hubs) {
      for (const commodity of hub.commodities) {
        const cost = wholeMaxStockCost(resolveHubCommodityPricing(defaults, commodity))
        expect(cost, `${hub.id} ${commodity.resource_id}`).toBeLessThan(
          MAX_WHOLE_STOCK_COST_CREDITS,
        )
      }
    }
  })

  it('keeps every commodity of the first values bought by its hub', () => {
    const { hubs } = hubsConfigSchema.parse(realFile('hubs'))
    for (const hub of hubs) {
      for (const commodity of hub.commodities) {
        expect(commodity.hub_buys ?? true, `${hub.id} ${commodity.resource_id}`).toBe(true)
      }
    }
  })

  it('accepts hub_buys true or false, and treats an absent hub_buys as true', () => {
    for (const hubBuys of [true, false]) {
      const file = realFile('hubs')
      setAt(file, commodityPath(0, 'hub_buys'), hubBuys)
      const parsed = hubsConfigSchema.parse(file)
      expect(parsed.hubs[0]?.commodities[0]?.hub_buys).toBe(hubBuys)
    }
    const parsed = hubsConfigSchema.parse(realFile('hubs'))
    const commodity = parsed.hubs[0]?.commodities[0]
    expect(commodity?.hub_buys).toBeUndefined()
    expect(commodity && resolveHubCommodityPricing(parsed.defaults, commodity).hub_buys).toBe(true)
  })

  it('rejects a hub_buys that is not a boolean', () => {
    const file = realFile('hubs')
    setAt(file, commodityPath(0, 'hub_buys'), 'no')
    expect(issuesOf(hubsConfigSchema, file)).toEqual([
      'hubs[0].commodities[0].hub_buys: Invalid input: expected boolean, received string',
    ])
  })

  it('rejects duplicate hub ids and a commodity listed twice in one hub', () => {
    const file = realFile('hubs')
    setAt(file, ['hubs', 1, 'id'], getAt(file, ['hubs', 0, 'id']))
    setAt(file, commodityPath(1, 'resource_id'), getAt(file, commodityPath(0, 'resource_id')))
    expect(issuesOf(hubsConfigSchema, file)).toEqual([
      'hubs[0].commodities[1].resource_id: duplicate commodity "water" (first defined at index 0)',
      'hubs[1].id: duplicate hub id "ares_depot" (first defined at index 0)',
    ])
  })

  it('accepts the same commodity at two hubs', () => {
    const file = realFile('hubs')
    setAt(file, ['hubs', 1, 'commodities', 0, 'resource_id'], 'station_parts')
    expect(issuesOf(hubsConfigSchema, file)).toEqual([])
  })

  it('rejects an empty hub list and a hub without commodities', () => {
    expect(issuesOf(hubsConfigSchema, { ...realFile('hubs'), hubs: [] })).toEqual([
      'hubs: must define at least one hub',
    ])
    const file = realFile('hubs')
    setAt(file, ['hubs', 0, 'commodities'], [])
    expect(issuesOf(hubsConfigSchema, file)).toEqual([
      'hubs[0].commodities: must list at least one commodity',
    ])
  })

  it('rejects an unknown operator and a fractional position', () => {
    const file = realFile('hubs')
    setAt(file, ['hubs', 0, 'operator'], 'earth')
    setAt(file, ['hubs', 0, 'x'], 10.5)
    expect(issuesOf(hubsConfigSchema, file)).toEqual([
      'hubs[0].operator: Invalid option: expected one of "mars"|"moon"',
      'hubs[0].x: Invalid input: expected int, received number',
    ])
  })

  it.each(['target_stock', 'max_stock', 'base_price'])(
    'requires %s to be a positive integer',
    (key) => {
      for (const value of [0, -1, 1.5]) {
        const file = realFile('hubs')
        setAt(file, commodityPath(0, key), value)
        expect(issuesOf(hubsConfigSchema, file), String(value)).toContainEqual(
          expect.stringMatching(
            new RegExp(`^hubs\\[0\\]\\.commodities\\[0\\]\\.${key}: (Too small|Invalid input)`),
          ),
        )
      }
    },
  )

  it.each([
    ['equal to', 20_000],
    ['below', 19_999],
  ])('rejects a max_stock %s target_stock', (_label, maxStock) => {
    const file = realFile('hubs')
    setAt(file, commodityPath(0, 'target_stock'), 20_000)
    setAt(file, commodityPath(0, 'max_stock'), maxStock)
    expect(issuesOf(hubsConfigSchema, file)).toEqual([
      'hubs[0].commodities[0].max_stock: must be greater than target_stock',
    ])
  })

  it('accepts a max_stock one above target_stock', () => {
    const file = realFile('hubs')
    setAt(file, commodityPath(0, 'target_stock'), 20_000)
    setAt(file, commodityPath(0, 'max_stock'), 20_001)
    expect(issuesOf(hubsConfigSchema, file)).toEqual([])
  })

  it('rejects an elasticity that is not above zero, in a commodity and in the defaults', () => {
    const file = realFile('hubs')
    setAt(file, commodityPath(0, 'elasticity'), 0)
    setAt(file, ['defaults', 'elasticity'], -1)
    expect(issuesOf(hubsConfigSchema, file)).toEqual([
      'defaults.elasticity: Too small: expected number to be >0',
      'hubs[0].commodities[0].elasticity: Too small: expected number to be >0',
    ])
  })

  it.each([0, 1.99])('accepts a spread of %s', (spread) => {
    const file = realFile('hubs')
    setAt(file, commodityPath(0, 'spread'), spread)
    setAt(file, ['defaults', 'spread'], spread)
    expect(issuesOf(hubsConfigSchema, file)).toEqual([])
  })

  it.each([
    [-0.01, 'Too small: expected number to be >=0'],
    [2, 'must be below 2'],
  ])('rejects a spread of %s', (spread, message) => {
    const file = realFile('hubs')
    setAt(file, commodityPath(0, 'spread'), spread)
    setAt(file, ['defaults', 'spread'], spread)
    expect(issuesOf(hubsConfigSchema, file)).toEqual([
      `defaults.spread: ${message}`,
      `hubs[0].commodities[0].spread: ${message}`,
    ])
  })

  it('sets the commission floor of the balancing pass (P7-12): three percent', () => {
    expect(hubsConfigSchema.parse(realFile('hubs')).min_commission_rate).toBe(0.03)
  })

  it.each([0, 0.05, 0.999])('accepts a min_commission_rate of %s', (rate) => {
    const file = realFile('hubs')
    setAt(file, ['min_commission_rate'], rate)
    expect(issuesOf(hubsConfigSchema, file)).toEqual([])
  })

  it.each([
    [-0.01, 'Too small: expected number to be >=0'],
    [1, 'must be below 1'],
    [1.5, 'must be below 1'],
  ])('rejects a min_commission_rate of %s', (rate, message) => {
    const file = realFile('hubs')
    setAt(file, ['min_commission_rate'], rate)
    expect(issuesOf(hubsConfigSchema, file)).toEqual([`min_commission_rate: ${message}`])
  })

  it('sets a default price tolerance of one percent in the first values', () => {
    expect(hubsConfigSchema.parse(realFile('hubs')).default_price_tolerance_permille).toBe(10)
  })

  it.each([0, 10, 999])('accepts a default_price_tolerance_permille of %s', (permille) => {
    const file = realFile('hubs')
    setAt(file, ['default_price_tolerance_permille'], permille)
    expect(issuesOf(hubsConfigSchema, file)).toEqual([])
  })

  it.each([
    [-1, 'Too small: expected number to be >=0'],
    [1000, 'must be below 1000'],
    [2.5, 'Invalid input: expected int, received number'],
  ])('rejects a default_price_tolerance_permille of %s', (permille, message) => {
    const file = realFile('hubs')
    setAt(file, ['default_price_tolerance_permille'], permille)
    expect(issuesOf(hubsConfigSchema, file)).toEqual([
      `default_price_tolerance_permille: ${message}`,
    ])
  })

  it('requires min_commission_rate and the two Trade Dock stat names', () => {
    const file = realFile('hubs')
    deleteAt(file, ['min_commission_rate'])
    deleteAt(file, ['freighter_slot_stat'])
    setAt(file, ['commission_rate_stat'], 'Commission')
    expect(issuesOf(hubsConfigSchema, file)).toEqual([
      'min_commission_rate: Invalid input: expected number, received undefined',
      'freighter_slot_stat: Invalid input: expected string, received undefined',
      'commission_rate_stat: must be a lowercase snake_case id (a-z, 0-9, _)',
    ])
  })

  it('requires both defaults', () => {
    const file = realFile('hubs')
    deleteAt(file, ['defaults', 'spread'])
    expect(issuesOf(hubsConfigSchema, file)).toEqual([
      'defaults.spread: Invalid input: expected number, received undefined',
    ])
  })

  it('rejects a commodity whose whole max_stock costs 1e10 credits or more', () => {
    const file = realFile('hubs')
    // value(0, S_max) = (P0 * S0 / k) * (e - exp(1 - S_max / S0)), so this costs about 1.36e10.
    setAt(file, commodityPath(0, 'target_stock'), 1_000_000)
    setAt(file, commodityPath(0, 'max_stock'), 3_000_000)
    setAt(file, commodityPath(0, 'base_price'), 5_000)
    expect(issuesOf(hubsConfigSchema, file)).toEqual([
      'hubs[0].commodities[0]: buying the whole max_stock costs 1.356e+10 credits, which is not below 1e+10',
    ])
  })

  it('applies the cost bound to an elasticity so small that exp(k) rounds to 1', () => {
    // The cost tends to base_price * max_stock as k tends to zero: 5e6 * 3,000 = 1.5e10 credits.
    const file = realFile('hubs')
    setAt(file, commodityPath(0, 'target_stock'), 1_000)
    setAt(file, commodityPath(0, 'max_stock'), 3_000)
    setAt(file, commodityPath(0, 'base_price'), 5_000_000)
    setAt(file, commodityPath(0, 'elasticity'), 1e-20)
    setAt(file, commodityPath(0, 'spread'), 0)
    expect(issuesOf(hubsConfigSchema, file)).toEqual([
      'hubs[0].commodities[0]: buying the whole max_stock costs 1.500e+10 credits, which is not below 1e+10',
    ])
  })

  it('rejects parameters whose cost overflows', () => {
    const file = realFile('hubs')
    setAt(file, commodityPath(0, 'elasticity'), 1e-320)
    expect(issuesOf(hubsConfigSchema, file)).toHaveLength(1)
    setAt(file, commodityPath(0, 'elasticity'), 1_000)
    expect(issuesOf(hubsConfigSchema, file)).toHaveLength(1)
  })

  it('applies the default spread in the cost bound unless the commodity gives its own', () => {
    // About 9.8e9 credits at spread 0, and 1.03e10 at the real default spread of 0.1.
    const file = realFile('hubs')
    setAt(file, commodityPath(0, 'target_stock'), 1_000_000)
    setAt(file, commodityPath(0, 'max_stock'), 3_000_000)
    setAt(file, commodityPath(0, 'base_price'), 3_800)
    expect(issuesOf(hubsConfigSchema, file)).toHaveLength(1)
    setAt(file, commodityPath(0, 'spread'), 0)
    expect(issuesOf(hubsConfigSchema, file)).toEqual([])
  })
})

describe('resolveHubCommodityPricing', () => {
  const defaults = { elasticity: 1, spread: 0.1 }
  const stocks = { resource_id: 'water', target_stock: 10, max_stock: 20, base_price: 100 }

  it('takes elasticity and spread from the defaults when the commodity gives none', () => {
    expect(resolveHubCommodityPricing(defaults, stocks)).toEqual({
      target_stock: 10,
      max_stock: 20,
      base_price: 100,
      elasticity: 1,
      spread: 0.1,
      hub_buys: true,
    })
  })

  it('prefers the values of the commodity, zero and false included', () => {
    expect(
      resolveHubCommodityPricing(defaults, {
        ...stocks,
        elasticity: 0.5,
        spread: 0,
        hub_buys: false,
      }),
    ).toMatchObject({ elasticity: 0.5, spread: 0, hub_buys: false })
    expect(resolveHubCommodityPricing(defaults, { ...stocks, hub_buys: true })).toMatchObject({
      hub_buys: true,
    })
  })
})

describe('wholeMaxStockCost', () => {
  it('matches value(0, S_max) of ADR-0009 times the ask factor', () => {
    // P0 = 100, S0 = 10,000, k = 1, spread = 0.1, S_max = 20,000 (the ADR's example):
    // value(0, 20,000) = 1e6 * (e - 1/e) = 2,350,402.387...
    const pricing: HubCommodityPricing = {
      target_stock: 10_000,
      max_stock: 20_000,
      base_price: 100,
      elasticity: 1,
      spread: 0.1,
      hub_buys: true,
    }
    expect(wholeMaxStockCost(pricing)).toBeCloseTo(1.05 * 2_350_402.3872876, 4)
    expect(wholeMaxStockCost({ ...pricing, spread: 0 })).toBeCloseTo(2_350_402.3872876, 4)
  })

  it('tends to base_price * max_stock as the elasticity tends to zero', () => {
    const pricing: HubCommodityPricing = {
      target_stock: 1_000,
      max_stock: 3_000,
      base_price: 200,
      elasticity: 1e-20,
      spread: 0,
      hub_buys: true,
    }
    expect(wholeMaxStockCost(pricing)).toBeCloseTo(600_000, 6)
  })

  it('is infinite when the evaluation overflows, so the bound still rejects it', () => {
    const cost = wholeMaxStockCost({
      target_stock: 1,
      max_stock: 2,
      base_price: 1,
      elasticity: 1_000,
      spread: 0,
      hub_buys: true,
    })
    expect(cost).toBe(Infinity)
    expect(cost < MAX_WHOLE_STOCK_COST_CREDITS).toBe(false)
  })
})

describe('mapConfigSchema', () => {
  it('rejects empty world bounds', () => {
    const file = realFile('map')
    setAt(file, ['world_bounds', 'max_x'], getAt(file, ['world_bounds', 'min_x']))
    setAt(file, ['world_bounds', 'max_y'], -5)
    expect(issuesOf(mapConfigSchema, file)).toEqual([
      'world_bounds.max_x: must be greater than min_x',
      'world_bounds.max_y: must be greater than min_y',
    ])
  })

  it('requires the asteroid target instead of defaulting it', () => {
    const file = realFile('map')
    deleteAt(file, ['asteroid_spawn_rules', 'target_non_depleted_asteroids'])
    expect(issuesOf(mapConfigSchema, file)).toEqual([
      'asteroid_spawn_rules.target_non_depleted_asteroids: Invalid input: expected number, received undefined',
    ])
  })

  it('requires a belt seed, a whole positive top-up interval and the whole station scan guarantee', () => {
    const file = realFile('map')
    setAt(file, ['asteroid_spawn_rules', 'seed'], '')
    setAt(file, ['asteroid_spawn_rules', 'top_up_interval_sec'], 0.5)
    deleteAt(file, ['asteroid_spawn_rules', 'station_scan_guarantee', 'enabled'])
    setAt(file, ['asteroid_spawn_rules', 'station_scan_guarantee', 'min_asteroids'], 0)
    expect(issuesOf(mapConfigSchema, file)).toEqual([
      'asteroid_spawn_rules.seed: must not be empty',
      'asteroid_spawn_rules.top_up_interval_sec: Invalid input: expected int, received number',
      'asteroid_spawn_rules.station_scan_guarantee.enabled: Invalid input: expected boolean, received undefined',
      'asteroid_spawn_rules.station_scan_guarantee.min_asteroids: Too small: expected number to be >0',
    ])
  })

  it('requires at least as many asteroids at the creation of a station as later', () => {
    const file = realFile('map')
    const guarantee = ['asteroid_spawn_rules', 'station_scan_guarantee']
    setAt(file, [...guarantee, 'min_asteroids'], 3)
    setAt(file, [...guarantee, 'min_asteroids_at_creation'], 2)
    expect(issuesOf(mapConfigSchema, file)).toEqual([
      'asteroid_spawn_rules.station_scan_guarantee.min_asteroids_at_creation: must be at least min_asteroids',
    ])
  })

  it('requires a drift speed range that is not negative or reversed', () => {
    const range = ['asteroid_spawn_rules', 'drift_speed_units_per_hour']
    const reversed = realFile('map')
    setAt(reversed, range, { min: 60, max: 20 })
    expect(issuesOf(mapConfigSchema, reversed)).toEqual([
      'asteroid_spawn_rules.drift_speed_units_per_hour.max: must be at least min',
    ])
    const negative = realFile('map')
    setAt(negative, range, { min: -1, max: 20 })
    expect(issuesOf(mapConfigSchema, negative)).toEqual([
      'asteroid_spawn_rules.drift_speed_units_per_hour.min: Too small: expected number to be >=0',
    ])
    const still = realFile('map')
    setAt(still, range, { min: 0, max: 0 })
    expect(issuesOf(mapConfigSchema, still)).toEqual([])
  })

  it('refuses the removed spawn_once key', () => {
    const file = realFile('map')
    setAt(file, ['asteroid_spawn_rules', 'spawn_once'], true)
    expect(issuesOf(mapConfigSchema, file)).toEqual([
      'asteroid_spawn_rules: Unrecognized key: "spawn_once"',
    ])
  })

  it('rejects unsupported modes and negative distances', () => {
    const file = realFile('map')
    setAt(file, ['coordinate_system'], 'polar')
    setAt(file, ['station_spawn_rules', 'mode'], 'grid')
    setAt(file, ['station_spawn_rules', 'min_border_distance'], -1)
    setAt(file, ['spawn_constraints', 'min_asteroid_separation'], -1)
    expect(issuesOf(mapConfigSchema, file)).toHaveLength(4)
  })

  it('requires a whole number of days above zero before a station is hidden', () => {
    for (const days of [0, 1.5]) {
      const file = realFile('map')
      setAt(file, ['inactive_stations', 'hide_after_days'], days)
      expect(issuesOf(mapConfigSchema, file)).toHaveLength(1)
    }
  })

  it('requires a hub distance of at least zero', () => {
    const missing = realFile('map')
    deleteAt(missing, ['spawn_constraints', 'min_hub_distance'])
    expect(issuesOf(mapConfigSchema, missing)).toEqual([
      'spawn_constraints.min_hub_distance: Invalid input: expected number, received undefined',
    ])

    const negative = realFile('map')
    setAt(negative, ['spawn_constraints', 'min_hub_distance'], -1)
    expect(issuesOf(mapConfigSchema, negative)).toEqual([
      'spawn_constraints.min_hub_distance: Too small: expected number to be >=0',
    ])
  })
})

describe('newStationConfigSchema', () => {
  it('rejects negative or fractional amounts', () => {
    const file = realFile('newStation')
    setAt(file, ['startup_resources', 2, 'amount'], -1)
    setAt(file, ['startup_resources', 3, 'amount'], 1.5)
    expect(issuesOf(newStationConfigSchema, file)).toEqual([
      'startup_resources[2].amount: Too small: expected number to be >=0',
      'startup_resources[3].amount: Invalid input: expected int, received number',
    ])
  })

  it('rejects a resource listed twice', () => {
    const file = realFile('newStation')
    setAt(file, ['startup_resources', 1, 'resource_key'], 'water')
    expect(issuesOf(newStationConfigSchema, file)).toEqual([
      'startup_resources[1].resource_key: duplicate resource key "water" (first defined at index 0)',
    ])
  })

  it('accepts no startup building, an empty starting inventory and no starting credits', () => {
    expect(
      issuesOf(newStationConfigSchema, {
        startup_buildings: [],
        startup_resources: [],
        starting_credits: 0,
      }),
    ).toEqual([])
  })

  it('rejects a startup building listed twice or two in one slot', () => {
    const file = realFile('newStation')
    setAt(file, ['startup_buildings', 1, 'building_id'], 'fusion_reactor')
    setAt(file, ['startup_buildings', 3, 'slot_index'], 3)
    expect(issuesOf(newStationConfigSchema, file)).toEqual([
      'startup_buildings[1].building_id: duplicate building id "fusion_reactor" (first defined at index 0)',
      'startup_buildings[3].slot_index: duplicate slot index "3" (first defined at index 2)',
    ])
  })

  it('requires a whole slot index and level of at least 1 for a startup building', () => {
    const file = realFile('newStation')
    setAt(file, ['startup_buildings', 0, 'slot_index'], 0)
    setAt(file, ['startup_buildings', 1, 'level'], 0)
    setAt(file, ['startup_buildings', 2, 'level'], 1.5)
    expect(issuesOf(newStationConfigSchema, file)).toEqual([
      'startup_buildings[0].slot_index: Too small: expected number to be >0',
      'startup_buildings[1].level: Too small: expected number to be >0',
      'startup_buildings[2].level: Invalid input: expected int, received number',
    ])
  })

  it('requires the startup buildings', () => {
    const missing = realFile('newStation')
    delete (missing as Record<string, unknown>).startup_buildings
    expect(issuesOf(newStationConfigSchema, missing)).toEqual([
      'startup_buildings: Invalid input: expected array, received undefined',
    ])
  })

  it('requires starting credits as a whole number of at least zero', () => {
    const missing = realFile('newStation')
    delete (missing as Record<string, unknown>).starting_credits
    expect(issuesOf(newStationConfigSchema, missing)).toEqual([
      'starting_credits: Invalid input: expected number, received undefined',
    ])

    const negative = realFile('newStation')
    setAt(negative, ['starting_credits'], -1)
    const fractional = realFile('newStation')
    setAt(fractional, ['starting_credits'], 0.5)
    expect(issuesOf(newStationConfigSchema, negative)).toEqual([
      'starting_credits: Too small: expected number to be >=0',
    ])
    expect(issuesOf(newStationConfigSchema, fractional)).toEqual([
      'starting_credits: Invalid input: expected int, received number',
    ])
  })
})

describe.each([
  {
    name: 'gameAssetsConfigSchema',
    schema: gameAssetsConfigSchema,
    key: 'gameAssets',
    list: 'game_assets',
  },
  {
    name: 'pageAssetsConfigSchema',
    schema: pageAssetsConfigSchema,
    key: 'pageAssets',
    list: 'page_assets',
  },
] as const)('$name', ({ schema, key, list }) => {
  it('rejects duplicate ids and output paths', () => {
    const file = realFile(key)
    const firstId = String(getAt(file, [list, 0, 'id']))
    const firstPath = String(getAt(file, [list, 0, 'output_path']))
    setAt(file, [list, 1, 'id'], firstId)
    setAt(file, [list, 1, 'output_path'], firstPath)
    expect(issuesOf(schema, file)).toEqual([
      `${list}[1].id: duplicate asset id "${firstId}" (first defined at index 0)`,
      `${list}[1].output_path: duplicate output path "${firstPath}" (first defined at index 0)`,
    ])
  })

  it('rejects a bad size, a non-PNG path and a path that leaves the repository', () => {
    const file = realFile(key)
    setAt(file, [list, 0, 'size'], '1024')
    setAt(file, [list, 0, 'output_path'], 'apps/web/icon.jpg')
    setAt(file, [list, 1, 'output_path'], 'apps/../../outside.png')
    expect(issuesOf(schema, file)).toEqual([
      `${list}[0].output_path: must be a relative POSIX path to a .png file`,
      `${list}[0].size: must have the form "<width>x<height>", such as "1024x1024"`,
      `${list}[1].output_path: must not contain ".." segments`,
    ])
  })

  it('rejects an unknown background mode', () => {
    const file = realFile(key)
    setAt(file, [list, 0, 'output_background'], 'white')
    expect(issuesOf(schema, file)).toEqual([
      `${list}[0].output_background: Invalid option: expected one of "transparent"|"opaque"`,
    ])
  })
})
