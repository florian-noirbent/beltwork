import { describe, expect, it } from 'vitest'
import { DomainError, isDomainError } from './errors.js'

describe('DomainError', () => {
  it('carries its code, its message and its class name', () => {
    const error = new DomainError('invalid_level', 'level must be at least 1')
    expect(error).toBeInstanceOf(Error)
    expect(error.code).toBe('invalid_level')
    expect(error.message).toBe('level must be at least 1')
    expect(error.name).toBe('DomainError')
  })

  it('uses the code as the message when none is given', () => {
    expect(new DomainError('invalid_level').message).toBe('invalid_level')
  })

  it('isDomainError recognises domain errors only', () => {
    expect(isDomainError(new DomainError('invalid_level'))).toBe(true)
    expect(isDomainError(new Error('invalid_level'))).toBe(false)
    expect(isDomainError({ code: 'invalid_level' })).toBe(false)
  })
})
