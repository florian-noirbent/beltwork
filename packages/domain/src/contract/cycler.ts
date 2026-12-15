import { DomainError } from '../errors.js'
import { portableDistanceUnits, type Point } from '../geometry/point.js'
import type { Random01, WorldBounds } from '../map/placement.js'
import { travelDurationMs } from '../mining/durations.js'
import { seededRandom01 } from '../random/seeded.js'
import { assertWholeInRange } from './input.js'
import { assertContractWeek, assertInstantInWeek, type ContractWeek } from './week.js'

/** Milliseconds in one minute: freighter speeds in the config are per minute. */
const MS_PER_MINUTE = 60_000

/** The four directions of a path, in the order in which the random source picks them. */
export const CYCLER_DIRECTIONS = [
  'west_to_east',
  'east_to_west',
  'south_to_north',
  'north_to_south',
] as const

/** The side the cycler enters by and the opposite side it leaves by. */
export type CyclerDirection = (typeof CYCLER_DIRECTIONS)[number]

/**
 * The path of one week's Aldrin Cycler (ADR-0011, section 2): a straight line from the entry point
 * on one side of the map to the exit point on the opposite side, flown at constant speed over the
 * week. It is what the week's row stores (`entry_x`, `entry_y`, `exit_x`, `exit_y`).
 */
export interface CyclerPath {
  /** Where the cycler is at `opensAt`. */
  readonly entry: Point
  /** Where the cycler is at `closesAt`. */
  readonly exit: Point
}

/** A path as `cyclerPath` draws it, with the direction it was drawn in. */
export interface DrawnCyclerPath extends CyclerPath {
  readonly direction: CyclerDirection
}

/**
 * Draws the path of a week's cycler from the seeded random source of `(seed, opensAt)`. The same
 * seed, week, bounds and margin always give the same path, so the path of any week can be named in
 * advance, and the week's row stores it so that a later config change moves no cycler.
 *
 * @param seed `cycler.seed` of `contracts.json`.
 * @param week The contract week. Its `opensAt` is part of the seed: `"<seed>:<opensAt>"`.
 * @param bounds `world_bounds` of `map.json`.
 * @param edgeMarginPermille `cycler.edge_margin_permille`: the part at each end of a side where the
 *   cycler neither enters nor leaves, a whole number in `[0, 500)`.
 * @returns The entry point, the exit point and the direction.
 * @throws DomainError `invalid_contract_input` for a week, bounds or a margin out of range.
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
 * Draws a path from any random source, in the fixed order of ADR-0011: the direction (one quarter
 * each), then the fraction of the entry side, then that of the exit side. A fraction is
 * `m + random01() * (1 - 2 * m)` with `m = edgeMarginPermille / 1000`, measured along the side from
 * its end with the lower coordinate. `cyclerPath` calls it with the seeded source, and tests call it
 * with fixed draws.
 *
 * @param random01 Source of randomness, called exactly three times.
 * @param bounds `world_bounds` of `map.json`, with `minX < maxX` and `minY < maxY`.
 * @param edgeMarginPermille Whole number in `[0, 500)`.
 * @returns The entry point, the exit point and the direction.
 * @throws DomainError `invalid_contract_input` for bounds or a margin out of range.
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

/**
 * The cycler's velocity, `u = (exit - entry) / (closesAt - opensAt)`, a constant vector.
 *
 * @param path The week's path.
 * @param week The week the path belongs to.
 * @returns Map units per millisecond on each axis.
 */
export function cyclerVelocity(path: CyclerPath, week: ContractWeek): Point {
  const durationMs = week.closesAt - week.opensAt
  return {
    x: (path.exit.x - path.entry.x) / durationMs,
    y: (path.exit.y - path.entry.y) / durationMs,
  }
}

/**
 * Where the cycler is at an instant: `p(t) = entry + u * (t - opensAt)`, a closed form of the time
 * (ADR-0011, section 2). Nothing moves the cycler, and every reader computes its position with this
 * function. Each coordinate is kept between those of the entry and the exit point, so the rounding
 * of the last step never puts the cycler outside the map.
 *
 * @param path The week's path.
 * @param week The week the path belongs to.
 * @param instant Whole milliseconds, in `[opensAt, closesAt]`: the entry point at `opensAt`, the
 *   exit point at `closesAt`.
 * @returns The position, in map units.
 * @throws DomainError `invalid_contract_input` for an instant outside the week.
 */
export function cyclerPosition(path: CyclerPath, week: ContractWeek, instant: number): Point {
  assertContractWeek(week)
  assertInstantInWeek(week, instant, true)
  return positionAt(path, week, instant)
}

/** A trip to the cycler, as `meetCycler` computes it at commit. */
export interface CyclerMeeting {
  /** The commit time, when the freighter leaves the station. */
  readonly departAt: number
  /** `ceil(tau)`: the outbound flight, in whole milliseconds. */
  readonly outboundMs: number
  /** `departAt + outboundMs`, before `closesAt`. The reward is paid then. */
  readonly arriveAt: number
  /** `cyclerPosition` at `arriveAt`, stored on the trip row (`meet_x`, `meet_y`). */
  readonly meetingPoint: Point
  /** `travelDurationMs` from the meeting point back to the station. */
  readonly returnMs: number
  /** `arriveAt + returnMs`, when the freighter is free. It may lie after `closesAt`. */
  readonly returnAt: number
}

/**
 * The refusal of a trip that would meet the cycler at or after `closesAt`, when it has left the
 * map. It carries the last commit instant the station could still deliver at, or `null` when no
 * instant of the week is early enough (a freighter so slow that the station is never in reach).
 */
export interface CyclerOutOfReach {
  readonly code: 'cycler_out_of_reach'
  readonly lastDeliveryAt: number | null
  readonly closesAt: number
}

/** A meeting, or the refusal of a trip that comes too late. */
export type CyclerMeetingResult =
  | { readonly ok: true; readonly meeting: CyclerMeeting }
  | { readonly ok: false; readonly refusal: CyclerOutOfReach }

/**
 * Computes the trip of a freighter that leaves a station at `at` and flies straight, at its speed,
 * to the point where it meets the cycler (ADR-0011, section 7). With `c = p(at) - station`, `u`
 * the cycler's velocity and `v` the freighter's speed, both in units per millisecond, the meeting
 * time `tau` is the root that is not negative of `a * tau^2 - 2 * b * tau - d = 0`, with
 * `a = v^2 - |u|^2`, `b = c . u` and `d = |c|^2`. That root is `(b + sqrt(b^2 + a * d)) / a`. When
 * `b < 0` the sum loses digits to cancellation, so the same root is evaluated as
 * `d / (sqrt(b^2 + a * d) - b)`, which is equal to it and has no cancellation. Then
 * `outboundMs = ceil(tau)`, the meeting point is `p(arriveAt)` and the return leg is
 * `travelDurationMs` of the distance from it back to the station. Every length is a square root of
 * a sum of squares, so every engine gives the same result.
 *
 * @param path The week's path, as stored.
 * @param week The week the path belongs to.
 * @param station The station's position.
 * @param freighterSpeedUnitsPerMin The freighter's speed, faster than the cycler.
 * @param at The commit time, in `[opensAt, closesAt)`.
 * @returns The meeting, or `cycler_out_of_reach` when `arriveAt >= closesAt`.
 * @throws DomainError `invalid_contract_input` for an instant outside the week or a freighter that
 *   is not faster than the cycler.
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
 * The latest commit instant of the week at which a delivery from this station still meets the
 * cycler before `closesAt` (ADR-0011, section 7, "Reach"). A later commit never meets it earlier,
 * so every commit up to this instant is accepted and every later one is refused. It starts from
 * `closesAt - travelDurationMs(distance(exit, station))`, the departure that reaches the exit point
 * at `closesAt`, and steps back while `meetCycler` refuses, which the rounding to whole
 * milliseconds makes one or two steps. It then steps forward while the next millisecond is still
 * accepted: in exact arithmetic the start is never too early, so this is a guard against the
 * rounding of the start, and with it the result is the last accepted instant by construction.
 *
 * @param path The week's path.
 * @param week The week the path belongs to.
 * @param station The station's position.
 * @param freighterSpeedUnitsPerMin The freighter's speed, faster than the cycler.
 * @returns The instant, in `[opensAt, closesAt)`, or `null` when even a commit at `opensAt` comes
 *   too late.
 * @throws DomainError `invalid_contract_input` for a freighter that is not faster than the cycler.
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

/**
 * The instant of the week at which the cycler is nearest to a station: the projection of the
 * station on the path, rounded to the nearest millisecond and kept inside `[opensAt, closesAt)`.
 * The distance is a convex function of the time, so no other instant of the week is nearer.
 *
 * @param path The week's path.
 * @param week The week the path belongs to.
 * @param station The station's position.
 * @returns Whole milliseconds in `[opensAt, closesAt)`.
 */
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

/**
 * Checks that a freighter is faster than the cycler of a path, which makes a meeting always exist.
 * The config check of `P6-14` guarantees it for every path the map allows.
 *
 * @throws DomainError `invalid_contract_input` when it is not, or the speed is not finite.
 */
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
