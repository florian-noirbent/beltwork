import { distanceUnits, type Point } from '../geometry/point.js'

const MS_PER_HOUR = 3_600_000

/**
 * A straight way that a station drifts on, to the place where it parks. The station keeps where it
 * was at `startedAt`, so its position at any instant follows from the stored values alone.
 */
export interface StationCourse {
  readonly to: Point
  /** In map units per hour, above 0. An upgrade does not change a course that is set. */
  readonly speedUnitsPerHour: number
  /** When the station was at its `position`, or `null` while it waits there for supplies. */
  readonly startedAt: number | null
}

export interface DriftingStation {
  /** Where the station is parked, or where its course starts. */
  readonly position: Point
  readonly course: StationCourse | null
}

/** Rounded up to a whole millisecond. `null` while the station is parked or waits. */
export function stationArrivalAt({ position, course }: DriftingStation): number | null {
  if (course === null || course.startedAt === null) {
    return null
  }
  return (
    course.startedAt +
    Math.ceil((distanceUnits(position, course.to) / course.speedUnitsPerHour) * MS_PER_HOUR)
  )
}

/** Where a station is at an instant, if nothing stops it before. */
export function stationPositionAt(station: DriftingStation, at: number): Point {
  const { position, course } = station
  const arrivalAt = stationArrivalAt(station)
  if (course === null || course.startedAt === null || arrivalAt === null) {
    return position
  }
  if (at >= arrivalAt) {
    return course.to
  }
  if (at <= course.startedAt) {
    return position
  }
  const share = (at - course.startedAt) / (arrivalAt - course.startedAt)
  return {
    x: position.x + (course.to.x - position.x) * share,
    y: position.y + (course.to.y - position.y) * share,
  }
}

/** Where a station stands or will park. */
export function stationParkingSpot({ position, course }: DriftingStation): Point {
  return course === null ? position : course.to
}

/**
 * The places that no other station may park too close to: where the station will park, and where it
 * waits for supplies, which may take weeks. One that moves is soon gone from where it is.
 */
export function stationKeptPlaces(station: DriftingStation): Point[] {
  const spot = stationParkingSpot(station)
  return station.course?.startedAt === null ? [station.position, spot] : [spot]
}
