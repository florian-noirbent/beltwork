import * as fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { distanceUnits, portableDistanceUnits } from './point.js'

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

  it('is never negative, is symmetric and is zero from a point to itself', async () => {
    await fc.assert(
      fc.property(pointArbitrary, pointArbitrary, (from, to) => {
        const distance = distanceUnits(from, to)
        expect(distance).toBeGreaterThanOrEqual(0)
        expect(distanceUnits(to, from)).toBe(distance)
        expect(distanceUnits(from, from)).toBe(0)
      }),
    )
  })

  it('meets the triangle inequality', async () => {
    await fc.assert(
      fc.property(pointArbitrary, pointArbitrary, pointArbitrary, (a, b, c) => {
        // A relative tolerance absorbs the rounding of Math.hypot.
        const direct = distanceUnits(a, c)
        const viaB = distanceUnits(a, b) + distanceUnits(b, c)
        expect(direct).toBeLessThanOrEqual(viaB * (1 + 1e-12))
      }),
    )
  })
})

describe('portableDistanceUnits', () => {
  it('is the square root of the sum of the squares', () => {
    expect(portableDistanceUnits({ x: 0, y: 0 }, { x: 3, y: 4 })).toBe(5)
    expect(portableDistanceUnits({ x: 1.5, y: -2 }, { x: 1.5, y: -2 })).toBe(0)
    expect(portableDistanceUnits({ x: 0, y: 0 }, { x: 1, y: 1 })).toBe(Math.sqrt(2))
  })

  it('is the correctly rounded square root, where an engine may round Math.hypot otherwise', () => {
    // The diagonal of the map: sqrt(2e8) rounds to 14142.13562373095, and V8's `Math.hypot`
    // returns the next double, 14142.135623730952.
    expect(portableDistanceUnits({ x: 0, y: 0 }, { x: 10_000, y: 10_000 })).toBe(
      14_142.135_623_730_95,
    )
    expect(portableDistanceUnits({ x: 0, y: 0 }, { x: 1_234, y: 5_678 })).toBe(
      5_810.545_585_399_017,
    )
  })

  it('agrees with distanceUnits to a few units in the last place and is symmetric', async () => {
    await fc.assert(
      fc.property(pointArbitrary, pointArbitrary, (from, to) => {
        const portable = portableDistanceUnits(from, to)
        expect(portableDistanceUnits(to, from)).toBe(portable)
        expect(Math.abs(portable - distanceUnits(from, to))).toBeLessThanOrEqual(
          4 * Number.EPSILON * portable,
        )
      }),
    )
  })
})
