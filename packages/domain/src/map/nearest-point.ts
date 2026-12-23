import { DomainError } from '../errors.js'
import type { Point } from '../geometry/point.js'
import { isFarEnoughFromPoints, type DistanceRule, type WorldBounds } from './placement.js'

/** What `findNearestPoint` searches. */
export type NearestPointOptions = {
  /** The position to stay close to, in whole numbers. It may lie outside the bounds. */
  origin: Point
  /** Whole-number bounds that the position must lie in, sides included. */
  bounds: WorldBounds
  /** Every rule must hold for a position to be accepted. */
  rules: readonly DistanceRule[]
}

/**
 * Finds the whole-number position closest to an origin that lies in the bounds and meets every
 * rule. The search is exact and draws no random number, so the same input gives the same position:
 * the origin itself when it is valid, and among positions at the same distance the one of the
 * lower row, then the one further left.
 *
 * It walks the rows of the map outwards from the origin's row and, in each, finds the closest
 * position on either side of the origin. A row that is further away than the best position found
 * so far cannot hold a closer one, which ends the walk.
 *
 * @param options The origin, the bounds and the rules.
 * @returns The closest valid position, or `null` when the bounds hold none.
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

/** Options of `findNearestPointWithFallback`: the rules it may drop, and those it keeps. */
export type FallbackNearestPointOptions = NearestPointOptions & {
  /** Rules that the returned position always meets, as in `findPointWithFallback`. */
  requiredRules: readonly DistanceRule[]
}

/**
 * Like `findNearestPoint`, but drops the optional rules when no position of the bounds meets them
 * all, as `findPointWithFallback` does for a random position.
 *
 * @param options The origin, the bounds, the optional rules and the required rules.
 * @returns The position, and whether it is the fallback that ignores `rules`.
 * @throws DomainError `no_valid_position` when no position of the bounds meets `requiredRules`.
 */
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

/**
 * Walks a row from a column in one direction to the first position that meets every rule. A
 * position inside a point's keep-out disk jumps to the far edge of that disk, so the walk takes a
 * few steps per disk, not one per position.
 *
 * @returns The column, or `null` when the row holds no valid position in that direction.
 */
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

/**
 * The first whole-number column past a disk that excludes a position, in one direction.
 *
 * @returns The column, or `null` when no disk excludes the position.
 */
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
