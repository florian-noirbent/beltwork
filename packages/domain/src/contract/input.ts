import { DomainError } from '../errors.js'

/** Checks shared by the contract rules. */

export function assertWholeInRange(
  value: number,
  name: string,
  min: number,
  max: number = Number.MAX_SAFE_INTEGER,
): void {
  if (!Number.isSafeInteger(value) || value < min || value > max) {
    throw new DomainError(
      'invalid_contract_input',
      `${name} must be a whole number in [${String(min)}, ${String(max)}], got ${String(value)}`,
    )
  }
}

/** Exact, unlike a floating-point quotient: the remainder of two safe integers is exact. */
export function floorDiv(numerator: number, denominator: number): number {
  assertWholeInRange(numerator, 'numerator', 0)
  return (numerator - (numerator % denominator)) / denominator
}

/** Exact, like `floorDiv`. */
export function ceilDiv(numerator: number, denominator: number): number {
  const quotient = floorDiv(numerator, denominator)
  return numerator % denominator === 0 ? quotient : quotient + 1
}
