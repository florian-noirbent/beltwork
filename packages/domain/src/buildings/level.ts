import { DomainError } from '../errors.js'

export function assertBuildingLevel(level: number): void {
  if (!Number.isInteger(level) || level < 1) {
    throw new DomainError(
      'invalid_level',
      `level must be a whole number of at least 1, got ${String(level)}`,
    )
  }
}
