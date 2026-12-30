import { describe, expect, it } from 'vitest'
import { goodsGained } from './goodsGained'

describe('goodsGained', () => {
  it('lists what grew, the largest gains first, and at most three kinds', () => {
    const previous = [
      { resourceKey: 'water', amount: 10 },
      { resourceKey: 'metals', amount: 50 },
      { resourceKey: 'carbon_materials', amount: 5 },
    ]
    const next = [
      { resourceKey: 'water', amount: 4 },
      { resourceKey: 'metals', amount: 60 },
      { resourceKey: 'carbon_materials', amount: 5 },
      { resourceKey: 'conductors', amount: 25 },
      { resourceKey: 'metal_plates', amount: 1 },
      { resourceKey: 'wire_spools', amount: 3 },
    ]
    expect(goodsGained(previous, next)).toEqual([
      { resourceKey: 'conductors', amount: 25 },
      { resourceKey: 'metals', amount: 10 },
      { resourceKey: 'wire_spools', amount: 3 },
    ])
  })
})
