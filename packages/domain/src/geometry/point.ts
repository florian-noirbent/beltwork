/** In map units. */
export type Point = {
  readonly x: number
  readonly y: number
}

export function distanceUnits(from: Point, to: Point): number {
  return Math.hypot(to.x - from.x, to.y - from.y)
}

/**
 * `Math.sqrt(dx * dx + dy * dy)` gives the same result on every engine, which `Math.hypot` does not
 * promise. The API, the browser and the harness must agree on a meeting to the millisecond.
 */
export function portableDistanceUnits(from: Point, to: Point): number {
  const dx = to.x - from.x
  const dy = to.y - from.y
  return Math.sqrt(dx * dx + dy * dy)
}
