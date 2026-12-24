import {
  API_ERROR_STATUS,
  type ApiErrorCode,
  type ApiErrorDetail,
  type ApiErrorResponse,
  type ApiErrorStatus,
  type DetailedErrorCode,
} from '@beltwork/contracts'

/**
 * Codes no route or service throws, because the API sends them outside any handler:
 *
 * - The error handler (`http/error-handler.ts`) sends `not_found`, `payload_too_large`,
 *   `unsupported_media_type`, `request_timeout`, `request_header_too_large` and
 *   `internal_error`, for failures outside any route contract: no route, a body or request the
 *   server cannot read, an unexpected error (`requestErrorResponses`). A handler that cannot go on
 *   for a reason no contract declares has a bug, which answers `500 internal_error` through the
 *   unexpected-error path, with a log line.
 * - The rate-limit hook (`http/rate-limit.ts`) sends `rate_limited`, before the handler runs.
 *   The contracts of the rate-limited routes declare it, but a handler throwing it would claim a
 *   budget the hook did not count.
 * - The origin check (`http/security.ts`) sends `origin_not_allowed`, before the handler runs, for
 *   every route (`requestErrorResponses`).
 *
 * `invalid_payload` is not one of them: routes throw it for their own input rules (account
 * settings, journal cursor) and `registerContractRoute` for contract validation, and every route
 * that reads an input declares it.
 */
export const RESERVED_ERROR_CODES = [
  'not_found',
  'payload_too_large',
  'unsupported_media_type',
  'request_timeout',
  'request_header_too_large',
  'internal_error',
  'rate_limited',
  'origin_not_allowed',
] as const satisfies readonly ApiErrorCode[]

/** A code no handler throws, from `RESERVED_ERROR_CODES`. */
export type ReservedErrorCode = (typeof RESERVED_ERROR_CODES)[number]

/** A code that routes and services can throw with an `ApiError`. */
export type ThrowableErrorCode = Exclude<ApiErrorCode, ReservedErrorCode>

/** A code that routes and services throw without `details`: every code not in `DETAILED_ERROR_CODES`. */
export type PlainErrorCode = Exclude<ThrowableErrorCode, DetailedErrorCode>

/**
 * Arguments that follow the code: `details` is required for a code of `DETAILED_ERROR_CODES`
 * (`invalid_payload`, the trade refusals that say what would be accepted and the chat bans), whose contract
 * schemas require it, and not accepted for any other code, whose contract schemas have none. A
 * code type that mixes both (`'invalid_payload' | 'station_not_found'`) accepts no arguments at
 * all, so the constructor cannot be called with it. The shape of the details of each code is the
 * route contract's: `registerContractRoute` answers `500` for a body its contract does not accept.
 */
type ApiErrorDetailsArgs<Code extends ThrowableErrorCode> = [Code] extends [DetailedErrorCode]
  ? [details: ApiErrorDetail[]]
  : [Code] extends [PlainErrorCode]
    ? []
    : never

/**
 * An expected failure of a request, with a stable code from `API_ERROR_CODES`. It belongs to the
 * HTTP edge: its code is one the route contracts declare, and the error handler
 * (`http/error-handler.ts`) answers it with `status` and `body`.
 *
 * Services and routes throw it; they never choose an HTTP status. `registerContractRoute` turns
 * one whose code the route's contract does not declare into an unexpected error (`500`).
 *
 * @example
 * throw new ApiError('station_not_found')
 * throw new ApiError('invalid_payload', [{ message: 'email and password must be provided together' }])
 */
export class ApiError<Code extends ThrowableErrorCode = ThrowableErrorCode> extends Error {
  /** Machine-readable code, sent as `error` in the envelope. */
  readonly code: Code

  /** Status of the response: the one `API_ERROR_STATUS` gives the code. */
  readonly status: ApiErrorStatus

  /** Envelope of the response: `{ error: code }`, plus `details` for a code that carries them. */
  readonly body: ApiErrorResponse

  constructor(code: Code, ...[details]: ApiErrorDetailsArgs<Code>) {
    super(code)
    this.name = new.target.name
    this.code = code
    this.status = API_ERROR_STATUS[code]
    this.body = details ? { error: code, details } : { error: code }
  }
}

/**
 * Checks whether a thrown value is an `ApiError`. Unlike `instanceof`, which narrows to
 * `ApiError<any>`, it narrows to an `ApiError` whose code is any `ThrowableErrorCode`.
 *
 * @param error Value thrown while handling a request.
 * @returns `true` for an `ApiError` or one of its subclasses.
 */
export function isApiError(error: unknown): error is ApiError {
  return error instanceof ApiError
}
