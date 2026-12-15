import { describe, expect, it } from 'vitest'
import {
  addQuantities,
  consumeContinuously,
  isQuantity,
  MILLIONTHS_PER_UNIT,
  subtractQuantities,
  toQuantity,
  ZERO_QUANTITY,
  type ContinuousStock,
} from './quantity.js'
import { expectDomainError } from './test-support/expect-domain-error.js'

/** Reactor water: 0.05 units per second, which is 50 thousandths per second (ADR-0007). */
const REACTOR_RATE = 50

function stock(amount: number, remainderMillionths = 0): ContinuousStock {
  return { amount: toQuantity(amount), remainderMillionths }
}

describe('toQuantity and isQuantity', () => {
  it('accept whole numbers from 0 to the largest safe integer', () => {
    for (const value of [0, 1, 42, Number.MAX_SAFE_INTEGER]) {
      expect(isQuantity(value)).toBe(true)
      expect(toQuantity(value)).toBe(value)
    }
    expect(ZERO_QUANTITY).toBe(0)
  })

  it.each([
    ['a negative number', -1],
    ['a fraction', 0.5],
    ['a number above the safe integer range', Number.MAX_SAFE_INTEGER + 1],
    ['infinity', Infinity],
    ['NaN', Number.NaN],
  ])('refuse %s with invalid_quantity', (_name, value) => {
    expect(isQuantity(value)).toBe(false)
    expectDomainError(() => toQuantity(value), 'invalid_quantity')
  })

  it('names the value in the message', () => {
    expect(() => toQuantity(-3, 'water')).toThrow(/water must be a whole number/)
  })
})

describe('addQuantities and subtractQuantities', () => {
  it('add and subtract whole units', () => {
    expect(addQuantities(toQuantity(7), toQuantity(5))).toBe(12)
    expect(subtractQuantities(toQuantity(7), toQuantity(5))).toBe(2)
    expect(subtractQuantities(toQuantity(7), toQuantity(7))).toBe(0)
  })

  it('refuse to take more than there is', () => {
    expectDomainError(() => subtractQuantities(toQuantity(5), toQuantity(7)), 'invalid_quantity')
  })

  it('refuse a sum that leaves the safe integer range', () => {
    expectDomainError(
      () => addQuantities(toQuantity(Number.MAX_SAFE_INTEGER), toQuantity(1)),
      'invalid_quantity',
    )
  })
})

describe('consumeContinuously', () => {
  it('follows example 2 of ADR-0007: 80 millionths per ms from 100 water', () => {
    const start = stock(100)
    // The first unit leaves the inventory at the first millisecond in which it starts to burn.
    expect(consumeContinuously(start, 80, 1)).toEqual(stock(99, 999_920))
    // 10:07:00.123, 420 123 ms later.
    expect(consumeContinuously(start, 80, 420_123)).toEqual(stock(66, 390_160))
    // The dry instant, 1 250 000 ms later, and any time after it.
    expect(consumeContinuously(start, 80, 1_250_000)).toEqual(stock(0, 0))
    expect(consumeContinuously(start, 80, 1_250_001)).toEqual(stock(0, 0))
  })

  it('consumes the remainder before the next whole unit', () => {
    expect(consumeContinuously(stock(3, 100), REACTOR_RATE, 2)).toEqual(stock(3, 0))
    expect(consumeContinuously(stock(3, 100), REACTOR_RATE, 3)).toEqual(stock(2, 999_950))
  })

  it('changes nothing over zero milliseconds or at a rate of zero', () => {
    expect(consumeContinuously(stock(5, 123), REACTOR_RATE, 0)).toEqual(stock(5, 123))
    expect(consumeContinuously(stock(5, 123), 0, 1_000_000)).toEqual(stock(5, 123))
  })

  it('is exact for an amount whose fuel is beyond the safe integer range', () => {
    const large = stock(Number.MAX_SAFE_INTEGER, 999_999)
    expect(consumeContinuously(large, 1, MILLIONTHS_PER_UNIT)).toEqual(
      stock(Number.MAX_SAFE_INTEGER - 1, 999_999),
    )
  })

  it.each([
    ['a fractional amount', { amount: 1.5, remainderMillionths: 0 }, 1, 1],
    ['a negative remainder', { amount: 1, remainderMillionths: -1 }, 1, 1],
    ['a remainder of a whole unit', { amount: 1, remainderMillionths: MILLIONTHS_PER_UNIT }, 1, 1],
    ['a fractional rate', { amount: 1, remainderMillionths: 0 }, 0.5, 1],
    ['a negative duration', { amount: 1, remainderMillionths: 0 }, 1, -1],
  ])('refuses %s with invalid_quantity', (_name, input, rate, elapsed) => {
    expectDomainError(
      () => consumeContinuously(input as ContinuousStock, rate, elapsed),
      'invalid_quantity',
    )
  })
})
