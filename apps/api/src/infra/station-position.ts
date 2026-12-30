import { stationPositionAt, type DriftingStation, type Point } from '@beltwork/domain'
import { stations } from '../db/schema.js'

/** What `driftingStationFromRow` reads of a station row. */
export const stationPlaceColumns = {
  x: stations.x,
  y: stations.y,
  courseToX: stations.courseToX,
  courseToY: stations.courseToY,
  courseSpeed: stations.courseSpeed,
  courseStartedAt: stations.courseStartedAt,
}

export type StationPlaceRow = Pick<typeof stations.$inferSelect, keyof typeof stationPlaceColumns>

export function driftingStationFromRow(row: StationPlaceRow): DriftingStation {
  const position = { x: row.x, y: row.y }
  if (row.courseToX === null || row.courseToY === null || row.courseSpeed === null) {
    return { position, course: null }
  }
  return {
    position,
    course: {
      to: { x: row.courseToX, y: row.courseToY },
      speedUnitsPerHour: row.courseSpeed,
      startedAt: row.courseStartedAt?.getTime() ?? null,
    },
  }
}

export function stationPlaceToColumns({ position, course }: DriftingStation): StationPlaceRow {
  return {
    x: position.x,
    y: position.y,
    courseToX: course?.to.x ?? null,
    courseToY: course?.to.y ?? null,
    courseSpeed: course?.speedUnitsPerHour ?? null,
    courseStartedAt:
      course === null || course.startedAt === null ? null : new Date(course.startedAt),
  }
}

/** Where the station of a row is at an instant in epoch milliseconds. */
export function storedStationPositionAt(row: StationPlaceRow, at: number): Point {
  return stationPositionAt(driftingStationFromRow(row), at)
}
