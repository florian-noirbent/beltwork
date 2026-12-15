import { DomainError } from './errors.js'

/**
 * Quantities of resources (decision D3, ADR-0004). Every stored amount is a whole number of units,
 * and the one fractional flow of the station, continuous consumption, carries its fraction in a
 * separate remainder in millionths of a unit (ADR-0007, section 6), so that nothing is lost and
 * settling stays the same however an interval is split.
 */

declare const quantityBrand: unique symbol

/**
 * A whole number of units of a resource, from 0 to `Number.MAX_SAFE_INTEGER`. The brand keeps a
 * plain `number` (a decimal from a division, a value read from outside) from being stored as an
 * amount without passing through `toQuantity`. A `Quantity` is still a `number`, so reading,
 * comparing and formatting it need no conversion.
 */
export type Quantity = number & { readonly [quantityBrand]: true }

/** The empty amount. */
export const ZERO_QUANTITY = 0 as Quantity

/**
 * Millionths of a unit in one unit: the scale of the consumption remainder (ADR-0007, section 6).
 * A rate of `r` thousandths of a unit per second is exactly `r` millionths of a unit per
 * millisecond, so a config rate of 0.05 per second (50 thousandths) burns 50 millionths per
 * millisecond.
 */
export const MILLIONTHS_PER_UNIT = 1_000_000

/**
 * Checks whether a number is a valid quantity: a whole number of at least zero, within the safe
 * integer range so that sums stay exact.
 *
 * @param value Any number.
 * @returns `true` when `value` can be used as a `Quantity`.
 */
export function isQuantity(value: number): value is Quantity {
  return Number.isSafeInteger(value) && value >= 0
}

/**
 * Makes a `Quantity` from a number, refusing one that is not a whole number of at least zero.
 *
 * @param value Number of units.
 * @param name What the value is, for the error message.
 * @returns The same number, as a `Quantity`.
 * @throws DomainError `invalid_quantity` when `value` is negative, fractional, not finite or above
 *   `Number.MAX_SAFE_INTEGER`.
 */
export function toQuantity(value: number, name = 'quantity'): Quantity {
  if (!isQuantity(value)) {
    throw new DomainError(
      'invalid_quantity',
      `${name} must be a whole number of units from 0 to ${String(Number.MAX_SAFE_INTEGER)}, got ${String(value)}`,
    )
  }
  return value
}

/**
 * Adds two quantities.
 *
 * @param a A quantity.
 * @param b A quantity.
 * @returns `a + b`.
 * @throws DomainError `invalid_quantity` when the sum is above `Number.MAX_SAFE_INTEGER`, where it
 *   would no longer be exact.
 */
export function addQuantities(a: Quantity, b: Quantity): Quantity {
  return toQuantity(a + b, 'sum')
}

/**
 * Subtracts a quantity from a larger or equal one. An inventory never goes below zero, so a rule
 * that takes units checks first that they are there; taking more is a bug.
 *
 * @param a The quantity to take from.
 * @param b The quantity to take, at most `a`.
 * @returns `a - b`.
 * @throws DomainError `invalid_quantity` when `b` is larger than `a`.
 */
export function subtractQuantities(a: Quantity, b: Quantity): Quantity {
  return toQuantity(a - b, 'difference')
}

/**
 * A resource that is consumed continuously (ADR-0007, section 6): the whole units held, and the
 * part of a unit that has already left `amount` and is not consumed yet. Together they make the
 * fuel `amount * 1 000 000 + remainderMillionths`, in millionths of a unit.
 */
export interface ContinuousStock {
  /** Whole units held. They are the inventory amount of the resource. */
  readonly amount: Quantity
  /** Consumption remainder, in millionths of a unit, from 0 to 999 999. */
  readonly remainderMillionths: number
}

/**
 * Checks that a value is a whole number of at least zero within the safe integer range.
 *
 * @throws DomainError `invalid_quantity` when it is not.
 */
function assertWhole(value: number, name: string): void {
  if (!Number.isSafeInteger(value) || value < 0) {
    throw new DomainError(
      'invalid_quantity',
      `${name} must be a whole number of at least 0, got ${String(value)}`,
    )
  }
}

/**
 * Consumes a resource at a constant rate for a time, as ADR-0007, section 6, specifies:
 *
 * ```text
 * F = amount * 1 000 000 + remainder        burned = min(F, rate * elapsed)
 * amount' = floor((F - burned) / 1 000 000)   remainder' = (F - burned) mod 1 000 000
 * ```
 *
 * A unit leaves `amount` at the first millisecond in which it starts to burn, so `amount` never
 * shows a unit that is partly consumed. The arithmetic is exact (it runs on plain numbers while
 * they stay in the safe integer range, and on `bigint` beyond it, where the fuel of a large amount
 * lies), so consuming for `t1` and then for `t2`
 * gives the same stock as consuming for `t1 + t2` at once. Consumption stops at an empty stock:
 * the result is never negative.
 *
 * @param stock Units and remainder before.
 * @param rateMillionthsPerMs Rate in millionths of a unit per millisecond, which is the config rate
 *   in thousandths of a unit per second (see `MILLIONTHS_PER_UNIT`). A whole number of at least 0.
 * @param elapsedMs Time consumed, in whole milliseconds of at least 0.
 * @returns Units and remainder after.
 * @throws DomainError `invalid_quantity` when an input is not a whole number of at least zero or the
 *   remainder is not below `MILLIONTHS_PER_UNIT`.
 */
export function consumeContinuously(
  stock: ContinuousStock,
  rateMillionthsPerMs: number,
  elapsedMs: number,
): ContinuousStock {
  toQuantity(stock.amount, 'amount')
  assertWhole(stock.remainderMillionths, 'remainder')
  if (stock.remainderMillionths >= MILLIONTHS_PER_UNIT) {
    throw new DomainError(
      'invalid_quantity',
      `remainder must be below ${String(MILLIONTHS_PER_UNIT)} millionths, got ${String(stock.remainderMillionths)}`,
    )
  }
  assertWhole(rateMillionthsPerMs, 'rate')
  assertWhole(elapsedMs, 'elapsed time')
  return consumeCheckedStock(stock, rateMillionthsPerMs, elapsedMs)
}

/**
 * `consumeContinuously` without its checks, for a caller whose values are already valid: a whole
 * amount and remainder of a valid stock, and a whole rate and time of at least zero. The station
 * simulation's working copy of a station calls it once per instant of a long run, where the checks
 * would cost more than the burn.
 *
 * @param stock Units and remainder before, valid.
 * @param rateMillionthsPerMs Whole millionths of a unit per millisecond.
 * @param elapsedMs Whole milliseconds.
 * @returns Units and remainder after.
 */
export function consumeCheckedStock(
  stock: ContinuousStock,
  rateMillionthsPerMs: number,
  elapsedMs: number,
): ContinuousStock {
  // In the safe integer range plain numbers are exact, and much cheaper than `bigint`.
  const fuelNumber = stock.amount * MILLIONTHS_PER_UNIT + stock.remainderMillionths
  const demandNumber = rateMillionthsPerMs * elapsedMs
  if (Number.isSafeInteger(fuelNumber) && Number.isSafeInteger(demandNumber)) {
    const left = demandNumber >= fuelNumber ? 0 : fuelNumber - demandNumber
    const remainderMillionths = left % MILLIONTHS_PER_UNIT
    return {
      amount: ((left - remainderMillionths) / MILLIONTHS_PER_UNIT) as Quantity,
      remainderMillionths,
    }
  }

  const scale = BigInt(MILLIONTHS_PER_UNIT)
  const fuel = BigInt(stock.amount) * scale + BigInt(stock.remainderMillionths)
  const demand = BigInt(rateMillionthsPerMs) * BigInt(elapsedMs)
  const left = demand >= fuel ? 0n : fuel - demand

  return {
    // The fuel only falls, so the units left are at most the units before: a valid quantity.
    amount: Number(left / scale) as Quantity,
    remainderMillionths: Number(left % scale),
  }
}
