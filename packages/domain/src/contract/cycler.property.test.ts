import * as fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { portableDistanceUnits, type Point } from '../geometry/point.js'
import type { WorldBounds } from '../map/placement.js'
import {
  CYCLER_DIRECTIONS,
  closestApproach,
  cyclerPath,
  cyclerPosition,
  cyclerVelocity,
  lastDeliveryInstant,
  meetCycler,
  type CyclerDirection,
  type DrawnCyclerPath,
} from './cycler.js'
import { weekOf, type ContractWeek } from './week.js'

const boundsArbitrary: fc.Arbitrary<WorldBounds> = fc
  .record({
    minX: fc.integer({ min: -20_000, max: 20_000 }),
    minY: fc.integer({ min: -20_000, max: 20_000 }),
    width: fc.integer({ min: 100, max: 40_000 }),
    height: fc.integer({ min: 100, max: 40_000 }),
  })
  .map(({ minX, minY, width, height }) => ({
    minX,
    maxX: minX + width,
    minY,
    maxY: minY + height,
  }))

const weekArbitrary: fc.Arbitrary<ContractWeek> = fc
  .integer({ min: Date.UTC(2000, 0, 1), max: Date.UTC(2100, 0, 1) })
  .map(weekOf)

/** A seed, a week, a map and a margin, with the path they give. */
const scenarioArbitrary = fc
  .record({
    seed: fc.string({ maxLength: 12 }),
    week: weekArbitrary,
    bounds: boundsArbitrary,
    marginPermille: fc.integer({ min: 0, max: 499 }),
  })
  .map((scenario) => ({
    ...scenario,
    path: cyclerPath(scenario.seed, scenario.week, scenario.bounds, scenario.marginPermille),
  }))

/** A fraction of the week, turned into an instant of it by `instantIn`. */
const fractionArbitrary = fc.double({ min: 0, max: 1, maxExcluded: true, noNaN: true })

function instantIn(week: ContractWeek, fraction: number): number {
  return week.opensAt + Math.floor(fraction * (week.closesAt - week.opensAt))
}

function pointIn(bounds: WorldBounds, fx: number, fy: number): Point {
  return {
    x: bounds.minX + fx * (bounds.maxX - bounds.minX),
    y: bounds.minY + fy * (bounds.maxY - bounds.minY),
  }
}

function insideBounds(bounds: WorldBounds, point: Point): boolean {
  return (
    point.x >= bounds.minX &&
    point.x <= bounds.maxX &&
    point.y >= bounds.minY &&
    point.y <= bounds.maxY
  )
}

/** Speed of the cycler in units per minute. */
function cyclerSpeedPerMin(path: DrawnCyclerPath, week: ContractWeek): number {
  const velocity = cyclerVelocity(path, week)
  return Math.sqrt(velocity.x * velocity.x + velocity.y * velocity.y) * 60_000
}

/** A scenario with a station inside the map, a commit instant and a faster freighter. */
const tripArbitrary = fc
  .record({
    scenario: scenarioArbitrary,
    stationX: fractionArbitrary,
    stationY: fractionArbitrary,
    commit: fractionArbitrary,
    speedFactor: fc.double({ min: 1.001, max: 2_000, noNaN: true }),
  })
  .map(({ scenario, stationX, stationY, commit, speedFactor }) => ({
    ...scenario,
    station: pointIn(scenario.bounds, stationX, stationY),
    at: instantIn(scenario.week, commit),
    speed: cyclerSpeedPerMin(scenario.path, scenario.week) * speedFactor,
  }))

/** Relative precision allowed for the double-precision maths of a meeting. */
const PRECISION = 1e-9

describe('cyclerPath properties', () => {
  it('enters and leaves on opposite sides, outside the corner margins, the same each time', async () => {
    await fc.assert(
      fc.property(scenarioArbitrary, ({ seed, week, bounds, marginPermille, path }) => {
        expect(cyclerPath(seed, week, bounds, marginPermille)).toEqual(path)
        const margin = marginPermille / 1000
        const fractionOfSide = (value: number, low: number, high: number) =>
          (value - low) / (high - low)
        const outsideCorners = (fraction: number) =>
          fraction >= margin - PRECISION && fraction <= 1 - margin + PRECISION
        const horizontal = path.direction === 'west_to_east' || path.direction === 'east_to_west'
        const [low, high] = horizontal ? [bounds.minX, bounds.maxX] : [bounds.minY, bounds.maxY]
        const [sideLow, sideHigh] = horizontal
          ? [bounds.minY, bounds.maxY]
          : [bounds.minX, bounds.maxX]
        const across = (point: Point) => (horizontal ? point.x : point.y)
        const along = (point: Point) => (horizontal ? point.y : point.x)
        const forward = path.direction === 'west_to_east' || path.direction === 'south_to_north'
        expect([across(path.entry), across(path.exit)]).toEqual(forward ? [low, high] : [high, low])
        expect(outsideCorners(fractionOfSide(along(path.entry), sideLow, sideHigh))).toBe(true)
        expect(outsideCorners(fractionOfSide(along(path.exit), sideLow, sideHigh))).toBe(true)
      }),
    )
  })

  it('uses each of the four directions over many weeks', async () => {
    await fc.assert(
      fc.property(fc.string({ maxLength: 12 }), weekArbitrary, (seed, first) => {
        const seen = new Set<CyclerDirection>()
        let week = first
        for (let index = 0; index < 200; index += 1) {
          seen.add(
            cyclerPath(seed, week, { minX: 0, maxX: 10_000, minY: 0, maxY: 10_000 }, 100).direction,
          )
          week = weekOf(week.closesAt)
        }
        expect([...seen].sort()).toEqual([...CYCLER_DIRECTIONS].sort())
      }),
      { numRuns: 30 },
    )
  })
})

describe('cyclerPosition properties', () => {
  it('starts at the entry point, stays in the map and moves by the same vector in equal times', async () => {
    await fc.assert(
      fc.property(
        scenarioArbitrary,
        fractionArbitrary,
        fractionArbitrary,
        fc.integer({ min: 0, max: 86_400_000 }),
        ({ week, bounds, path }, first, second, stepMs) => {
          expect(cyclerPosition(path, week, week.opensAt)).toEqual(path.entry)
          const one = instantIn(week, first)
          const other = instantIn(week, second)
          for (const instant of [one, other, week.closesAt]) {
            expect(insideBounds(bounds, cyclerPosition(path, week, instant))).toBe(true)
          }
          if (Math.max(one, other) + stepMs > week.closesAt) {
            return
          }
          const move = (from: number) => {
            const start = cyclerPosition(path, week, from)
            const end = cyclerPosition(path, week, from + stepMs)
            return { x: end.x - start.x, y: end.y - start.y }
          }
          const scale =
            PRECISION *
            (Math.abs(bounds.minX) +
              Math.abs(bounds.maxX) +
              Math.abs(bounds.minY) +
              Math.abs(bounds.maxY))
          const firstMove = move(one)
          const secondMove = move(other)
          expect(Math.abs(firstMove.x - secondMove.x)).toBeLessThanOrEqual(scale)
          expect(Math.abs(firstMove.y - secondMove.y)).toBeLessThanOrEqual(scale)
        },
      ),
    )
  })
})

describe('meetCycler properties', () => {
  it('meets the cycler where it is at arriveAt, as soon as the freighter can reach it', async () => {
    await fc.assert(
      fc.property(tripArbitrary, ({ week, path, station, at, speed }) => {
        const result = meetCycler(path, week, station, speed, at)
        if (!result.ok) {
          return
        }
        const meeting = result.meeting
        const perMs = speed / 60_000
        expect(meeting.departAt).toBe(at)
        expect(meeting.arriveAt).toBe(at + meeting.outboundMs)
        expect(meeting.outboundMs).toBeGreaterThanOrEqual(0)
        expect(meeting.arriveAt).toBeLessThan(week.closesAt)
        expect(meeting.meetingPoint).toEqual(cyclerPosition(path, week, meeting.arriveAt))
        const distance = portableDistanceUnits(meeting.meetingPoint, station)
        const tolerance = PRECISION * (1 + distance)
        expect(distance).toBeLessThanOrEqual(perMs * meeting.outboundMs + tolerance)
        if (meeting.outboundMs > 0) {
          const earlier = cyclerPosition(path, week, meeting.arriveAt - 1)
          expect(portableDistanceUnits(earlier, station)).toBeGreaterThan(
            perMs * (meeting.outboundMs - 1) - tolerance,
          )
        }
        expect(meeting.returnAt).toBe(meeting.arriveAt + meeting.returnMs)
        expect(Math.abs(meeting.returnMs - meeting.outboundMs)).toBeLessThanOrEqual(1)
      }),
    )
  })

  it('never meets earlier after a later commit, and gives zero from the cycler itself', async () => {
    await fc.assert(
      fc.property(
        tripArbitrary,
        fc.integer({ min: 1, max: 86_400_000 }),
        ({ week, path, station, at, speed }, laterBy) => {
          const later = Math.min(week.closesAt - 1, at + laterBy)
          const first = meetCycler(path, week, station, speed, at)
          const second = meetCycler(path, week, station, speed, later)
          if (!first.ok) {
            expect(second.ok).toBe(false)
          } else if (second.ok) {
            expect(second.meeting.arriveAt).toBeGreaterThanOrEqual(first.meeting.arriveAt)
          }
          const atCycler = meetCycler(path, week, cyclerPosition(path, week, at), speed, at)
          expect(atCycler.ok && atCycler.meeting.outboundMs).toBe(0)
        },
      ),
    )
  })

  it('refuses exactly the commits after the last delivery instant', async () => {
    await fc.assert(
      fc.property(tripArbitrary, ({ week, path, station, at, speed }) => {
        const last = lastDeliveryInstant(path, week, station, speed)
        const result = meetCycler(path, week, station, speed, at)
        if (last === null) {
          expect(result.ok).toBe(false)
          expect(meetCycler(path, week, station, speed, week.opensAt).ok).toBe(false)
          return
        }
        expect(last).toBeGreaterThanOrEqual(week.opensAt)
        expect(last).toBeLessThan(week.closesAt)
        expect(result.ok).toBe(at <= last)
        if (!result.ok) {
          expect(result.refusal).toEqual({
            code: 'cycler_out_of_reach',
            lastDeliveryAt: last,
            closesAt: week.closesAt,
          })
        }
        expect(meetCycler(path, week, station, speed, last).ok).toBe(true)
        if (last + 1 < week.closesAt) {
          expect(meetCycler(path, week, station, speed, last + 1).ok).toBe(false)
        }
      }),
    )
  })
})

describe('closestApproach properties', () => {
  it('lies in the week, and no other instant has the cycler nearer', async () => {
    await fc.assert(
      fc.property(
        tripArbitrary,
        fc.array(fractionArbitrary, { minLength: 1, maxLength: 10 }),
        ({ week, path, station }, others) => {
          const nearestAt = closestApproach(path, week, station)
          expect(nearestAt).toBeGreaterThanOrEqual(week.opensAt)
          expect(nearestAt).toBeLessThan(week.closesAt)
          const distanceAt = (instant: number) =>
            portableDistanceUnits(cyclerPosition(path, week, instant), station)
          const nearest = distanceAt(nearestAt)
          const tolerance = PRECISION * (1 + nearest)
          const candidates = [
            ...others.map((fraction) => instantIn(week, fraction)),
            week.opensAt,
            week.closesAt - 1,
            Math.max(week.opensAt, nearestAt - 1),
            Math.min(week.closesAt - 1, nearestAt + 1),
          ]
          for (const instant of candidates) {
            expect(distanceAt(instant)).toBeGreaterThanOrEqual(nearest - tolerance)
          }
        },
      ),
    )
  })
})
