import { stationArrivalAt, stationPositionAt, type StationCourse } from '@beltwork/domain'

type Drifting = { x: number; y: number; course: StationCourse | null }

/**
 * A station at an instant, computed from its course with no request: `x` and `y` are where it is
 * then. It keeps `course` until it has parked.
 */
export function placeStation<Station extends Drifting>(
  station: Station,
  nowMs: number,
): Station & { arrivesAtMs: number | null } {
  const drifting = { position: { x: station.x, y: station.y }, course: station.course }
  const arrivesAtMs = stationArrivalAt(drifting)
  if (arrivesAtMs !== null && arrivesAtMs <= nowMs) {
    return { ...station, ...drifting.course?.to, course: null, arrivesAtMs: null }
  }
  return { ...station, ...stationPositionAt(drifting, nowMs), arrivesAtMs }
}
