import { expect } from 'vitest'
import { DomainError, type DomainErrorCode } from '../errors.js'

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
