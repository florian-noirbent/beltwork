import * as fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { driftAt, driftOnLine } from './drift.js'

const HOUR_MS = 3_600_000
const bounds = { minX: 0, maxX: 10_000, minY: 0, maxY: 10_000 }

describe('driftAt', () => {
  it('moves along the velocity, in map units per hour', () => {
    expect(driftAt({ x: 100, y: 200 }, { x: 40, y: -20 }, 1.5 * HOUR_MS, bounds)).toEqual({
      x: 160,
      y: 170,
    })
  })

  it('brings a body that leaves the map back in on the opposite side', () => {
    expect(driftAt({ x: 9_990, y: 10 }, { x: 40, y: -40 }, HOUR_MS, bounds)).toEqual({
      x: 30,
      y: 9_970,
    })
  })

  it('leaves a still body where it is, even outside the map', () => {
    expect(driftAt({ x: -50, y: 12_000 }, { x: 0, y: 0 }, HOUR_MS, bounds)).toEqual({
      x: -50,
      y: 12_000,
    })
  })

  it('stays on the map after any time, and gives the same place whatever the steps', async () => {
    const coordinate = fc.integer({ min: 0, max: 10_000 })
    const speed = fc.integer({ min: -200, max: 200 })
    const hours = fc.integer({ min: 0, max: 24 * 365 })
    await fc.assert(
      fc.property(
        fc.record({ x: coordinate, y: coordinate }),
        fc.record({ x: speed, y: speed }),
        hours,
        hours,
        (start, velocity, first, second) => {
          const direct = driftAt(start, velocity, (first + second) * HOUR_MS, bounds)
          expect(direct.x).toBeGreaterThanOrEqual(0)
          expect(direct.x).toBeLessThanOrEqual(10_000)
          expect(direct.y).toBeGreaterThanOrEqual(0)
          expect(direct.y).toBeLessThanOrEqual(10_000)
          const halfway = driftAt(start, velocity, first * HOUR_MS, bounds)
          const stepped = driftAt(halfway, velocity, second * HOUR_MS, bounds)
          // The two edges are the same place.
          const gap = (a: number, b: number) => Math.abs(a - b) % 10_000
          expect(gap(direct.x, stepped.x)).toBeCloseTo(0, 5)
          expect(gap(direct.y, stepped.y)).toBeCloseTo(0, 5)
        },
      ),
    )
  })
})

describe('driftOnLine', () => {
  it('goes on past the edge of the map', () => {
    expect(driftOnLine({ x: 9_990, y: 10 }, { x: 40, y: -40 }, HOUR_MS)).toEqual({
      x: 10_030,
      y: -30,
    })
  })
})
