import { describe, expect, it } from 'vitest'
import { parseGameCatalog, safeParseGameCatalog } from './catalog.js'
import { GAME_CONFIG_FILES, GAME_CONFIG_KEYS } from './files.js'
import { formatIssue, GameConfigError } from './issues.js'
import { startupResourcesExist } from './rules/new-station.js'
import { deleteAt, readRealRawConfig, setAt } from './test-support/fixtures.js'

describe('parseGameCatalog', () => {
  it('builds the catalog from the real config', () => {
    const catalog = parseGameCatalog(readRealRawConfig())

    expect([...catalog.resourcesById.keys()]).toContain('metal_plates')
    expect(catalog.resourcesById.size).toBe(catalog.config.resources.resources.length)
    expect(
      catalog.buildingsById.get('mining_docks')?.operational_rules?.rig?.mining_speed_units_per_min,
    ).toBe(60)
    expect(catalog.blueprintsById.get('assemble_rig_kits')?.building_id).toBe('assembler')
    expect(catalog.asteroidTemplatesById.get('icy_rare')?.composition.water).toBe(0.65)
    expect(catalog.config.map.world_bounds.max_x).toBe(10_000)
    expect(catalog.hubsById.size).toBe(catalog.config.hubs.hubs.length)
    expect(catalog.hubsById.get('tranquility_relay')?.operator).toBe('moon')
    expect(catalog.config.newStation.startup_resources[0]).toEqual({
      resource_key: 'water',
      amount: 200,
    })
    expect(catalog.config.newStation.startup_buildings[0]).toEqual({
      building_id: 'fusion_reactor',
      slot_index: 1,
      level: 1,
    })
  })

  it('keeps every field of the files, including ones the game does not use yet', () => {
    const raw = readRealRawConfig()
    const catalog = parseGameCatalog(readRealRawConfig())
    for (const key of GAME_CONFIG_KEYS) {
      expect(catalog.config[key], GAME_CONFIG_FILES[key].fileName).toEqual(raw[key])
    }
  })

  it('returns a deeply frozen catalog', () => {
    const catalog = parseGameCatalog(readRealRawConfig())
    expect(Object.isFrozen(catalog)).toBe(true)
    expect(Object.isFrozen(catalog.config.buildings.buildings[0]?.base_build_cost)).toBe(true)
    expect(() => {
      ;(catalog.config.map.world_bounds as { max_x: number }).max_x = 1
    }).toThrow(TypeError)
  })

  it('returns id indexes that cannot be changed at run time', () => {
    const catalog = parseGameCatalog(readRealRawConfig())
    const index = catalog.buildingsById as unknown as Partial<Map<string, unknown>>
    expect(index.set).toBeUndefined()
    expect(index.delete).toBeUndefined()
    expect(index.clear).toBeUndefined()
    expect(Map.prototype.set.bind(index)).toThrow(TypeError)
    expect(Object.isFrozen(catalog.buildingsById)).toBe(true)

    const ids = catalog.config.buildings.buildings.map((building) => building.id)
    expect([...catalog.buildingsById.keys()]).toEqual(ids)
    expect(new Map(catalog.buildingsById).size).toBe(ids.length)
    catalog.buildingsById.forEach((building, id, map) => {
      expect(building.id).toBe(id)
      expect(map).toBe(catalog.buildingsById)
    })
  })

  it('reports schema issues from every invalid file at once', () => {
    const raw = readRealRawConfig()
    setAt(raw.map, ['world_bounds', 'max_x'], -1)
    deleteAt(raw.resources, ['resources', 0, 'name'])
    setAt(raw.buildings, ['buildings', 0, 'level_scaling', 0], { stat: 'x', base: 1 })

    let error: unknown
    try {
      parseGameCatalog(raw)
    } catch (caught) {
      error = caught
    }
    expect(error).toBeInstanceOf(GameConfigError)
    const issues = (error as GameConfigError).issues.map(formatIssue)
    expect(issues).toHaveLength(3)
    expect(issues).toContain(
      'resources.json at resources[0].name: Invalid input: expected string, received undefined',
    )
    expect(issues).toContain('map.json at world_bounds.max_x: must be greater than min_x')
    expect(issues.find((issue) => issue.startsWith('buildings.json'))).toMatch(
      /^buildings\.json at buildings\[0\]\.level_scaling\[0\]: matches none of the 3 allowed forms: \(form 1\) per_level_multiplier: .* \(form 2\) per_level_add: .* \(form 3\) per_level_add_every_n_levels: /,
    )
    expect((error as Error).message).toMatch(/^Invalid game config \(3 issues\):\n {2}- /)
  })

  it('skips reference rules while a schema fails', () => {
    const raw = readRealRawConfig()
    setAt(raw.newStation, ['startup_resources', 0, 'resource_key'], 'gold')
    setAt(raw.map, ['coordinate_system'], 'polar')

    const result = safeParseGameCatalog(raw)
    expect(result.success).toBe(false)
    expect(result.success ? [] : result.issues.map((issue) => issue.file)).toEqual(['map.json'])
  })

  it('reports reference issues once every schema passes', () => {
    const raw = readRealRawConfig()
    setAt(raw.newStation, ['startup_resources', 0, 'resource_key'], 'gold')

    const result = safeParseGameCatalog(raw)
    expect(result.success ? [] : result.issues.map(formatIssue)).toEqual([
      expect.stringMatching(
        /^new-station\.json at startup_resources\[0\]\.resource_key: unknown resource "gold"/,
      ),
    ])
  })

  it('accepts a custom rule list', () => {
    const raw = readRealRawConfig()
    setAt(raw.newStation, ['startup_resources', 0, 'resource_key'], 'gold')

    expect(safeParseGameCatalog(raw, { rules: [] }).success).toBe(true)
    expect(safeParseGameCatalog(raw, { rules: [startupResourcesExist] }).success).toBe(false)
  })
})
