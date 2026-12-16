import { catalogResponseSchema } from '@beltwork/contracts'
import { describe, expect, it } from 'vitest'
import { testGameCatalog } from '../test/testGameConfig.js'
import { toCatalogResponse } from './catalog.service.js'

describe('toCatalogResponse', () => {
  const response = toCatalogResponse(testGameCatalog)
  const { config } = testGameCatalog

  it('builds a body that parses with the contract schema', () => {
    expect(catalogResponseSchema.parse(response)).toEqual(response)
  })

  it('lists every resource, building and blueprint of the config, in config order', () => {
    expect(response.resources.map(({ id }) => id)).toEqual(
      config.resources.resources.map(({ id }) => id),
    )
    expect(response.buildings.map(({ id }) => id)).toEqual(
      config.buildings.buildings.map(({ id }) => id),
    )
    expect(response.blueprints.map(({ id }) => id)).toEqual(
      config.blueprints.blueprints.map(({ id }) => id),
    )
  })

  it('copies names, icons and descriptions from the config', () => {
    for (const resource of response.resources) {
      const source = testGameCatalog.resourcesById.get(resource.id)
      expect(resource).toEqual({
        id: source?.id,
        name: source?.name,
        icon: source?.icon,
        tags: source?.tags,
      })
    }

    for (const building of response.buildings) {
      const source = testGameCatalog.buildingsById.get(building.id)
      expect(building).toEqual({
        id: source?.id,
        name: source?.name,
        icon: source?.icon,
        description: source?.description,
        max_level: source?.max_level,
        enabled: source?.enabled,
      })
    }
  })

  it('gives each blueprint its recipe, building and minimum level, and no mode', () => {
    for (const blueprint of response.blueprints) {
      const source = testGameCatalog.blueprintsById.get(blueprint.id)
      expect(blueprint).toEqual({
        id: source?.id,
        name: source?.name,
        icon: source?.icon,
        description: source?.description,
        building_id: source?.building_id,
        min_building_level: source?.unlock_prereqs.building_level_min,
        inputs: source?.inputs,
        outputs: source?.outputs,
        base_duration_sec: source?.base_duration_sec,
      })
      expect(blueprint).not.toHaveProperty('mode')
    }
  })

  it('gives the default price tolerance of a trade line from hubs.json', () => {
    expect(response.default_price_tolerance_permille).toBe(
      config.hubs.default_price_tolerance_permille,
    )
  })

  it('gives the largest batch of a production order from global_rules.max_batch_cycles', () => {
    expect(response.max_batch_cycles).toBe(config.blueprints.global_rules.max_batch_cycles)
  })
})
