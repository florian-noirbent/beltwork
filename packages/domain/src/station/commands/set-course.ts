import { distanceUnits, type Point } from '../../geometry/point.js'
import { findNearestPointWithFallback } from '../../map/nearest-point.js'
import { isFarEnoughFromPoints, type DistanceRule, type WorldBounds } from '../../map/placement.js'
import { stationSpawnBounds } from '../../map/spawn-rules.js'
import { stationPositionAt } from '../../map/station-course.js'
import { driftAbility } from '../drift.js'
import type { StationRules } from '../rules.js'
import type { StationState } from '../state.js'

/** Where a station may park. */
export interface ParkingArea {
  /** Whole numbers. */
  readonly bounds: WorldBounds
  /** The distances from the hubs. */
  readonly requiredRules: readonly DistanceRule[]
  /** The distances from the places of the other stations. */
  readonly rules: readonly DistanceRule[]
}

export interface ParkingDistances {
  readonly minBorderDistance: number
  readonly minHubDistance: number
  /** Between two parked stations. */
  readonly minStationDistance: number
}

/** What a parked station keeps away from. */
interface ParkingMap {
  readonly worldBounds: WorldBounds
  readonly hubs: readonly Point[]
  /** Of every other station (`stationKeptPlaces`). */
  readonly otherSpots: readonly Point[]
}

export function parkingArea(distances: ParkingDistances, map: ParkingMap): ParkingArea {
  return {
    bounds: stationSpawnBounds(map.worldBounds, distances.minBorderDistance),
    requiredRules: [{ points: map.hubs, minDistance: distances.minHubDistance }],
    rules: [{ points: map.otherSpots, minDistance: distances.minStationDistance }],
  }
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), max)
}

function isFree(point: Point, { bounds, requiredRules, rules }: ParkingArea): boolean {
  return (
    point.x >= bounds.minX &&
    point.x <= bounds.maxX &&
    point.y >= bounds.minY &&
    point.y <= bounds.maxY &&
    [...requiredRules, ...rules].every(({ points, minDistance }) =>
      isFarEnoughFromPoints(point.x, point.y, points, minDistance),
    )
  )
}

/** The rule with only the points in the box around the line, as wide as the distance to keep. */
function nearLine({ points, minDistance }: DistanceRule, a: Point, b: Point): DistanceRule {
  // The places on the line are rounded.
  const margin = minDistance + 1
  return {
    minDistance,
    points: points.filter(
      ({ x, y }) =>
        x >= Math.min(a.x, b.x) - margin &&
        x <= Math.max(a.x, b.x) + margin &&
        y >= Math.min(a.y, b.y) - margin &&
        y <= Math.max(a.y, b.y) + margin,
    ),
  }
}

/**
 * Where a course to `target` ends (ADR-0020): at the target when the station may park there, and
 * else at the first free place on the way back to `from`. The target first moves into the bounds and
 * then within reach. When the whole line is taken, it is the free place closest to `from`,
 * which only then may be out of reach or, on a full map, too close to another station.
 */
export function courseEnd(
  from: Point,
  target: Point,
  reachUnits: number,
  area: ParkingArea,
): Point {
  const { bounds } = area
  const inside = {
    x: clamp(target.x, bounds.minX, bounds.maxX),
    y: clamp(target.y, bounds.minY, bounds.maxY),
  }
  const distance = distanceUnits(from, inside)
  // Only the points close to the line can take a place on it.
  const onLine = {
    bounds,
    requiredRules: area.requiredRules.map((rule) => nearLine(rule, from, inside)),
    rules: area.rules.map((rule) => nearLine(rule, from, inside)),
  }
  for (let length = Math.min(distance, reachUnits); length >= 1; length -= 1) {
    const share = length / distance
    const end = {
      x: Math.round(from.x + (inside.x - from.x) * share),
      y: Math.round(from.y + (inside.y - from.y) * share),
    }
    if (isFree(end, onLine)) {
      return end
    }
  }
  if (isFree(from, area)) {
    return from
  }
  return findNearestPointWithFallback({
    origin: { x: Math.round(from.x), y: Math.round(from.y) },
    ...area,
  }).point
}

type SetCourseResult =
  | { readonly ok: true; readonly state: StationState }
  | { readonly ok: false; readonly refusal: { readonly code: 'thrusters_required' } }

/**
 * Sends the station to `target`, from where it is, in place of the course it had. A target at the
 * station itself stops it: it parks there, or drifts to the closest free place. Without supplies it
 * keeps the course and waits (`stationDriftTerm`, which runs after every command).
 */
export function setStationCourse(
  state: StationState,
  at: number,
  target: Point,
  area: ParkingArea,
  rules: StationRules,
): SetCourseResult {
  const ability = driftAbility(state, rules)
  if (ability === null) {
    return { ok: false, refusal: { code: 'thrusters_required' } }
  }
  const position = stationPositionAt(state, at)
  const { speedUnitsPerHour, reachUnits } = ability
  const to = courseEnd(position, target, reachUnits, area)
  const course = distanceUnits(position, to) === 0 ? null : { to, speedUnitsPerHour, startedAt: at }
  return { ok: true, state: { ...state, position, course } }
}
