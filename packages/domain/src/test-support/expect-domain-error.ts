import { expect } from 'vitest'
import { DomainError, type DomainErrorCode } from '../errors.js'

/**
 * Asserts that an action throws a `DomainError` with a given code.
 *
 * @param action Code expected to throw.
 * @param code Expected `DomainError` code.
 */
export function expectDomainError(action: () => unknown, code: DomainErrorCode): void {
  let thrown: unknown
  try {
    action()
  } catch (error) {
    thrown = error
  }
  expect(thrown).toBeInstanceOf(DomainError)
  expect((thrown as DomainError).code).toBe(code)
}
