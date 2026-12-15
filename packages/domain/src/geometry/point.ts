/** A position on the world map, in map units. */
export type Point = {
  readonly x: number
  readonly y: number
}

/**
 * Straight-line distance between two map positions. It is the one distance of the game: rig
 * travel times and placement rules both measure with it.
 *
 * @param from First position, such as a station.
 * @param to Second position, such as an asteroid.
 * @returns Euclidean distance in map units, never negative.
 */
export function distanceUnits(from: Point, to: Point): number {
  return Math.hypot(to.x - from.x, to.y - from.y)
}

/**
 * Straight-line distance computed as `Math.sqrt(dx * dx + dy * dy)`. Every step of it is correctly
 * rounded in IEEE 754 double precision, so it gives the same result on every engine, which
 * `Math.hypot` does not promise. The cycler maths (ADR-0011, section 7) uses it, because the API,
 * the browser and the harness must agree on a meeting to the millisecond. It differs from
 * `distanceUnits` by at most a few units in the last place.
 *
 * @param from First position.
 * @param to Second position.
 * @returns Euclidean distance in map units, never negative.
 */
export function portableDistanceUnits(from: Point, to: Point): number {
  const dx = to.x - from.x
  const dy = to.y - from.y
  return Math.sqrt(dx * dx + dy * dy)
}
