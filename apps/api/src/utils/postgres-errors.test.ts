import { DrizzleQueryError } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { POSTGRES_UNIQUE_VIOLATION, isUniqueViolation } from './postgres-errors.js'

function postgresError(fields: { code: string; constraint?: string }): Error {
  return Object.assign(new Error('duplicate key value violates unique constraint'), fields)
}

describe('isUniqueViolation', () => {
  it('detects SQLSTATE 23505 on the error itself', () => {
    expect(isUniqueViolation(postgresError({ code: POSTGRES_UNIQUE_VIOLATION }))).toBe(true)
  })

  it('rejects other SQLSTATE codes', () => {
    // 23503: foreign key violation.
    expect(isUniqueViolation(postgresError({ code: '23503' }))).toBe(false)
  })

  it('rejects values that are not query errors', () => {
    expect(isUniqueViolation(new Error('boom'))).toBe(false)
    expect(isUniqueViolation('23505')).toBe(false)
    expect(isUniqueViolation(null)).toBe(false)
    expect(isUniqueViolation(undefined)).toBe(false)
  })

  it('matches the constraint name when one is given', () => {
    const error = postgresError({
      code: POSTGRES_UNIQUE_VIOLATION,
      constraint: 'players_email_unique',
    })

    expect(isUniqueViolation(error, 'players_email_unique')).toBe(true)
    expect(isUniqueViolation(error, 'stations_player_id_unique')).toBe(false)
  })

  it('rejects a constraint filter when the error names no constraint', () => {
    const error = postgresError({ code: POSTGRES_UNIQUE_VIOLATION })

    expect(isUniqueViolation(error, 'players_email_unique')).toBe(false)
  })

  // Known gap: fix/unique-violation-detection makes this detect the wrapped error.
  it('does not yet detect a violation wrapped in DrizzleQueryError', () => {
    const wrapped = new DrizzleQueryError(
      'insert into "players" ...',
      [],
      postgresError({ code: POSTGRES_UNIQUE_VIOLATION, constraint: 'players_email_unique' }),
    )

    expect(isUniqueViolation(wrapped)).toBe(false)
    expect(isUniqueViolation(wrapped, 'players_email_unique')).toBe(false)
  })
})
