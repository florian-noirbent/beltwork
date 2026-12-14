import type { INVALID_PAYLOAD_ERROR_CODE } from '@beltwork/contracts'
import { ApiError, type ThrowableErrorCode } from '../errors/api-error.js'

/**
 * SQLSTATE code PostgreSQL reports for a unique constraint violation.
 */
export const POSTGRES_UNIQUE_VIOLATION = '23505'

type PostgresErrorFields = {
  code?: unknown
  constraint?: unknown
  cause?: unknown
}

/**
 * How many errors of a `cause` chain to inspect. Drizzle adds one level (`DrizzleQueryError`
 * around the `pg` error); the margin covers a caller that wraps the error again.
 */
const MAX_CAUSE_DEPTH = 3

function readPostgresErrorFields(error: unknown): PostgresErrorFields {
  return typeof error === 'object' && error !== null ? error : {}
}

/**
 * Checks whether an error thrown by a query is a PostgreSQL unique constraint violation.
 *
 * @param error Value caught from a query.
 * @param constraint Optional constraint name the violation must come from.
 * @returns `true` when the error, or an error on its `cause` chain, has SQLSTATE `23505` (and the
 * given constraint, if any).
 * @remarks Drizzle 0.44 wraps driver errors in `DrizzleQueryError` and keeps the PostgreSQL
 * `code` and `constraint` on `cause`, so the `cause` chain is inspected as well as the error
 * itself.
 */
export function isUniqueViolation(error: unknown, constraint?: string): boolean {
  let current: unknown = error
  for (let depth = 0; depth <= MAX_CAUSE_DEPTH && current !== undefined; depth += 1) {
    const fields = readPostgresErrorFields(current)
    if (fields.code === POSTGRES_UNIQUE_VIOLATION) {
      return constraint === undefined || fields.constraint === constraint
    }
    current = fields.cause
  }

  return false
}

/**
 * Awaits a query and turns a unique constraint violation into an `ApiError`, so the error
 * handler answers it with the status of `code`. Any other error is rethrown as it is.
 *
 * @param code Error code that the violation means for this query, such as `email_already_used`.
 * @param query Query to run (a Drizzle query builder or any promise).
 * @returns The result of the query.
 * @throws ApiError with `code` when `isUniqueViolation` matches the error.
 */
export async function throwOnUniqueViolation<T>(
  code: Exclude<ThrowableErrorCode, typeof INVALID_PAYLOAD_ERROR_CODE>,
  query: PromiseLike<T>,
): Promise<T> {
  try {
    return await query
  } catch (error) {
    if (isUniqueViolation(error)) {
      throw new ApiError(code)
    }
    throw error
  }
}
