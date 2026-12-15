import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import {
  findConstrainedPoint,
  findPointWithFallback,
  isFarEnoughFromPoints,
  randomIntInRange,
} from './placement.js'

function sequenceRandom(values: number[]): () => number {
  let index = 0
  return () => {
    const next = values[index]
    index += 1
    return next ?? 0.5
  }
}

describe('map placement', () => {
  it('randomIntInRange returns inclusive values in bounds', () => {
    expect(randomIntInRange(5, 10, () => 0)).toBe(5)
    expect(randomIntInRange(5, 10, () => 0.999999)).toBe(10)
  })

  it('isFarEnoughFromPoints validates distance thresholds', () => {
    const points = [{ x: 100, y: 100 }]
    expect(isFarEnoughFromPoints(100, 100, points, 1)).toBe(false)
    expect(isFarEnoughFromPoints(103, 104, points, 5)).toBe(true)
    expect(isFarEnoughFromPoints(103, 104, points, 6)).toBe(false)
  })

  it('findConstrainedPoint returns null when no point satisfies constraints', () => {
    const point = findConstrainedPoint({
      worldBounds: { minX: 0, maxX: 0, minY: 0, maxY: 0 },
      maxAttempts: 3,
      rules: [{ points: [{ x: 0, y: 0 }], minDistance: 1 }],
      random01: () => 0,
    })

    expect(point).toBeNull()
  })

  it('findConstrainedPoint retries and eventually returns a valid point', () => {
    const random01 = sequenceRandom([
      0.46, // x=5
      0.46, // y=5 invalid against point (5,5)
      0.9, // x=9
      0.9, // y=9 valid
    ])

    const point = findConstrainedPoint({
      worldBounds: { minX: 0, maxX: 10, minY: 0, maxY: 10 },
      maxAttempts: 10,
      rules: [{ points: [{ x: 5, y: 5 }], minDistance: 3 }],
      random01,
    })

    expect(point).toEqual({ x: 9, y: 9 })
  })

  it('findPointWithFallback returns fallback point when constrained placement fails', () => {
    const random01 = sequenceRandom([
      0, // constrained attempt x=0
      0, // constrained attempt y=0
      0.999999, // fallback x=10
      0.999999, // fallback y=10
    ])

    const result = findPointWithFallback({
      worldBounds: { minX: 0, maxX: 10, minY: 0, maxY: 10 },
      maxAttempts: 1,
      rules: [{ points: [{ x: 0, y: 0 }], minDistance: 1 }],
      random01,
    })

    expect(result).toEqual({
      point: { x: 10, y: 10 },
      usedFallback: true,
    })
  })
})

/** Bounds with whole-number corners, `min` never above `max`, in a small range. */
const worldBoundsArbitrary = fc
  .tuple(
    fc.integer({ min: -50, max: 50 }),
    fc.integer({ min: 0, max: 50 }),
    fc.integer({ min: -50, max: 50 }),
    fc.integer({ min: 0, max: 50 }),
  )
  .map(([minX, width, minY, height]) => ({
    minX,
    maxX: minX + width,
    minY,
    maxY: minY + height,
  }))

/** A random source that returns the given values in `[0, 1)` in turn, then starts over. */
const random01Arbitrary = fc
  .array(fc.double({ min: 0, max: 1, maxExcluded: true, noNaN: true }), { minLength: 1 })
  .map((values) => {
    let index = 0
    return () => {
      const value = values[index % values.length] ?? 0
      index += 1
      return value
    }
  })

const pointArbitrary = fc.record({
  x: fc.integer({ min: -60, max: 60 }),
  y: fc.integer({ min: -60, max: 60 }),
})

describe('map placement properties', () => {
  it('randomIntInRange always returns a whole number inside the range', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: -1_000, max: 1_000 }),
        fc.integer({ min: 0, max: 1_000 }),
        fc.double({ min: 0, max: 1, maxExcluded: true, noNaN: true }),
        (min, width, random) => {
          const value = randomIntInRange(min, min + width, () => random)
          expect(Number.isInteger(value)).toBe(true)
          expect(value).toBeGreaterThanOrEqual(min)
          expect(value).toBeLessThanOrEqual(min + width)
        },
      ),
    )
  })

  it('findConstrainedPoint returns only points inside the bounds that meet every rule', () => {
    fc.assert(
      fc.property(
        worldBoundsArbitrary,
        fc.array(
          fc.record({
            points: fc.array(pointArbitrary, { maxLength: 5 }),
            minDistance: fc.integer({ min: 0, max: 20 }),
          }),
          { maxLength: 3 },
        ),
        random01Arbitrary,
        (worldBounds, rules, random01) => {
          const point = findConstrainedPoint({ worldBounds, maxAttempts: 20, rules, random01 })
          if (point === null) {
            return
          }
          expect(point.x).toBeGreaterThanOrEqual(worldBounds.minX)
          expect(point.x).toBeLessThanOrEqual(worldBounds.maxX)
          expect(point.y).toBeGreaterThanOrEqual(worldBounds.minY)
          expect(point.y).toBeLessThanOrEqual(worldBounds.maxY)
          for (const rule of rules) {
            expect(isFarEnoughFromPoints(point.x, point.y, rule.points, rule.minDistance)).toBe(
              true,
            )
          }
        },
      ),
    )
  })

  it('findPointWithFallback always returns a point inside the bounds', () => {
    fc.assert(
      fc.property(
        worldBoundsArbitrary,
        fc.array(pointArbitrary, { maxLength: 5 }),
        fc.integer({ min: 0, max: 200 }),
        random01Arbitrary,
        (worldBounds, points, minDistance, random01) => {
          const { point } = findPointWithFallback({
            worldBounds,
            maxAttempts: 5,
            rules: [{ points, minDistance }],
            random01,
          })
          expect(point.x).toBeGreaterThanOrEqual(worldBounds.minX)
          expect(point.x).toBeLessThanOrEqual(worldBounds.maxX)
          expect(point.y).toBeGreaterThanOrEqual(worldBounds.minY)
          expect(point.y).toBeLessThanOrEqual(worldBounds.maxY)
        },
      ),
    )
  })
})
