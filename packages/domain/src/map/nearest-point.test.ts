import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import type { Point } from '../geometry/point.js'
import { findNearestPoint, findNearestPointWithFallback } from './nearest-point.js'
import { isFarEnoughFromPoints, type DistanceRule, type WorldBounds } from './placement.js'

const bounds: WorldBounds = { minX: 0, maxX: 40, minY: 0, maxY: 30 }

function distanceSq(a: Point, b: Point): number {
  return (a.x - b.x) ** 2 + (a.y - b.y) ** 2
}

/** The smallest squared distance from the origin to a valid position, by trying every position. */
function bruteForceDistanceSq(origin: Point, rules: readonly DistanceRule[]): number | null {
  let best: number | null = null
  for (let x = bounds.minX; x <= bounds.maxX; x += 1) {
    for (let y = bounds.minY; y <= bounds.maxY; y += 1) {
      if (rules.every((rule) => isFarEnoughFromPoints(x, y, rule.points, rule.minDistance))) {
        const distance = distanceSq(origin, { x, y })
        best = best === null ? distance : Math.min(best, distance)
      }
    }
  }
  return best
}

const pointArbitrary = fc.record({
  x: fc.integer({ min: -10, max: 50 }),
  y: fc.integer({ min: -10, max: 40 }),
})

const rulesArbitrary = fc.array(
  fc.record({
    points: fc.array(pointArbitrary, { maxLength: 6 }),
    minDistance: fc.oneof(
      fc.integer({ min: 0, max: 18 }),
      fc.double({ min: 0, max: 18, noNaN: true }),
    ),
  }),
  { maxLength: 3 },
)

describe('findNearestPoint', () => {
  it('keeps the origin when it is valid', () => {
    const rules = [{ points: [{ x: 10, y: 10 }], minDistance: 5 }]
    expect(findNearestPoint({ origin: { x: 15, y: 10 }, bounds, rules })).toEqual({ x: 15, y: 10 })
  })

  it('moves to the edge of the disk that holds the origin', () => {
    const rules = [{ points: [{ x: 10, y: 10 }], minDistance: 5 }]
    expect(findNearestPoint({ origin: { x: 13, y: 10 }, bounds, rules })).toEqual({ x: 15, y: 10 })
  })

  it('moves an origin outside the bounds to their closest side', () => {
    expect(findNearestPoint({ origin: { x: 50, y: -7 }, bounds, rules: [] })).toEqual({
      x: 40,
      y: 0,
    })
  })

  it('returns null when no position is valid', () => {
    const rules = [{ points: [{ x: 20, y: 15 }], minDistance: 100 }]
    expect(findNearestPoint({ origin: { x: 1, y: 1 }, bounds, rules })).toBeNull()
  })

  it('finds a valid position, and no valid position is closer', () => {
    fc.assert(
      fc.property(pointArbitrary, rulesArbitrary, (origin, rules) => {
        const point = findNearestPoint({ origin, bounds, rules })
        const expected = bruteForceDistanceSq(origin, rules)
        if (point === null) {
          expect(expected).toBeNull()
          return
        }
        expect(distanceSq(origin, point)).toBe(expected)
        expect(point.x).toBeGreaterThanOrEqual(bounds.minX)
        expect(point.x).toBeLessThanOrEqual(bounds.maxX)
        expect(point.y).toBeGreaterThanOrEqual(bounds.minY)
        expect(point.y).toBeLessThanOrEqual(bounds.maxY)
        for (const rule of rules) {
          expect(isFarEnoughFromPoints(point.x, point.y, rule.points, rule.minDistance)).toBe(true)
        }
      }),
    )
  })
})

describe('findNearestPointWithFallback', () => {
  const everywhere = [{ points: [{ x: 20, y: 15 }], minDistance: 100 }]
  const hub = [{ points: [{ x: 10, y: 10 }], minDistance: 5 }]

  it('meets every rule when a position does', () => {
    const rules = [{ points: [{ x: 15, y: 10 }], minDistance: 2 }]
    const { point, usedFallback } = findNearestPointWithFallback({
      origin: { x: 14, y: 10 },
      bounds,
      requiredRules: hub,
      rules,
    })
    expect(usedFallback).toBe(false)
    expect(isFarEnoughFromPoints(point.x, point.y, [{ x: 10, y: 10 }], 5)).toBe(true)
    expect(isFarEnoughFromPoints(point.x, point.y, [{ x: 15, y: 10 }], 2)).toBe(true)
  })

  it('keeps only the required rules when the others leave no position', () => {
    expect(
      findNearestPointWithFallback({
        origin: { x: 13, y: 10 },
        bounds,
        requiredRules: hub,
        rules: everywhere,
      }),
    ).toEqual({ point: { x: 15, y: 10 }, usedFallback: true })
  })

  it('throws when the required rules leave no position', () => {
    expect(() =>
      findNearestPointWithFallback({
        origin: { x: 1, y: 1 },
        bounds,
        requiredRules: everywhere,
        rules: [],
      }),
    ).toThrow(expect.objectContaining({ code: 'no_valid_position' }))
  })
})
