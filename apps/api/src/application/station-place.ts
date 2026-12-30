import type { StationPlace } from '@beltwork/contracts'
import type { DriftingStation } from '@beltwork/domain'

/** The stored values, from which a client works out where the station is. */
export function toStationPlace({ position, course }: DriftingStation): StationPlace {
  return {
    x: position.x,
    y: position.y,
    course:
      course === null
        ? null
        : {
            to_x: course.to.x,
            to_y: course.to.y,
            speed_units_per_hour: course.speedUnitsPerHour,
            started_at: course.startedAt === null ? null : new Date(course.startedAt).toISOString(),
          },
  }
}
