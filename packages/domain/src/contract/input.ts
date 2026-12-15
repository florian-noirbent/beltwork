import { DomainError } from '../errors.js'

/**
 * Checks shared by the contract rules. Each throws `invalid_contract_input`, so every rule refuses
 * the same values with the same error.
 */

/**
 * Checks that a value is a whole number in a range, as a safe integer.
 *
 * @param value Value to check.
 * @param name Name of the value, for the message.
 * @param min Smallest allowed value.
 * @param max Largest allowed value, `Number.MAX_SAFE_INTEGER` by default.
 * @throws DomainError `invalid_contract_input` when it is not.
 */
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

/**
 * `floor(numerator / denominator)` for whole numbers, computed exactly: the remainder of two safe
 * integers is exact, so the result never suffers the rounding of a floating-point quotient.
 *
 * @param numerator Whole number of at least zero, at most `Number.MAX_SAFE_INTEGER`.
 * @param denominator Whole number of at least 1.
 * @throws DomainError `invalid_contract_input` when the numerator, often a product, is not a safe
 *   integer.
 */
export function floorDiv(numerator: number, denominator: number): number {
  assertWholeInRange(numerator, 'numerator', 0)
  return (numerator - (numerator % denominator)) / denominator
}

/**
 * `ceil(numerator / denominator)` for whole numbers, computed exactly (see `floorDiv`).
 *
 * @param numerator Whole number of at least zero, at most `Number.MAX_SAFE_INTEGER`.
 * @param denominator Whole number of at least 1.
 * @throws DomainError `invalid_contract_input` when the numerator is not a safe integer.
 */
export function ceilDiv(numerator: number, denominator: number): number {
  const quotient = floorDiv(numerator, denominator)
  return numerator % denominator === 0 ? quotient : quotient + 1
}
