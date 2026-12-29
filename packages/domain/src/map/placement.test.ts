import * as fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { isDomainError } from '../errors.js'
import { expectDomainError } from '../test-support/expect-domain-error.js'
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

  it('findConstrainedPoint with a disk draws from the square around it and refuses its corners', () => {
    const random01 = sequenceRandom([
      0, // x=8, the left edge of the square around the disk at (10,10) of radius 2
      0, // y=8, a corner of the square, outside the disk
      0, // x=8
      0.5, // y=10, on the edge of the disk
    ])

    const point = findConstrainedPoint({
      worldBounds: { minX: 0, maxX: 100, minY: 0, maxY: 100 },
      maxAttempts: 2,
      rules: [],
      within: { center: { x: 10, y: 10 }, radius: 2 },
      random01,
    })

    expect(point).toEqual({ x: 8, y: 10 })
  })

  it('findConstrainedPoint with a disk keeps to the world bounds', () => {
    const point = findConstrainedPoint({
      worldBounds: { minX: 0, maxX: 100, minY: 0, maxY: 100 },
      maxAttempts: 1,
      rules: [],
      within: { center: { x: 0, y: 0 }, radius: 5 },
      random01: () => 0,
    })

    expect(point).toEqual({ x: 0, y: 0 })
  })

  it('findConstrainedPoint returns null at once for a disk outside the world bounds', () => {
    let draws = 0
    const point = findConstrainedPoint({
      worldBounds: { minX: 0, maxX: 10, minY: 0, maxY: 10 },
      maxAttempts: 5,
      rules: [],
      within: { center: { x: 50, y: 50 }, radius: 5 },
      random01: () => {
        draws += 1
        return 0
      },
    })

    expect(point).toBeNull()
    expect(draws).toBe(0)
  })

  it('findPointWithFallback returns the first point that meets every rule, without fallback', () => {
    const result = findPointWithFallback({
      worldBounds: { minX: 0, maxX: 10, minY: 0, maxY: 10 },
      maxAttempts: 1,
      requiredRules: [{ points: [{ x: 0, y: 0 }], minDistance: 1 }],
      rules: [{ points: [{ x: 0, y: 10 }], minDistance: 1 }],
      random01: () => 0.999999,
    })

    expect(result).toEqual({ point: { x: 10, y: 10 }, usedFallback: false })
  })

  it('findPointWithFallback drops the optional rules but keeps the required ones', () => {
    const random01 = sequenceRandom([
      0.999999, // first search x=10
      0.999999, // first search y=10, too close to the optional point (10,10)
      0, // fallback x=0
      0, // fallback y=0, too close to the required point (0,0)
      0.999999, // fallback x=10
      0.999999, // fallback y=10, meets the required rule
    ])

    const result = findPointWithFallback({
      worldBounds: { minX: 0, maxX: 10, minY: 0, maxY: 10 },
      maxAttempts: 2,
      requiredRules: [{ points: [{ x: 0, y: 0 }], minDistance: 1 }],
      rules: [{ points: [{ x: 10, y: 10 }], minDistance: 30 }],
      random01,
    })

    expect(result).toEqual({
      point: { x: 10, y: 10 },
      usedFallback: true,
    })
  })

  it('findPointWithFallback throws no_valid_position when the required rules cannot be met', () => {
    expectDomainError(
      () =>
        findPointWithFallback({
          worldBounds: { minX: 0, maxX: 0, minY: 0, maxY: 0 },
          maxAttempts: 3,
          requiredRules: [{ points: [{ x: 0, y: 0 }], minDistance: 1 }],
          rules: [],
          random01: () => 0,
        }),
      'no_valid_position',
    )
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
  it('randomIntInRange always returns a whole number inside the range', async () => {
    await fc.assert(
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

  it('findConstrainedPoint returns only points inside the bounds that meet every rule', async () => {
    await fc.assert(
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

  it('findConstrainedPoint with a disk returns only points of the disk inside the bounds', async () => {
    await fc.assert(
      fc.property(
        worldBoundsArbitrary,
        pointArbitrary,
        fc.integer({ min: 0, max: 30 }),
        random01Arbitrary,
        (worldBounds, center, radius, random01) => {
          const point = findConstrainedPoint({
            worldBounds,
            maxAttempts: 20,
            rules: [],
            within: { center, radius },
            random01,
          })
          if (point === null) {
            return
          }
          expect(point.x).toBeGreaterThanOrEqual(worldBounds.minX)
          expect(point.x).toBeLessThanOrEqual(worldBounds.maxX)
          expect(point.y).toBeGreaterThanOrEqual(worldBounds.minY)
          expect(point.y).toBeLessThanOrEqual(worldBounds.maxY)
          expect((point.x - center.x) ** 2 + (point.y - center.y) ** 2).toBeLessThanOrEqual(
            radius ** 2,
          )
        },
      ),
    )
  })

  it('findPointWithFallback returns a point inside the bounds that meets every required rule', async () => {
    await fc.assert(
      fc.property(
        worldBoundsArbitrary,
        fc.array(pointArbitrary, { maxLength: 5 }),
        fc.integer({ min: 0, max: 200 }),
        fc.array(pointArbitrary, { maxLength: 3 }),
        fc.integer({ min: 0, max: 20 }),
        random01Arbitrary,
        (worldBounds, points, minDistance, requiredPoints, requiredDistance, random01) => {
          const requiredRules = [{ points: requiredPoints, minDistance: requiredDistance }]
          let result: ReturnType<typeof findPointWithFallback>
          try {
            result = findPointWithFallback({
              worldBounds,
              maxAttempts: 5,
              requiredRules,
              rules: [{ points, minDistance }],
              random01,
            })
          } catch (error) {
            expect(isDomainError(error) && error.code).toBe('no_valid_position')
            return
          }
          const { point } = result
          expect(point.x).toBeGreaterThanOrEqual(worldBounds.minX)
          expect(point.x).toBeLessThanOrEqual(worldBounds.maxX)
          expect(point.y).toBeGreaterThanOrEqual(worldBounds.minY)
          expect(point.y).toBeLessThanOrEqual(worldBounds.maxY)
          expect(isFarEnoughFromPoints(point.x, point.y, requiredPoints, requiredDistance)).toBe(
            true,
          )
          if (!result.usedFallback) {
            expect(isFarEnoughFromPoints(point.x, point.y, points, minDistance)).toBe(true)
          }
        },
      ),
    )
  })

  it('findPointWithFallback never throws when no rule is required', async () => {
    await fc.assert(
      fc.property(
        worldBoundsArbitrary,
        fc.array(pointArbitrary, { maxLength: 5 }),
        fc.integer({ min: 0, max: 200 }),
        random01Arbitrary,
        (worldBounds, points, minDistance, random01) => {
          expect(() =>
            findPointWithFallback({
              worldBounds,
              maxAttempts: 5,
              requiredRules: [],
              rules: [{ points, minDistance }],
              random01,
            }),
          ).not.toThrow()
        },
      ),
    )
  })
})
