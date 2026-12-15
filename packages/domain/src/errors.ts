/**
 * Every code a domain rule can throw. Each new rule that throws adds its code here, and the API
 * must then decide how to answer it (`apps/api/src/errors/domain-error.ts`): the mapping table
 * there is a `Record` over this union, so it does not compile until the new code is placed.
 *
 * - `invalid_level`: a building level that is not a whole number of at least 1 was given to a
 *   rule that reads a level (`evaluateStat`, `constructionCost`, `constructionDurationMs`,
 *   `constructionBlockers`). Levels come from the database, so this is a bug, not a player error.
 * - `invalid_prerequisite`: a building prerequisite that does not have the form
 *   `<building_id>:<level>` was given to a rule that parses it (`parsePrerequisite`). The catalog
 *   refuses such a config at boot, so this is a bug, not a player error.
 */
export const DOMAIN_ERROR_CODES = ['invalid_level', 'invalid_prerequisite'] as const

/** A code from `DOMAIN_ERROR_CODES`. */
export type DomainErrorCode = (typeof DOMAIN_ERROR_CODES)[number]

/**
 * A rule of the domain refused its input. It carries a stable `code` and nothing about HTTP: the
 * API maps the code to an `ApiError` code at its HTTP edge, and a code it does not map answers
 * `500 internal_error`.
 *
 * @example
 * throw new DomainError('invalid_level', 'level must be a whole number of at least 1, got 0')
 */
export class DomainError<Code extends DomainErrorCode = DomainErrorCode> extends Error {
  /** Machine-readable reason, from `DOMAIN_ERROR_CODES`. */
  readonly code: Code

  /**
   * @param code Reason of the failure.
   * @param message Description for logs. Never sent to a client.
   */
  constructor(code: Code, message: string = code) {
    super(message)
    this.name = new.target.name
    this.code = code
  }
}

/**
 * Checks whether a thrown value is a `DomainError`.
 *
 * @param error Any thrown value.
 * @returns `true` for a `DomainError` or one of its subclasses.
 */
export function isDomainError(error: unknown): error is DomainError {
  return error instanceof DomainError
}
