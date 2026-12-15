import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { distanceUnits } from './point.js'

const pointArbitrary = fc.record({
  x: fc.integer({ min: -10_000, max: 10_000 }),
  y: fc.integer({ min: -10_000, max: 10_000 }),
})

describe('distanceUnits', () => {
  it('is the straight-line distance between two points', () => {
    expect(distanceUnits({ x: 0, y: 0 }, { x: 3, y: 4 })).toBe(5)
    expect(distanceUnits({ x: 10, y: -2 }, { x: 10, y: -2 })).toBe(0)
    expect(distanceUnits({ x: -1, y: -1 }, { x: 2, y: 3 })).toBe(5)
  })

  it('is never negative, is symmetric and is zero from a point to itself', () => {
    fc.assert(
      fc.property(pointArbitrary, pointArbitrary, (from, to) => {
        const distance = distanceUnits(from, to)
        expect(distance).toBeGreaterThanOrEqual(0)
        expect(distanceUnits(to, from)).toBe(distance)
        expect(distanceUnits(from, from)).toBe(0)
      }),
    )
  })

  it('meets the triangle inequality', () => {
    fc.assert(
      fc.property(pointArbitrary, pointArbitrary, pointArbitrary, (a, b, c) => {
        // A relative tolerance absorbs the rounding of Math.hypot.
        const direct = distanceUnits(a, c)
        const viaB = distanceUnits(a, b) + distanceUnits(b, c)
        expect(direct).toBeLessThanOrEqual(viaB * (1 + 1e-12))
      }),
    )
  })
})
