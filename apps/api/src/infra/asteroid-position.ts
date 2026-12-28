import { driftAt, type Point, type WorldBounds } from '@beltwork/domain'
import { asteroid } from '../db/schema.js'

/** What `asteroidPositionAt` reads of an asteroid row. */
export const asteroidCourseColumns = {
  startX: asteroid.x,
  startY: asteroid.y,
  driftX: asteroid.driftX,
  driftY: asteroid.driftY,
  createdAt: asteroid.createdAt,
}

export type AsteroidCourse = {
  readonly startX: number
  readonly startY: number
  readonly driftX: number
  readonly driftY: number
  readonly createdAt: Date
}

/**
 * Where an asteroid is at an instant in epoch milliseconds. The row keeps where it appeared and its
 * velocity, and nothing ever writes a later position.
 */
export function asteroidPositionAt(
  course: AsteroidCourse,
  at: number,
  worldBounds: WorldBounds,
): Point {
  return driftAt(
    { x: course.startX, y: course.startY },
    { x: course.driftX, y: course.driftY },
    at - course.createdAt.getTime(),
    worldBounds,
  )
}
