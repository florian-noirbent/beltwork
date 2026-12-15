import { describe, expect, it } from 'vitest'
import { portableDistanceUnits, type Point } from '../geometry/point.js'
import type { WorldBounds } from '../map/placement.js'
import { travelDurationMs } from '../mining/durations.js'
import { expectDomainError } from '../test-support/expect-domain-error.js'
import {
  closestApproach,
  cyclerPath,
  cyclerPathFromRandom,
  cyclerPosition,
  lastDeliveryInstant,
  meetCycler,
  type CyclerMeeting,
  type CyclerMeetingResult,
  type CyclerPath,
} from './cycler.js'
import { WEEK_MS, weekOf } from './week.js'

/** `world_bounds` of `map.json`. */
const MAP: WorldBounds = { minX: 0, maxX: 10_000, minY: 0, maxY: 10_000 }

/** The week of ADR-0011, section 14: Monday 2027-01-04 to Monday 2027-01-11. */
const WEEK = weekOf(Date.UTC(2027, 0, 4))

/** A freighter of 300 units per minute, 0.005 units per millisecond. */
const FREIGHTER_SPEED = 300

function fixedDraws(...values: number[]): () => number {
  let index = 0
  return () => {
    const value = values[index]
    index += 1
    if (value === undefined) {
      throw new Error('more draws than expected')
    }
    return value
  }
}

function met(result: CyclerMeetingResult): CyclerMeeting {
  if (!result.ok) {
    throw new Error(`expected a meeting, got ${JSON.stringify(result)}`)
  }
  return result.meeting
}

describe('cyclerPathFromRandom', () => {
  it('draws the direction, then the entry fraction, then the exit fraction (ADR-0011, section 14)', () => {
    const path = cyclerPathFromRandom(fixedDraws(0.1, 0.25, 0.625), MAP, 100)
    expect(path.direction).toBe('west_to_east')
    expect(path.entry.x).toBe(0)
    expect(path.entry.y).toBeCloseTo(3_000, 9)
    expect(path.exit).toEqual({ x: 10_000, y: 6_000 })
  })

  it('maps each quarter of the first draw to one direction, fractions from the lower end', () => {
    const draw = (first: number) => cyclerPathFromRandom(fixedDraws(first, 0, 0.5), MAP, 0)
    expect(draw(0.3)).toEqual({
      direction: 'east_to_west',
      entry: { x: 10_000, y: 0 },
      exit: { x: 0, y: 5_000 },
    })
    expect(draw(0.5)).toEqual({
      direction: 'south_to_north',
      entry: { x: 0, y: 0 },
      exit: { x: 5_000, y: 10_000 },
    })
    expect(draw(0.99)).toEqual({
      direction: 'north_to_south',
      entry: { x: 0, y: 10_000 },
      exit: { x: 5_000, y: 0 },
    })
  })

  it('refuses empty bounds and a margin outside [0, 500) permille', () => {
    const draws = () => fixedDraws(0, 0, 0)
    expectDomainError(
      () => cyclerPathFromRandom(draws(), { ...MAP, maxX: 0 }, 100),
      'invalid_contract_input',
    )
    expectDomainError(() => cyclerPathFromRandom(draws(), MAP, 500), 'invalid_contract_input')
    expectDomainError(() => cyclerPathFromRandom(draws(), MAP, -1), 'invalid_contract_input')
  })
})

describe('cyclerPath', () => {
  it('gives the same path for the same seed and week, and another for the next week', () => {
    const path = cyclerPath('aldrin', WEEK, MAP, 100)
    expect(cyclerPath('aldrin', WEEK, MAP, 100)).toEqual(path)
    const next = weekOf(WEEK.closesAt)
    expect(cyclerPath('aldrin', next, MAP, 100)).not.toEqual(path)
  })

  it('refuses an interval that is not a contract week', () => {
    expectDomainError(
      () => cyclerPath('aldrin', { opensAt: WEEK.opensAt + 1, closesAt: WEEK.closesAt }, MAP, 100),
      'invalid_contract_input',
    )
  })
})

describe('cyclerPosition', () => {
  const path: CyclerPath = { entry: { x: 0, y: 3_000 }, exit: { x: 10_000, y: 6_000 } }

  it('is the entry point at opensAt, the exit point at closesAt and moves in a straight line', () => {
    expect(cyclerPosition(path, WEEK, WEEK.opensAt)).toEqual(path.entry)
    expect(cyclerPosition(path, WEEK, WEEK.closesAt)).toEqual(path.exit)
    const wednesdayNoon = cyclerPosition(path, WEEK, WEEK.opensAt + 216_000_000)
    expect(wednesdayNoon.x).toBeCloseTo(3_571.43, 2)
    expect(wednesdayNoon.y).toBeCloseTo(4_071.43, 2)
  })

  it('refuses an instant outside the week', () => {
    expectDomainError(() => cyclerPosition(path, WEEK, WEEK.opensAt - 1), 'invalid_contract_input')
    expectDomainError(() => cyclerPosition(path, WEEK, WEEK.closesAt + 1), 'invalid_contract_input')
  })
})

describe('meetCycler, ADR-0011 sections 14 and 15', () => {
  const path = cyclerPathFromRandom(fixedDraws(0.1, 0.25, 0.625), MAP, 100)

  it("computes Ada's trip on Wednesday at noon", () => {
    const at = Date.UTC(2027, 0, 6, 12)
    const meeting = met(meetCycler(path, WEEK, { x: 4_000, y: 5_000 }, FREIGHTER_SPEED, at))
    expect(meeting.departAt).toBe(at)
    expect(meeting.outboundMs).toBe(204_075)
    expect(meeting.arriveAt).toBe(Date.UTC(2027, 0, 6, 12, 3, 24, 75))
    expect(meeting.meetingPoint.x).toBeCloseTo(3_574.8, 2)
    expect(meeting.meetingPoint.y).toBeCloseTo(4_072.44, 2)
    expect(meeting.meetingPoint).toEqual(cyclerPosition(path, WEEK, meeting.arriveAt))
    expect(meeting.returnMs).toBe(204_075)
    expect(meeting.returnAt).toBe(Date.UTC(2027, 0, 6, 12, 6, 48, 150))
  })

  it("refuses Ben's trip at 23:30 on Sunday and names his last instant, 23:23:24.549", () => {
    const ben: Point = { x: 500, y: 500 }
    expect(travelDurationMs(portableDistanceUnits(path.exit, ben), FREIGHTER_SPEED)).toBe(2_195_450)
    const lastAt = Date.UTC(2027, 0, 10, 23, 23, 24, 549)
    expect(lastDeliveryInstant(path, WEEK, ben, FREIGHTER_SPEED)).toBe(lastAt)

    const at = Date.UTC(2027, 0, 10, 23, 30)
    const cycler = cyclerPosition(path, WEEK, at)
    expect(cycler.x).toBeCloseTo(9_970.24, 2)
    expect(cycler.y).toBeCloseTo(5_991.07, 2)
    // The meeting the refusal stands for, solved by hand: 2,196,783 ms, at Monday 00:06:36.783.
    expect(Math.ceil(handTau(path, ben, at))).toBe(2_196_783)
    expect(meetCycler(path, WEEK, ben, FREIGHTER_SPEED, at)).toEqual({
      ok: false,
      refusal: { code: 'cycler_out_of_reach', lastDeliveryAt: lastAt, closesAt: WEEK.closesAt },
    })

    const last = met(meetCycler(path, WEEK, ben, FREIGHTER_SPEED, lastAt))
    expect(last.arriveAt).toBe(WEEK.closesAt - 1)
    expect(meetCycler(path, WEEK, ben, FREIGHTER_SPEED, lastAt + 1).ok).toBe(false)
  })
})

describe('meetCycler, the root without cancellation', () => {
  it('gives the right millisecond for a freighter barely faster than a cycler that comes nearer', () => {
    // The cycler moves towards the station (b < 0) and the freighter is 0.0003 percent faster
    // than it, so `b + sqrt(b^2 + a * d)` is the difference of two nearly equal numbers: that
    // form gives 180,746,177 ms here. The exact root of the quadratic with these coefficients,
    // checked with whole-number arithmetic, lies between 180,746,177 and 180,746,178 ms.
    const path: CyclerPath = { entry: { x: 0, y: 3_000 }, exit: { x: 10_000, y: 6_000 } }
    const station = { x: 9_577, y: 2_641 }
    const speed = 1.035_748_194_836_978_7
    const at = WEEK.opensAt + 367_200_000
    const meeting = met(meetCycler(path, WEEK, station, speed, at))
    expect(meeting.outboundMs).toBe(180_746_178)
  })
})

describe('meetCycler, one path and three stations worked out by hand', () => {
  // West to east along y = 5000. The cycler moves 1/60,480 units per millisecond, and at the
  // middle of the week, the commit time, it is at (5000, 5000).
  const path: CyclerPath = { entry: { x: 0, y: 5_000 }, exit: { x: 10_000, y: 5_000 } }
  const at = WEEK.opensAt + 302_400_000
  const v = 0.005
  const u = 1 / 60_480

  it('a station on the path, ahead of the cycler, meets it head-on', () => {
    // The gap of 1000 units closes at v + u: tau = 1000 / (0.005 + 1/60480) = 199,340.80 ms.
    const meeting = met(meetCycler(path, WEEK, { x: 6_000, y: 5_000 }, FREIGHTER_SPEED, at))
    expect(1_000 / (v + u)).toBeCloseTo(199_340.804, 3)
    expect(meeting.outboundMs).toBe(199_341)
    expect(meeting.meetingPoint.x).toBeCloseTo(5_003.296, 3)
    expect(meeting.meetingPoint.y).toBe(5_000)
    expect(meeting.returnMs).toBe(199_341)
  })

  it('a station beside the cycler flies the hypotenuse of a right triangle', () => {
    // (v * tau)^2 = 1000^2 + (u * tau)^2, so tau = 1000 / sqrt(v^2 - u^2) = 200,001.09 ms.
    const meeting = met(meetCycler(path, WEEK, { x: 5_000, y: 6_000 }, FREIGHTER_SPEED, at))
    expect(1_000 / Math.sqrt(v * v - u * u)).toBeCloseTo(200_001.094, 3)
    expect(meeting.outboundMs).toBe(200_002)
    expect(meeting.meetingPoint.x).toBeCloseTo(5_003.307, 3)
    expect(meeting.returnMs).toBe(200_002)
  })

  it('a station in a corner chases the cycler', () => {
    // c = (5000, 5000), b = 5000 u, d = 5e7: tau = (b + sqrt(b^2 + a d)) / a = 1,417,532.08 ms.
    const meeting = met(meetCycler(path, WEEK, { x: 0, y: 0 }, FREIGHTER_SPEED, at))
    expect(handTau(path, { x: 0, y: 0 }, at)).toBeCloseTo(1_417_532.076, 2)
    expect(meeting.outboundMs).toBe(1_417_533)
    expect(meeting.meetingPoint.x).toBeCloseTo(5_023.438, 3)
    expect(meeting.returnMs).toBe(1_417_533)
    expect(meeting.returnAt).toBe(at + 2 * 1_417_533)
  })

  it('a station at the cycler has an outbound time of zero', () => {
    const meeting = met(meetCycler(path, WEEK, { x: 5_000, y: 5_000 }, FREIGHTER_SPEED, at))
    expect(meeting.outboundMs).toBe(0)
    expect(meeting.arriveAt).toBe(at)
    expect(meeting.returnMs).toBe(0)
  })

  it('closestApproach is when the cycler passes the station', () => {
    expect(closestApproach(path, WEEK, { x: 5_000, y: 6_000 })).toBe(at)
    expect(closestApproach(path, WEEK, { x: 0, y: 0 })).toBe(WEEK.opensAt)
    expect(closestApproach(path, WEEK, { x: 10_000, y: 0 })).toBe(WEEK.closesAt - 1)
  })

  it('closestApproach rounds to the nearest millisecond', () => {
    // Stations on the path, where the cycler is 0.4 ms and 0.6 ms after the middle of the week.
    const stationAfter = (ms: number) => ({ x: 5_000 + ms * 10_000 * (1 / WEEK_MS), y: 5_000 })
    expect(closestApproach(path, WEEK, stationAfter(0.4))).toBe(at)
    expect(closestApproach(path, WEEK, stationAfter(0.6))).toBe(at + 1)
    const distanceAt = (instant: number) =>
      portableDistanceUnits(cyclerPosition(path, WEEK, instant), stationAfter(0.6))
    expect(distanceAt(at + 1)).toBeLessThan(distanceAt(at))
    expect(distanceAt(at + 1)).toBeLessThan(distanceAt(at + 2))
  })

  it('refuses a commit outside the week and a freighter no faster than the cycler', () => {
    const station = { x: 0, y: 0 }
    expectDomainError(
      () => meetCycler(path, WEEK, station, FREIGHTER_SPEED, WEEK.closesAt),
      'invalid_contract_input',
    )
    expectDomainError(
      () => meetCycler(path, WEEK, station, FREIGHTER_SPEED, WEEK.opensAt - 1),
      'invalid_contract_input',
    )
    const cyclerSpeedPerMin = u * 60_000
    expectDomainError(
      () => meetCycler(path, WEEK, station, cyclerSpeedPerMin, at),
      'invalid_contract_input',
    )
    expectDomainError(
      () => lastDeliveryInstant(path, WEEK, station, Number.NaN),
      'invalid_contract_input',
    )
  })

  it('reports no last instant when no commit of the week can reach the cycler', () => {
    // Barely faster than the cycler, from the far corner: the cycler always stays ahead.
    const slow = u * 60_000 * 1.000_001
    expect(lastDeliveryInstant(path, WEEK, { x: 0, y: 10_000 }, slow)).toBeNull()
    const result = meetCycler(path, WEEK, { x: 0, y: 10_000 }, slow, WEEK.opensAt)
    expect(result).toEqual({
      ok: false,
      refusal: { code: 'cycler_out_of_reach', lastDeliveryAt: null, closesAt: WEEK.closesAt },
    })
  })
})

/** The meeting time of ADR-0011, section 7, as written there, for a freighter of 300 per minute. */
function handTau(path: CyclerPath, station: Point, at: number): number {
  const week = WEEK.closesAt - WEEK.opensAt
  const ux = (path.exit.x - path.entry.x) / week
  const uy = (path.exit.y - path.entry.y) / week
  const cx = path.entry.x + ux * (at - WEEK.opensAt) - station.x
  const cy = path.entry.y + uy * (at - WEEK.opensAt) - station.y
  const a = 0.005 ** 2 - (ux * ux + uy * uy)
  const b = cx * ux + cy * uy
  const d = cx * cx + cy * cy
  return (b + Math.sqrt(b * b + a * d)) / a
}
