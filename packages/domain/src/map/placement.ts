import type { Point } from '../geometry/point.js'

/** Inclusive rectangle of the world map, in map units. */
export type WorldBounds = {
  minX: number
  maxX: number
  minY: number
  maxY: number
}

/** A point is valid for this rule when it is at least `minDistance` away from every point. */
export type DistanceRule = {
  points: readonly Point[]
  minDistance: number
}

/**
 * Source of randomness: returns a number in `[0, 1)` on each call. The domain never reads a
 * random source of its own, so the caller passes one (`Math.random` in the API, a fixed sequence
 * or a seeded generator in tests).
 */
export type Random01 = () => number

export type PlacementOptions = {
  worldBounds: WorldBounds
  /** Random points tried before `findConstrainedPoint` gives up. */
  maxAttempts: number
  /** Every rule must hold for a point to be accepted. */
  rules: readonly DistanceRule[]
  random01: Random01
}

/**
 * Draws a whole number in an inclusive range.
 *
 * @param min Smallest value, a whole number.
 * @param max Largest value, a whole number not below `min`.
 * @param random01 Source of randomness.
 * @returns A whole number in `[min, max]`.
 */
export function randomIntInRange(min: number, max: number, random01: Random01): number {
  return Math.floor(random01() * (max - min + 1)) + min
}

/**
 * Checks that a position keeps its distance from a set of points. The boundary counts as far
 * enough: a point exactly `minDistance` away passes.
 *
 * @param x Candidate position, x.
 * @param y Candidate position, y.
 * @param points Points to keep away from.
 * @param minDistance Smallest allowed distance. Zero or less always passes.
 * @returns `true` when no point is closer than `minDistance`.
 */
export function isFarEnoughFromPoints(
  x: number,
  y: number,
  points: readonly Point[],
  minDistance: number,
): boolean {
  if (minDistance <= 0 || points.length === 0) {
    return true
  }

  const minDistanceSq = minDistance * minDistance
  for (const point of points) {
    const dx = x - point.x
    const dy = y - point.y
    if (dx * dx + dy * dy < minDistanceSq) {
      return false
    }
  }

  return true
}

/**
 * Tries random whole-number positions in the world bounds until one meets every rule.
 *
 * @param options Bounds, attempt limit, rules and randomness.
 * @returns The first valid position, or `null` when `maxAttempts` positions all failed.
 */
export function findConstrainedPoint({
  worldBounds,
  maxAttempts,
  rules,
  random01,
}: PlacementOptions): Point | null {
  for (let attempts = 0; attempts < maxAttempts; attempts += 1) {
    const x = randomIntInRange(worldBounds.minX, worldBounds.maxX, random01)
    const y = randomIntInRange(worldBounds.minY, worldBounds.maxY, random01)

    const isValid = rules.every((rule) =>
      isFarEnoughFromPoints(x, y, rule.points, rule.minDistance),
    )

    if (isValid) {
      return { x, y }
    }
  }

  return null
}

/**
 * Like `findConstrainedPoint`, but never fails: when no valid position is found, it returns one
 * more random position in the bounds that ignores the rules, and says so.
 *
 * @param options Bounds, attempt limit, rules and randomness.
 * @returns The position, and whether it is the fallback that ignores the rules.
 */
export function findPointWithFallback(options: PlacementOptions): {
  point: Point
  usedFallback: boolean
} {
  const constrainedPoint = findConstrainedPoint(options)
  if (constrainedPoint) {
    return { point: constrainedPoint, usedFallback: false }
  }

  return {
    point: {
      x: randomIntInRange(options.worldBounds.minX, options.worldBounds.maxX, options.random01),
      y: randomIntInRange(options.worldBounds.minY, options.worldBounds.maxY, options.random01),
    },
    usedFallback: true,
  }
}
