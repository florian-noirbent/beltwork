import { DomainError } from '../errors.js'
import { portableDistanceUnits, type Point } from '../geometry/point.js'
import type { Random01, WorldBounds } from '../map/placement.js'
import { travelDurationMs } from '../mining/durations.js'
import { seededRandom01 } from '../random/seeded.js'
import { assertWholeInRange } from './input.js'
import { assertContractWeek, assertInstantInWeek, type ContractWeek } from './week.js'

const MS_PER_MINUTE = 60_000

/** In the order in which the random source picks them. */
export const CYCLER_DIRECTIONS = [
  'west_to_east',
  'east_to_west',
  'south_to_north',
  'north_to_south',
] as const

export type CyclerDirection = (typeof CYCLER_DIRECTIONS)[number]

/** A straight line across the map, flown at constant speed over the week (ADR-0011, section 2). */
export interface CyclerPath {
  /** Where the cycler is at `opensAt`. */
  readonly entry: Point
  /** Where the cycler is at `closesAt`. */
  readonly exit: Point
}

export interface DrawnCyclerPath extends CyclerPath {
  readonly direction: CyclerDirection
}

/**
 * The same seed, week, bounds and margin always give the same path. The week's row stores it, so a
 * later config change moves no cycler.
 */
export function cyclerPath(
  seed: string,
  week: ContractWeek,
  bounds: WorldBounds,
  edgeMarginPermille: number,
): DrawnCyclerPath {
  assertContractWeek(week)
  return cyclerPathFromRandom(
    seededRandom01(`${seed}:${String(week.opensAt)}`),
    bounds,
    edgeMarginPermille,
  )
}

/**
 * The draws come in the fixed order of ADR-0011: the direction, the entry fraction, the exit
 * fraction.
 */
export function cyclerPathFromRandom(
  random01: Random01,
  bounds: WorldBounds,
  edgeMarginPermille: number,
): DrawnCyclerPath {
  assertBounds(bounds)
  assertWholeInRange(edgeMarginPermille, 'edgeMarginPermille', 0, 499)
  const margin = edgeMarginPermille / 1000
  const direction = CYCLER_DIRECTIONS[Math.min(3, Math.floor(random01() * 4))]!
  const entryFraction = margin + random01() * (1 - 2 * margin)
  const exitFraction = margin + random01() * (1 - 2 * margin)
  const alongX = (fraction: number) => bounds.minX + fraction * (bounds.maxX - bounds.minX)
  const alongY = (fraction: number) => bounds.minY + fraction * (bounds.maxY - bounds.minY)
  switch (direction) {
    case 'west_to_east':
      return {
        direction,
        entry: { x: bounds.minX, y: alongY(entryFraction) },
        exit: { x: bounds.maxX, y: alongY(exitFraction) },
      }
    case 'east_to_west':
      return {
        direction,
        entry: { x: bounds.maxX, y: alongY(entryFraction) },
        exit: { x: bounds.minX, y: alongY(exitFraction) },
      }
    case 'south_to_north':
      return {
        direction,
        entry: { x: alongX(entryFraction), y: bounds.minY },
        exit: { x: alongX(exitFraction), y: bounds.maxY },
      }
    case 'north_to_south':
      return {
        direction,
        entry: { x: alongX(entryFraction), y: bounds.maxY },
        exit: { x: alongX(exitFraction), y: bounds.minY },
      }
  }
}

/** `(exit - entry) / (closesAt - opensAt)` */
export function cyclerVelocity(path: CyclerPath, week: ContractWeek): Point {
  const durationMs = week.closesAt - week.opensAt
  return {
    x: (path.exit.x - path.entry.x) / durationMs,
    y: (path.exit.y - path.entry.y) / durationMs,
  }
}

/**
 * `entry + u * (t - opensAt)` (ADR-0011, section 2). Each coordinate is clamped to the path, so
 * rounding never puts the cycler outside the map.
 */
export function cyclerPosition(path: CyclerPath, week: ContractWeek, instant: number): Point {
  assertContractWeek(week)
  assertInstantInWeek(week, instant, true)
  return positionAt(path, week, instant)
}

export interface CyclerMeeting {
  readonly departAt: number
  /** `ceil(tau)`, see `meetCycler`. */
  readonly outboundMs: number
  /** `departAt + outboundMs`, before `closesAt`. The reward is paid then. */
  readonly arriveAt: number
  /** `cyclerPosition` at `arriveAt`. */
  readonly meetingPoint: Point
  readonly returnMs: number
  /** It may lie after `closesAt`. */
  readonly returnAt: number
}

/**
 * The trip would meet the cycler at or after `closesAt`. It carries the last commit instant that
 * still delivers, or `null` when the station is never in reach.
 */
interface CyclerOutOfReach {
  readonly code: 'cycler_out_of_reach'
  readonly lastDeliveryAt: number | null
  readonly closesAt: number
}

export type CyclerMeetingResult =
  | { readonly ok: true; readonly meeting: CyclerMeeting }
  | { readonly ok: false; readonly refusal: CyclerOutOfReach }

/**
 * Computes the trip of a freighter that flies straight to its meeting with the cycler (ADR-0011,
 * section 7). With `c = p(at) - station` and the velocities `u` and `v`, the meeting time `tau` is
 * the non-negative root of `a * tau^2 - 2 * b * tau - d = 0`, where `a = v^2 - |u|^2`, `b = c . u` and `d = |c|^2`.
 * When `b < 0` the root is evaluated in the equal form `d / (sqrt(b^2 + a * d) - b)`, which loses
 * no digits to cancellation.
 */
export function meetCycler(
  path: CyclerPath,
  week: ContractWeek,
  station: Point,
  freighterSpeedUnitsPerMin: number,
  at: number,
): CyclerMeetingResult {
  assertContractWeek(week)
  assertInstantInWeek(week, at, false)
  assertFreighterFasterThanCycler(path, week, freighterSpeedUnitsPerMin)
  const arriveAt = at + outboundMsAt(path, week, station, freighterSpeedUnitsPerMin, at)
  if (arriveAt >= week.closesAt) {
    return {
      ok: false,
      refusal: {
        code: 'cycler_out_of_reach',
        lastDeliveryAt: lastDeliveryInstant(path, week, station, freighterSpeedUnitsPerMin),
        closesAt: week.closesAt,
      },
    }
  }
  const meetingPoint = positionAt(path, week, arriveAt)
  const returnMs = travelDurationMs(
    portableDistanceUnits(meetingPoint, station),
    freighterSpeedUnitsPerMin,
  )
  return {
    ok: true,
    meeting: {
      departAt: at,
      outboundMs: arriveAt - at,
      arriveAt,
      meetingPoint,
      returnMs,
      returnAt: arriveAt + returnMs,
    },
  }
}

/**
 * The latest commit instant of the week that still meets the cycler before `closesAt`. It starts
 * from the departure that reaches the exit point at `closesAt`; the two loops correct the rounding
 * to milliseconds.
 */
export function lastDeliveryInstant(
  path: CyclerPath,
  week: ContractWeek,
  station: Point,
  freighterSpeedUnitsPerMin: number,
): number | null {
  assertContractWeek(week)
  assertFreighterFasterThanCycler(path, week, freighterSpeedUnitsPerMin)
  const accepted = (at: number) =>
    at + outboundMsAt(path, week, station, freighterSpeedUnitsPerMin, at) < week.closesAt
  const toExitMs = travelDurationMs(
    portableDistanceUnits(path.exit, station),
    freighterSpeedUnitsPerMin,
  )
  let at = Math.max(week.opensAt, Math.min(week.closesAt - 1, week.closesAt - toExitMs))
  while (!accepted(at)) {
    if (at === week.opensAt) {
      return null
    }
    at -= 1
  }
  while (at + 1 < week.closesAt && accepted(at + 1)) {
    at += 1
  }
  return at
}

/** The projection of the station on the path, kept inside `[opensAt, closesAt)`. */
export function closestApproach(path: CyclerPath, week: ContractWeek, station: Point): number {
  assertContractWeek(week)
  const alongX = path.exit.x - path.entry.x
  const alongY = path.exit.y - path.entry.y
  const lengthSquared = alongX * alongX + alongY * alongY
  const projected =
    lengthSquared === 0
      ? 0
      : ((station.x - path.entry.x) * alongX + (station.y - path.entry.y) * alongY) / lengthSquared
  const fraction = Math.min(1, Math.max(0, projected))
  const durationMs = week.closesAt - week.opensAt
  return Math.min(week.closesAt - 1, week.opensAt + Math.round(fraction * durationMs))
}

/** A freighter faster than the cycler always meets it. */
function assertFreighterFasterThanCycler(
  path: CyclerPath,
  week: ContractWeek,
  freighterSpeedUnitsPerMin: number,
): void {
  const velocity = cyclerVelocity(path, week)
  const speed = freighterSpeedUnitsPerMin / MS_PER_MINUTE
  if (
    !Number.isFinite(freighterSpeedUnitsPerMin) ||
    speed * speed <= velocity.x * velocity.x + velocity.y * velocity.y
  ) {
    throw new DomainError(
      'invalid_contract_input',
      `the freighter speed must be finite and faster than the cycler, got ${String(freighterSpeedUnitsPerMin)} units per minute`,
    )
  }
}

/** `ceil(tau)` of `meetCycler`, for a commit time already checked. */
function outboundMsAt(
  path: CyclerPath,
  week: ContractWeek,
  station: Point,
  freighterSpeedUnitsPerMin: number,
  at: number,
): number {
  const velocity = cyclerVelocity(path, week)
  const start = positionAt(path, week, at)
  const toCyclerX = start.x - station.x
  const toCyclerY = start.y - station.y
  const speed = freighterSpeedUnitsPerMin / MS_PER_MINUTE
  const a = speed * speed - (velocity.x * velocity.x + velocity.y * velocity.y)
  const b = toCyclerX * velocity.x + toCyclerY * velocity.y
  const d = toCyclerX * toCyclerX + toCyclerY * toCyclerY
  const root = Math.sqrt(b * b + a * d)
  const tau = b >= 0 ? (b + root) / a : d / (root - b)
  return Math.ceil(tau)
}

/** `p(t)` of `cyclerPosition`, for an instant already checked. */
function positionAt(path: CyclerPath, week: ContractWeek, instant: number): Point {
  const velocity = cyclerVelocity(path, week)
  const elapsedMs = instant - week.opensAt
  return {
    x: between(path.entry.x + velocity.x * elapsedMs, path.entry.x, path.exit.x),
    y: between(path.entry.y + velocity.y * elapsedMs, path.entry.y, path.exit.y),
  }
}

function between(value: number, one: number, other: number): number {
  return Math.min(Math.max(one, other), Math.max(Math.min(one, other), value))
}

function assertBounds(bounds: WorldBounds): void {
  const { minX, maxX, minY, maxY } = bounds
  if (![minX, maxX, minY, maxY].every(Number.isFinite) || !(minX < maxX) || !(minY < maxY)) {
    throw new DomainError(
      'invalid_contract_input',
      `world bounds must be finite with minX < maxX and minY < maxY, got ${JSON.stringify(bounds)}`,
    )
  }
}
