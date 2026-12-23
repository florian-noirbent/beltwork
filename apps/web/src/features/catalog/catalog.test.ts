import { describe, expect, it } from 'vitest'
import { buildCatalogResponse } from '../../test/fixtures/apiResponses'
import { iconFallbackPaths } from '../station/iconPaths'
import { createCatalog } from './catalog'

describe('createCatalog', () => {
  const catalog = createCatalog(buildCatalogResponse())

  it('keeps every entry, in the order of the response', () => {
    const response = buildCatalogResponse()
    expect(catalog.resources.all.map(({ id }) => id)).toEqual(
      response.resources.map(({ id }) => id),
    )
    expect(catalog.buildings.all.map(({ id }) => id)).toEqual(
      response.buildings.map(({ id }) => id),
    )
    expect(catalog.blueprints.all.map(({ id }) => id)).toEqual(
      response.blueprints.map(({ id }) => id),
    )
  })

  it('maps each kind of entry to its view model, with the icon path of its family', () => {
    expect(catalog.resources.get('water')).toEqual({
      id: 'water',
      name: 'Water Ice',
      iconPath: '/img/icons/ressources/res_water.webp',
      tags: ['raw'],
    })
    expect(catalog.buildings.get('scanner_survey')).toEqual({
      id: 'scanner_survey',
      name: 'Survey Array',
      icon: 'bld_scanner_survey',
      iconPath: '/img/icons/buildings/bld_scanner_survey.webp',
      description: 'Scans asteroids.',
      maxLevel: 10,
      enabled: true,
    })
    expect(catalog.blueprints.get('refine_metal_plates')).toEqual({
      id: 'refine_metal_plates',
      name: 'Metal Plating',
      iconPath: '/img/icons/blueprints/bp_refine_metal_plates.webp',
      description: 'Presses metals into plates.',
      buildingId: 'refinery',
      minBuildingLevel: 1,
      inputs: [{ resourceId: 'metals', amount: 4 }],
      outputs: [{ resourceId: 'metal_plates', amount: 1 }],
      baseDurationSec: 30,
    })
  })

  it('keeps the largest batch of a production order', () => {
    expect(catalog.maxBatchCycles).toBe(buildCatalogResponse().max_batch_cycles)
    expect(createCatalog(buildCatalogResponse({ max_batch_cycles: 7 })).maxBatchCycles).toBe(7)
  })

  it('keeps the default price tolerance of a trade line', () => {
    expect(catalog.defaultPriceTolerancePermille).toBe(20)
    expect(
      createCatalog(buildCatalogResponse({ default_price_tolerance_permille: 0 }))
        .defaultPriceTolerancePermille,
    ).toBe(0)
  })

  it('uses the icon id of the config, not one derived from the entry id', () => {
    // `carbon_materials` uses the icon `res_carbon`.
    expect(catalog.resources.iconPath('carbon_materials')).toBe(
      '/img/icons/ressources/res_carbon.webp',
    )
  })

  it('looks names and icons up by id', () => {
    expect(catalog.resources.name('metal_plates')).toBe('Metal Plates')
    expect(catalog.buildings.name('refinery')).toBe('Refinery')
    expect(catalog.buildings.iconPath('refinery')).toBe('/img/icons/buildings/bld_refinery.webp')
    expect(catalog.blueprints.name('refine_metal_plates')).toBe('Metal Plating')
  })

  it('shows an id the catalog does not list as itself, with the fallback icon of its family', () => {
    expect(catalog.resources.get('unobtainium')).toBeUndefined()
    expect(catalog.resources.name('unobtainium')).toBe('unobtainium')
    expect(catalog.resources.iconPath('unobtainium')).toBe(iconFallbackPaths.resource)
    expect(catalog.buildings.name('shipyard')).toBe('shipyard')
    expect(catalog.buildings.iconPath('shipyard')).toBe(iconFallbackPaths.building)
    expect(catalog.blueprints.iconPath('assemble_ships')).toBe(iconFallbackPaths.blueprint)
  })

  it('builds an empty catalog from an empty response', () => {
    const empty = createCatalog({
      resources: [],
      buildings: [],
      blueprints: [],
      max_batch_cycles: 1,
      default_price_tolerance_permille: 0,
    })
    expect(empty.resources.all).toEqual([])
    expect(empty.buildings.name('storage')).toBe('storage')
  })
})
