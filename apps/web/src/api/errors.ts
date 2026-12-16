import type { ApiErrorCode, RouteContract } from '@beltwork/contracts'
import type { z } from 'zod'

/**
 * The API answered with an error status whose body matches the route contract, for example
 * `409 google_identity_in_use`. This is an expected outcome that the caller may handle by code.
 */
export class ApiRequestError extends Error {
  override readonly name = 'ApiRequestError'
  /** Contract of the route that was called. */
  readonly route: RouteContract
  /** HTTP status of the response. */
  readonly status: number
  /**
   * Error code of the `{ error }` envelope, or `null` when the declared body is not the envelope
   * or the status is one no contract declares (such as a proxy's `502`).
   */
  readonly code: ApiErrorCode | null
  /**
   * The body as the route's schema for the status parsed it, such as the `details` of a
   * `409 price_moved`, or `null` for a status no contract declares. A caller that reads the
   * details parses it again with the schema of its error.
   */
  readonly body: unknown

  /**
   * @param route Contract of the route that was called.
   * @param status HTTP status of the response.
   * @param code Error code of the `{ error }` envelope, or `null` when the declared body is not
   *   the envelope or the status is one no contract declares (such as a proxy's `502`).
   * @param body The parsed body, or `null` (the default) when there is none to keep.
   */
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
 * The API answered with a body that does not match the route contract: a success body that fails
 * its schema, a status the contract does not declare, a declared error status with another body,
 * or a body that is not JSON. The client and the API disagree on the wire format, so the caller
 * must not use the response. `issues` lists what failed, for logs and tests.
 */
export class ApiContractError extends Error {
  override readonly name = 'ApiContractError'
  /** Contract of the route that was called. */
  readonly route: RouteContract
  /** HTTP status of the response. */
  readonly status: number
  /** Schema issues of the body, or one issue that says why it could not be checked. */
  readonly issues: readonly z.core.$ZodIssue[]

  /**
   * @param route Contract of the route that was called.
   * @param status HTTP status of the response.
   * @param issues Schema issues of the body, or one issue that says why it could not be checked.
   */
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

/**
 * Reads the error code of an error thrown by an API call.
 *
 * @param error Anything caught from an API call.
 * @returns The envelope code of an `ApiRequestError`, otherwise `null`.
 */
export function apiErrorCodeOf(error: unknown): ApiErrorCode | null {
  return error instanceof ApiRequestError ? error.code : null
}
