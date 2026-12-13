/**
 * SQLSTATE code PostgreSQL reports for a unique constraint violation.
 */
export const POSTGRES_UNIQUE_VIOLATION = '23505'

type PostgresErrorFields = {
  code?: unknown
  constraint?: unknown
}

function readPostgresErrorFields(error: unknown): PostgresErrorFields {
  return typeof error === 'object' && error !== null ? error : {}
}

/**
 * Checks whether an error thrown by a query is a PostgreSQL unique constraint violation.
 *
 * @param error Value caught from a query.
 * @param constraint Optional constraint name the violation must come from.
 * @returns `true` when the error has SQLSTATE `23505` (and the given constraint, if any).
 * @remarks Reads `code` and `constraint` from the error itself, as the call sites did before this
 * helper existed. Drizzle 0.44 wraps driver errors in `DrizzleQueryError` and keeps the
 * PostgreSQL fields on `cause`, so this check does not match those errors yet. Reading `cause` is
 * a behaviour change (500 responses become 409) and is made on its own branch,
 * `fix/unique-violation-detection`.
 */
export function isUniqueViolation(error: unknown, constraint?: string): boolean {
  const fields = readPostgresErrorFields(error)
  if (fields.code !== POSTGRES_UNIQUE_VIOLATION) {
    return false
  }

  return constraint === undefined || fields.constraint === constraint
}
