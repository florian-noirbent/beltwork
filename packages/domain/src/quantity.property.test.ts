import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import {
  consumeContinuously,
  isQuantity,
  MILLIONTHS_PER_UNIT,
  toQuantity,
  type ContinuousStock,
} from './quantity.js'

/** Reactor water: 0.05 units per second, which is 50 thousandths per second (ADR-0007). */
const REACTOR_RATE = 50

describe('consumeContinuously properties', () => {
  const stockArbitrary = fc.record({
    amount: fc.integer({ min: 0, max: 1_000_000 }).map((amount) => toQuantity(amount)),
    remainderMillionths: fc.integer({ min: 0, max: MILLIONTHS_PER_UNIT - 1 }),
  })
  /** Parts of an interval, each up to a day. Their sum is the whole interval. */
  const partsArbitrary = fc.array(fc.integer({ min: 0, max: 86_400_000 }), {
    minLength: 1,
    maxLength: 12,
  })

  function consumeInParts(
    start: ContinuousStock,
    rate: number,
    parts: readonly number[],
  ): ContinuousStock {
    return parts.reduce((current, part) => consumeContinuously(current, rate, part), start)
  }

  it('at 0.05 per second, any split of an interval removes the same whole units and leaves the same remainder', () => {
    fc.assert(
      fc.property(stockArbitrary, partsArbitrary, (start, parts) => {
        const total = parts.reduce((sum, part) => sum + part, 0)
        expect(consumeInParts(start, REACTOR_RATE, parts)).toEqual(
          consumeContinuously(start, REACTOR_RATE, total),
        )
      }),
    )
  })

  it('at any whole rate, splitting changes nothing and the fuel falls by rate times time until empty', () => {
    fc.assert(
      fc.property(
        stockArbitrary,
        fc.integer({ min: 0, max: 10_000 }),
        partsArbitrary,
        (start, rate, parts) => {
          const total = parts.reduce((sum, part) => sum + part, 0)
          const once = consumeContinuously(start, rate, total)
          expect(consumeInParts(start, rate, parts)).toEqual(once)

          const fuel = (value: ContinuousStock): bigint =>
            BigInt(value.amount) * BigInt(MILLIONTHS_PER_UNIT) + BigInt(value.remainderMillionths)
          const expected = fuel(start) - BigInt(rate) * BigInt(total)
          expect(fuel(once)).toBe(expected > 0n ? expected : 0n)
          expect(isQuantity(once.amount)).toBe(true)
          expect(once.remainderMillionths).toBeGreaterThanOrEqual(0)
          expect(once.remainderMillionths).toBeLessThan(MILLIONTHS_PER_UNIT)
        },
      ),
    )
  })
})
