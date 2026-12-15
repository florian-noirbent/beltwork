import { DomainError } from '../errors.js'

/**
 * Checks that a value is a building level: a whole number of at least 1. Rules that read a level
 * call it first, so they all refuse the same values with the same error.
 *
 * @param level Value to check.
 * @throws DomainError `invalid_level` when `level` is not a whole number of at least 1.
 */
export function assertBuildingLevel(level: number): void {
  if (!Number.isInteger(level) || level < 1) {
    throw new DomainError(
      'invalid_level',
      `level must be a whole number of at least 1, got ${String(level)}`,
    )
  }
}
