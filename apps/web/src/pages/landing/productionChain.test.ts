import { describe, expect, it } from 'vitest'
import blueprintsConfig from '../../../../../gameconfig/blueprints.json'
import resourcesConfig from '../../../../../gameconfig/resources.json'
import { goodsNeededFor, productionChain } from './productionChain'

const goods = productionChain.flatMap((step) => step.goods)

describe('the production chain of the landing page', () => {
  it('shows every resource of the game config with its name and icon', () => {
    const byId = (a: { id: string }, b: { id: string }) => a.id.localeCompare(b.id)
    expect(goods.map(({ id, name, icon }) => ({ id, name, icon })).sort(byId)).toEqual(
      resourcesConfig.resources.map(({ id, name, icon }) => ({ id, name, icon })).sort(byId),
    )
  })

  it('makes every good from the inputs of one of its blueprints', () => {
    for (const good of goods.filter((candidate) => candidate.inputs.length > 0)) {
      const recipes = blueprintsConfig.blueprints
        .filter((blueprint) => blueprint.outputs.some((line) => line.resource_id === good.id))
        .map((blueprint) => blueprint.inputs.map((line) => line.resource_id).sort())
      expect(recipes).toContainEqual([...good.inputs].sort())
    }
  })

  it('follows a good down to the ore', () => {
    expect([...goodsNeededFor('coolant_cells')].sort()).toEqual([
      'coolant_cells',
      'metals',
      'water',
    ])
    expect(goodsNeededFor('rig_kits')).toContain('carbon_materials')
    expect(goodsNeededFor('rig_kits')).not.toContain('water')
  })
})
