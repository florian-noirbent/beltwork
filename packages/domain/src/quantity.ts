import { DomainError } from './errors.js'

declare const quantityBrand: unique symbol

/**
 * A whole number of units, from 0 to `Number.MAX_SAFE_INTEGER` (ADR-0004). The brand keeps a plain
 * `number` from being stored as an amount without `toQuantity`.
 */
export type Quantity = number & { readonly [quantityBrand]: true }

export const ZERO_QUANTITY = 0 as Quantity

/**
 * The scale of the consumption remainder (ADR-0007, section 6). A rate in thousandths of a unit per
 * second is the same number of millionths per millisecond.
 */
export const MILLIONTHS_PER_UNIT = 1_000_000

export function isQuantity(value: number): value is Quantity {
  return Number.isSafeInteger(value) && value >= 0
}

/** Throws unless the number is a valid quantity. */
export function toQuantity(value: number, name = 'quantity'): Quantity {
  if (!isQuantity(value)) {
    throw new DomainError(
      'invalid_quantity',
      `${name} must be a whole number of units from 0 to ${String(Number.MAX_SAFE_INTEGER)}, got ${String(value)}`,
    )
  }
  return value
}

export function addQuantities(a: Quantity, b: Quantity): Quantity {
  return toQuantity(a + b, 'sum')
}

/** Taking more than there is throws: the caller checks first. */
export function subtractQuantities(a: Quantity, b: Quantity): Quantity {
  return toQuantity(a - b, 'difference')
}

export interface ContinuousStock {
  readonly amount: Quantity
  /** The part of a unit that has left `amount` and is not consumed yet, from 0 to 999 999. */
  readonly remainderMillionths: number
}

function assertWhole(value: number, name: string): void {
  if (!Number.isSafeInteger(value) || value < 0) {
    throw new DomainError(
      'invalid_quantity',
      `${name} must be a whole number of at least 0, got ${String(value)}`,
    )
  }
}

/**
 * Burns a resource at a constant rate (ADR-0007, section 6). A unit leaves `amount` at the first
 * millisecond in which it starts to burn. The arithmetic is exact, so burning for `t1` and then
 * `t2` equals burning for `t1 + t2`.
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

/** `consumeContinuously` without its checks, for the hot loop of the simulation. */
export function consumeCheckedStock(
  stock: ContinuousStock,
  rateMillionthsPerMs: number,
  elapsedMs: number,
): ContinuousStock {
  // Plain numbers are exact in the safe integer range, and much cheaper than `bigint`.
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
    amount: Number(left / scale) as Quantity,
    remainderMillionths: Number(left % scale),
  }
}
