import type { ApiErrorCode, RouteContract } from '@beltwork/contracts'
import type { z } from 'zod'

export class ApiRequestError extends Error {
  override readonly name = 'ApiRequestError'
  readonly route: RouteContract
  readonly status: number
  /**
   * `null` when the declared body is not the envelope, or no contract declares the status (a
   * proxy's `502`).
   */
  readonly code: ApiErrorCode | null
  /**
   * As the route's schema for the status parsed it, or `null` for a status no contract declares.
   */
  readonly body: unknown

  constructor(
    route: RouteContract,
    status: number,
    code: ApiErrorCode | null,
    body: unknown = null,
  ) {
    super(`${route.method} ${route.path} answered ${status}${code ? ` ${code}` : ''}`)
    this.route = route
    this.status = status
    this.code = code
    this.body = body
  }
}

/**
 * The API answered with something the route contract does not allow. The two disagree on the wire
 * format, so the caller must not use the response.
 */
export class ApiContractError extends Error {
  override readonly name = 'ApiContractError'
  readonly route: RouteContract
  readonly status: number
  /** Schema issues of the body, or one issue that says why it could not be checked. */
  readonly issues: readonly z.core.$ZodIssue[]

  constructor(route: RouteContract, status: number, issues: readonly z.core.$ZodIssue[]) {
    super(
      `${route.method} ${route.path} answered ${status} with a body that breaks its contract: ${issues
        .map(
          (issue) => `${issue.path.length > 0 ? issue.path.join('.') : '(body)'}: ${issue.message}`,
        )
        .join('; ')}`,
    )
    this.route = route
    this.status = status
    this.issues = issues
  }
}

export function apiErrorCodeOf(error: unknown): ApiErrorCode | null {
  return error instanceof ApiRequestError ? error.code : null
}
