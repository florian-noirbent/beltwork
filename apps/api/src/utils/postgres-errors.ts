import { ApiError, type PlainErrorCode } from '../errors/api-error.js'

export const POSTGRES_UNIQUE_VIOLATION = '23505'

type PostgresErrorFields = {
  code?: unknown
  constraint?: unknown
  cause?: unknown
}

/**
 * Drizzle adds one level (`DrizzleQueryError` around the `pg` error). The margin covers a caller
 * that wraps the error again.
 */
const MAX_CAUSE_DEPTH = 3

function readPostgresErrorFields(error: unknown): PostgresErrorFields {
  return typeof error === 'object' && error !== null ? error : {}
}

/**
 * Drizzle keeps the PostgreSQL `code` and `constraint` on `cause`, so the whole chain is inspected.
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
 * Turns a unique constraint violation into an `ApiError` with `code`. Any other error is rethrown.
 */
export async function throwOnUniqueViolation<T>(
  code: PlainErrorCode,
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
