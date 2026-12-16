import { DomainError } from '../errors.js'
import { distanceUnits, type Point } from '../geometry/point.js'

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
 * random source of its own, so the caller passes one (`Math.random` in the API for a new station,
 * `seededRandom01` of the top-up's seed for the belt, a fixed sequence in tests).
 */
export type Random01 = () => number

/** A disk of the map, its edge included. */
export type Disk = {
  center: Point
  radius: number
}

export type PlacementOptions = {
  worldBounds: WorldBounds
  /** Random points tried before `findConstrainedPoint` gives up. */
  maxAttempts: number
  /** Every rule must hold for a point to be accepted. */
  rules: readonly DistanceRule[]
  /**
   * When given, only points of this disk, edge included, are accepted, and points are drawn from
   * the part of the world bounds that the square around the disk covers.
   */
  within?: Disk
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
 * Tries random whole-number positions in the world bounds until one meets every rule. With
 * `within`, the positions are drawn from the whole-number positions of the world bounds that lie in
 * the square around the disk, and a position outside the disk fails like one that breaks a rule.
 *
 * @param options Bounds, attempt limit, rules, the disk to stay within, and randomness.
 * @returns The first valid position, or `null` when `maxAttempts` positions all failed, or at once
 *   when the square around the disk holds no whole-number position of the world bounds.
 */
export function findConstrainedPoint({
  worldBounds,
  maxAttempts,
  rules,
  within,
  random01,
}: PlacementOptions): Point | null {
  const drawBounds = within ? boundsAroundDisk(worldBounds, within) : worldBounds
  if (drawBounds === null) {
    return null
  }

  for (let attempts = 0; attempts < maxAttempts; attempts += 1) {
    const x = randomIntInRange(drawBounds.minX, drawBounds.maxX, random01)
    const y = randomIntInRange(drawBounds.minY, drawBounds.maxY, random01)

    const isValid =
      (within === undefined || isWithinDisk(x, y, within)) &&
      rules.every((rule) => isFarEnoughFromPoints(x, y, rule.points, rule.minDistance))

    if (isValid) {
      return { x, y }
    }
  }

  return null
}

/**
 * The whole-number bounds of the part of the world that the square around a disk covers.
 *
 * @returns The bounds, or `null` when the square and the world share no whole-number position.
 */
function boundsAroundDisk(worldBounds: WorldBounds, disk: Disk): WorldBounds | null {
  const bounds = {
    minX: Math.max(worldBounds.minX, Math.ceil(disk.center.x - disk.radius)),
    maxX: Math.min(worldBounds.maxX, Math.floor(disk.center.x + disk.radius)),
    minY: Math.max(worldBounds.minY, Math.ceil(disk.center.y - disk.radius)),
    maxY: Math.min(worldBounds.maxY, Math.floor(disk.center.y + disk.radius)),
  }
  return bounds.minX <= bounds.maxX && bounds.minY <= bounds.maxY ? bounds : null
}

/**
 * Whether a position lies in a disk, its edge included. It measures with `distanceUnits`, like the
 * scan range (`isInScanArea`), so a point placed within a scan range is in that range for the scan.
 */
function isWithinDisk(x: number, y: number, disk: Disk): boolean {
  return distanceUnits(disk.center, { x, y }) <= disk.radius
}

/** Options of `findPointWithFallback`: those of `findConstrainedPoint`, and the rules it keeps. */
export type FallbackPlacementOptions = PlacementOptions & {
  /**
   * Rules that every returned point meets, the fallback included. The keep-out distance around the
   * hubs is one: no station may start next to a hub, however crowded the map is.
   */
  requiredRules: readonly DistanceRule[]
}

/**
 * Like `findConstrainedPoint`, but drops the optional rules when they cannot all be met: it first
 * tries `maxAttempts` positions that meet `requiredRules` and `rules`, then, as the fallback, up to
 * `maxAttempts` more that meet `requiredRules` alone, and says whether it fell back.
 *
 * @param options Bounds, attempt limit, optional rules, required rules and randomness.
 * @returns The position, and whether it is the fallback that ignores `rules`.
 * @throws DomainError `no_valid_position` when no position meets `requiredRules` within the
 *   attempts of the fallback either.
 */
export function findPointWithFallback(options: FallbackPlacementOptions): {
  point: Point
  usedFallback: boolean
} {
  const { requiredRules, rules, ...search } = options
  const constrainedPoint = findConstrainedPoint({ ...search, rules: [...requiredRules, ...rules] })
  if (constrainedPoint) {
    return { point: constrainedPoint, usedFallback: false }
  }

  const fallbackPoint = findConstrainedPoint({ ...search, rules: requiredRules })
  if (fallbackPoint) {
    return { point: fallbackPoint, usedFallback: true }
  }

  throw new DomainError(
    'no_valid_position',
    `no position met the required placement rules in ${String(search.maxAttempts)} attempts`,
  )
}
