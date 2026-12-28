import type { Point } from '../geometry/point.js'
import type { Random01, WorldBounds } from './placement.js'

const MS_PER_HOUR = 3_600_000

/** In map units per hour. */
export type DriftVelocity = { readonly x: number; readonly y: number }

/** In map units per hour, both ends included. */
export type DriftSpeedRange = { readonly min: number; readonly max: number }

/** Any direction and any speed of the range are equally likely. */
export function drawDrift(range: DriftSpeedRange, random01: Random01): DriftVelocity {
  const speed = range.min + random01() * (range.max - range.min)
  const angle = random01() * 2 * Math.PI
  return { x: speed * Math.cos(angle), y: speed * Math.sin(angle) }
}

/** On a straight line from `start`, with no regard for the edges of the map. */
export function driftOnLine(start: Point, velocity: DriftVelocity, elapsedMs: number): Point {
  const hours = elapsedMs / MS_PER_HOUR
  return { x: start.x + velocity.x * hours, y: start.y + velocity.y * hours }
}

/**
 * Where a body is `elapsedMs` after it was at `start`. One that leaves the map comes back in on the
 * opposite side. The position is a function of the time alone, so nothing runs or is stored
 * between two reads. A negative `elapsedMs` gives where the body was.
 */
export function driftAt(
  start: Point,
  velocity: DriftVelocity,
  elapsedMs: number,
  bounds: WorldBounds,
): Point {
  if (velocity.x === 0 && velocity.y === 0) {
    return start
  }
  const { x, y } = driftOnLine(start, velocity, elapsedMs)
  return { x: wrap(x, bounds.minX, bounds.maxX), y: wrap(y, bounds.minY, bounds.maxY) }
}

/** A value inside the range, both ends included, stays as it is. */
function wrap(value: number, min: number, max: number): number {
  if (value >= min && value <= max) {
    return value
  }
  const size = max - min
  return min + ((((value - min) % size) + size) % size)
}
