import { DomainError } from '../errors.js'
import type { Point } from '../geometry/point.js'
import { isFarEnoughFromPoints, type DistanceRule, type WorldBounds } from './placement.js'

type NearestPointOptions = {
  /** In whole numbers. It may lie outside the bounds. */
  origin: Point
  /** Whole numbers, sides included. */
  bounds: WorldBounds
  rules: readonly DistanceRule[]
}

/**
 * Finds the valid whole-number position closest to the origin. The search is exact and draws no
 * random number: at equal distances the lower row wins, then the one further left. It walks the
 * rows outwards from the origin until a row is further away than the best position found.
 */
export function findNearestPoint({ origin, bounds, rules }: NearestPointOptions): Point | null {
  if (bounds.minX > bounds.maxX || bounds.minY > bounds.maxY) {
    return null
  }

  const startX = Math.min(Math.max(origin.x, bounds.minX), bounds.maxX)
  const furthestRow = Math.max(Math.abs(bounds.minY - origin.y), Math.abs(bounds.maxY - origin.y))
  let best: Point | null = null
  let bestDistanceSq = Infinity

  for (let offset = 0; offset <= furthestRow && offset * offset < bestDistanceSq; offset += 1) {
    const rows = offset === 0 ? [origin.y] : [origin.y - offset, origin.y + offset]
    for (const y of rows) {
      if (y < bounds.minY || y > bounds.maxY) {
        continue
      }
      const rowRules = rulesReachingRow(rules, y)
      for (const direction of [-1, 1] as const) {
        const x = nearestFreeColumn(startX, y, direction, bounds, rowRules)
        if (x === null) {
          continue
        }
        const distanceSq = (x - origin.x) ** 2 + offset * offset
        if (distanceSq < bestDistanceSq) {
          best = { x, y }
          bestDistanceSq = distanceSq
        }
      }
    }
  }

  return best
}

type FallbackNearestPointOptions = NearestPointOptions & {
  /** Rules that are never dropped. */
  requiredRules: readonly DistanceRule[]
}

/** Drops the optional rules when no position meets them all, like `findPointWithFallback`. */
export function findNearestPointWithFallback(options: FallbackNearestPointOptions): {
  point: Point
  usedFallback: boolean
} {
  const { requiredRules, rules, ...search } = options
  const point = findNearestPoint({ ...search, rules: [...requiredRules, ...rules] })
  if (point) {
    return { point, usedFallback: false }
  }

  const fallbackPoint = findNearestPoint({ ...search, rules: requiredRules })
  if (fallbackPoint) {
    return { point: fallbackPoint, usedFallback: true }
  }

  throw new DomainError('no_valid_position', 'no position meets the required placement rules')
}

/** The rules with only the points close enough to a row to exclude a position of it. */
function rulesReachingRow(rules: readonly DistanceRule[], y: number): DistanceRule[] {
  return rules
    .map(({ points, minDistance }) => ({
      points: points.filter((point) => Math.abs(point.y - y) < minDistance),
      minDistance,
    }))
    .filter((rule) => rule.points.length > 0)
}

/** Jumps from disk to disk instead of testing every position. */
function nearestFreeColumn(
  startX: number,
  y: number,
  direction: -1 | 1,
  bounds: WorldBounds,
  rules: readonly DistanceRule[],
): number | null {
  let x = startX
  while (x >= bounds.minX && x <= bounds.maxX) {
    const exit = exitOfBlockingDisk(x, y, direction, rules)
    if (exit === null) {
      return x
    }
    x = exit
  }
  return null
}

function exitOfBlockingDisk(
  x: number,
  y: number,
  direction: -1 | 1,
  rules: readonly DistanceRule[],
): number | null {
  for (const { points, minDistance } of rules) {
    const blocking = points.find((point) => !isFarEnoughFromPoints(x, y, [point], minDistance))
    if (blocking === undefined) {
      continue
    }
    const halfWidth = Math.sqrt(minDistance ** 2 - (y - blocking.y) ** 2)
    const edge = blocking.x + direction * halfWidth
    // Rounded towards the disk, so a rounding error of the root cannot skip a valid position; the
    // loop then steps out with the same test that the rules use.
    let exit = direction === 1 ? Math.max(x, Math.floor(edge)) : Math.min(x, Math.ceil(edge))
    while (!isFarEnoughFromPoints(exit, y, [blocking], minDistance)) {
      exit += direction
    }
    return exit
  }
  return null
}
