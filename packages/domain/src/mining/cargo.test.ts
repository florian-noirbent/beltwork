import * as fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { allocateResourceBreakdown } from './cargo.js'

describe('allocateResourceBreakdown', () => {
  it('splits a quantity by the composition ratios', () => {
    expect(allocateResourceBreakdown(100, { iron_ore: 0.7, water_ice: 0.3 })).toEqual(
      new Map([
        ['iron_ore', 70],
        ['water_ice', 30],
      ]),
    )
  })

  it('gives the left-over units to the largest remainders, ties by resource key', () => {
    // Exact shares: 3.33.. each. One unit is left and the tie goes to the first key.
    expect(allocateResourceBreakdown(10, { c: 1, b: 1, a: 1 })).toEqual(
      new Map([
        ['a', 4],
        ['b', 3],
        ['c', 3],
      ]),
    )
    // Code unit order, not locale order: "B" sorts before "a", and "_" before "s".
    expect(allocateResourceBreakdown(1, { a: 1, B: 1 })).toEqual(new Map([['B', 1]]))
    expect(allocateResourceBreakdown(1, { ironstone: 1, iron_ore: 1 })).toEqual(
      new Map([['iron_ore', 1]]),
    )
    // Exact shares: 2.8 and 4.2. The larger remainder (0.8) gets the unit.
    expect(allocateResourceBreakdown(7, { x: 0.4, y: 0.6 })).toEqual(
      new Map([
        ['x', 3],
        ['y', 4],
      ]),
    )
  })

  it('ignores ratios of zero or less and leaves out resources that get nothing', () => {
    expect(allocateResourceBreakdown(1, { a: 0.9, b: 0.1, c: 0, d: -1 })).toEqual(
      new Map([['a', 1]]),
    )
  })

  it('returns an empty map for no quantity or no positive ratio', () => {
    expect(allocateResourceBreakdown(0, { a: 1 })).toEqual(new Map())
    expect(allocateResourceBreakdown(-3, { a: 1 })).toEqual(new Map())
    expect(allocateResourceBreakdown(10, {})).toEqual(new Map())
    expect(allocateResourceBreakdown(10, { a: 0 })).toEqual(new Map())
  })

  const compositionArbitrary = fc.dictionary(
    fc.string({ minLength: 1, maxLength: 8 }),
    fc.double({ min: 0, max: 10, noNaN: true }),
    { minKeys: 1, maxKeys: 8 },
  )

  it('always allocates exactly the quantity, in whole units, close to each exact share', async () => {
    await fc.assert(
      fc.property(
        fc.integer({ min: 1, max: 1_000_000 }),
        compositionArbitrary.filter((composition) =>
          Object.values(composition).some((ratio) => ratio > 0),
        ),
        (quantity, composition) => {
          const allocation = allocateResourceBreakdown(quantity, composition)
          const total = Object.values(composition)
            .filter((ratio) => ratio > 0)
            .reduce((sum, ratio) => sum + ratio, 0)

          expect([...allocation.values()].reduce((sum, units) => sum + units, 0)).toBe(quantity)
          for (const [resourceKey, units] of allocation) {
            const ratio = composition[resourceKey] ?? 0
            expect(ratio).toBeGreaterThan(0)
            expect(Number.isInteger(units)).toBe(true)
            expect(units).toBeGreaterThan(0)
            expect(Math.abs(units - (quantity * ratio) / total)).toBeLessThan(1 + 1e-9)
          }
        },
      ),
    )
  })

  it('does not depend on the order of the composition entries', async () => {
    await fc.assert(
      fc.property(
        fc.integer({ min: 1, max: 10_000 }),
        compositionArbitrary,
        (quantity, composition) => {
          const reversed = Object.fromEntries(Object.entries(composition).reverse())
          expect(allocateResourceBreakdown(quantity, reversed)).toEqual(
            allocateResourceBreakdown(quantity, composition),
          )
        },
      ),
      // The sum of these ratios is rounded differently in each order.
      { examples: [[1617, { a: 9.999999999999975, b: 9.999999999999977, c: 7.99192214711794 }]] },
    )
  })
})
