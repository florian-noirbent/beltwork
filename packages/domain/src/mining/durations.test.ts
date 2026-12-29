import * as fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { minedQuantityByElapsedMs, miningDurationMs, travelDurationMs } from './durations.js'

const speedArbitrary = fc.double({ min: 0.01, max: 1_000, noNaN: true })
const amountArbitrary = fc.double({ min: 0, max: 1_000_000, noNaN: true })

describe('travelDurationMs', () => {
  it('converts a distance at a speed per minute into milliseconds, rounded up', () => {
    expect(travelDurationMs(30, 60)).toBe(30_000)
    expect(travelDurationMs(1, 7)).toBe(8_572)
  })

  it('is zero for a distance of zero or less, or one that is not finite', () => {
    expect(travelDurationMs(0, 60)).toBe(0)
    expect(travelDurationMs(-5, 60)).toBe(0)
    expect(travelDurationMs(Number.NaN, 60)).toBe(0)
    expect(travelDurationMs(Number.POSITIVE_INFINITY, 60)).toBe(0)
  })

  it('is a whole number that never decreases when the distance grows', async () => {
    await fc.assert(
      fc.property(amountArbitrary, amountArbitrary, speedArbitrary, (a, b, speed) => {
        const [shorter, longer] = a <= b ? [a, b] : [b, a]
        const shorterMs = travelDurationMs(shorter, speed)
        const longerMs = travelDurationMs(longer, speed)
        expect(Number.isInteger(shorterMs)).toBe(true)
        expect(shorterMs).toBeGreaterThanOrEqual(0)
        expect(longerMs).toBeGreaterThanOrEqual(shorterMs)
      }),
    )
  })
})

describe('miningDurationMs', () => {
  it('converts a quantity at a speed per minute into milliseconds, rounded up', () => {
    expect(miningDurationMs(120, 60)).toBe(120_000)
    expect(miningDurationMs(1, 7)).toBe(8_572)
  })

  it('is zero for a quantity of zero or less, or one that is not finite', () => {
    expect(miningDurationMs(0, 60)).toBe(0)
    expect(miningDurationMs(-1, 60)).toBe(0)
    expect(miningDurationMs(Number.NaN, 60)).toBe(0)
  })

  it('is a whole number that never decreases when the quantity grows', async () => {
    await fc.assert(
      fc.property(amountArbitrary, amountArbitrary, speedArbitrary, (a, b, speed) => {
        const [smaller, larger] = a <= b ? [a, b] : [b, a]
        const smallerMs = miningDurationMs(smaller, speed)
        expect(Number.isInteger(smallerMs)).toBe(true)
        expect(miningDurationMs(larger, speed)).toBeGreaterThanOrEqual(smallerMs)
      }),
    )
  })
})

describe('minedQuantityByElapsedMs', () => {
  it('counts whole units mined so far, capped at the target', () => {
    expect(minedQuantityByElapsedMs(30_000, 100, 60)).toBe(30)
    expect(minedQuantityByElapsedMs(30_999, 100, 1)).toBe(0)
    expect(minedQuantityByElapsedMs(10 * 60_000, 100, 60)).toBe(100)
  })

  it('is zero when nothing elapsed or nothing is to be mined', () => {
    expect(minedQuantityByElapsedMs(0, 100, 60)).toBe(0)
    expect(minedQuantityByElapsedMs(-10, 100, 60)).toBe(0)
    expect(minedQuantityByElapsedMs(60_000, 0, 60)).toBe(0)
  })

  it('stays in [0, target] and never decreases as time passes', async () => {
    await fc.assert(
      fc.property(
        fc.integer({ min: 0, max: 86_400_000 }),
        fc.integer({ min: 0, max: 86_400_000 }),
        fc.integer({ min: 0, max: 10_000 }),
        speedArbitrary,
        (a, b, target, speed) => {
          const [earlier, later] = a <= b ? [a, b] : [b, a]
          const minedEarlier = minedQuantityByElapsedMs(earlier, target, speed)
          const minedLater = minedQuantityByElapsedMs(later, target, speed)
          expect(minedEarlier).toBeGreaterThanOrEqual(0)
          expect(minedLater).toBeLessThanOrEqual(target)
          expect(minedLater).toBeGreaterThanOrEqual(minedEarlier)
        },
      ),
    )
  })

  it('gives the whole target at the end of the phase, where the division alone is one short', () => {
    // 2006 / 1000 * 60000 rounds to 120359.99..., so the phase lasts 120360 ms, and
    // 120360 / 60000 * 1000 rounds to 2005.99..., which floors to 2005.
    expect(miningDurationMs(2006, 1000)).toBe(120_360)
    expect(minedQuantityByElapsedMs(120_360, 2006, 1000)).toBe(2006)
    expect(minedQuantityByElapsedMs(120_359, 2006, 1000)).toBe(2005)
  })

  it('reaches the whole target at the end of the mining duration', async () => {
    await fc.assert(
      fc.property(fc.integer({ min: 1, max: 10_000 }), speedArbitrary, (target, speed) => {
        const duration = miningDurationMs(target, speed)
        expect(minedQuantityByElapsedMs(duration, target, speed)).toBe(target)
      }),
    )
  })
})
