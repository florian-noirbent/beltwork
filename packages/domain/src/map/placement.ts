import { DomainError } from '../errors.js'
import { distanceUnits, type Point } from '../geometry/point.js'

export type WorldBounds = {
  minX: number
  maxX: number
  minY: number
  maxY: number
}

/** Every point must be at least `minDistance` away. */
export type DistanceRule = {
  points: readonly Point[]
  minDistance: number
}

/** Returns a number in `[0, 1)`. */
export type Random01 = () => number

type Disk = {
  center: Point
  radius: number
}

type PlacementOptions = {
  worldBounds: WorldBounds
  maxAttempts: number
  rules: readonly DistanceRule[]
  /** When given, only points of this disk, edge included, are accepted. */
  within?: Disk
  random01: Random01
}

export function randomIntInRange(min: number, max: number, random01: Random01): number {
  return Math.floor(random01() * (max - min + 1)) + min
}

/** A point exactly `minDistance` away passes. */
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

/** Tries random whole-number positions in the bounds until one meets every rule. */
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
 * Measured like the scan range (`isInScanArea`), so a point placed within a scan range can be
 * scanned.
 */
function isWithinDisk(x: number, y: number, disk: Disk): boolean {
  return distanceUnits(disk.center, { x, y }) <= disk.radius
}

type FallbackPlacementOptions = PlacementOptions & {
  /** Rules that are never dropped, such as the distance from the hubs. */
  requiredRules: readonly DistanceRule[]
}

/**
 * Like `findConstrainedPoint`, but when no position meets all rules it tries again with
 * `requiredRules` alone.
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
