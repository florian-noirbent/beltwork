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
