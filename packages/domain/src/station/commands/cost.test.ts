import { describe, expect, it } from 'vitest'
import { expectDomainError } from '../../test-support/expect-domain-error.js'
import { quantityMap } from '../../test-support/quantity-map.js'
import { debitCost, refundCost, resourceShortfall } from './cost.js'

describe('resourceShortfall', () => {
  it('lists the missing units in cost order and counts a resource without a row as 0', () => {
    expect(
      resourceShortfall(quantityMap([['metals', 50]]), { metals: 80, conductors: 30, water: 0 }),
    ).toEqual({ metals: 30, conductors: 30 })
  })

  it('is empty when the inventory pays the cost', () => {
    expect(resourceShortfall(quantityMap([['metals', 80]]), { metals: 80 })).toEqual({})
  })
})

describe('debitCost', () => {
  it('takes each line of the cost, keeps a row that falls to zero and leaves other rows', () => {
    const inventory = quantityMap([
      ['metals', 100],
      ['conductors', 30],
      ['water', 7],
    ])

    expect(debitCost(inventory, { metals: 78, conductors: 30 })).toEqual(
      quantityMap([
        ['metals', 22],
        ['conductors', 0],
        ['water', 7],
      ]),
    )
    expect(inventory.get('metals')).toBe(100)
  })

  it('adds no row for a cost line of zero units', () => {
    expect(debitCost(quantityMap([['metals', 5]]), { metals: 5, water: 0 })).toEqual(
      quantityMap([['metals', 0]]),
    )
  })

  it('throws invalid_quantity for a cost the inventory cannot pay', () => {
    expectDomainError(
      () => debitCost(quantityMap([['metals', 5]]), { metals: 6 }),
      'invalid_quantity',
    )
    expectDomainError(() => debitCost(quantityMap([]), { water: 1 }), 'invalid_quantity')
  })
})

describe('refundCost', () => {
  it('adds each line of the cost, adds a row for a resource without one and leaves other rows', () => {
    const inventory = quantityMap([
      ['metals', 22],
      ['water', 7],
    ])

    expect(refundCost(inventory, { metals: 78, carbon_materials: 39 })).toEqual(
      quantityMap([
        ['metals', 100],
        ['water', 7],
        ['carbon_materials', 39],
      ]),
    )
    expect(inventory.get('metals')).toBe(22)
  })

  it('adds no row for a cost line of zero units', () => {
    expect(refundCost(quantityMap([]), { water: 0 })).toEqual(quantityMap([]))
  })

  it('undoes a debit', () => {
    const inventory = quantityMap([
      ['metals', 100],
      ['conductors', 30],
    ])
    const cost = { metals: 78, conductors: 30, water: 0 }

    expect(refundCost(debitCost(inventory, cost), cost)).toEqual(inventory)
  })

  it('throws invalid_quantity for a sum above the safe integer range', () => {
    expectDomainError(
      () => refundCost(quantityMap([['metals', Number.MAX_SAFE_INTEGER]]), { metals: 1 }),
      'invalid_quantity',
    )
  })
})
