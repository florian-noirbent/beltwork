import {
  API_ERROR_STATUS,
  type ApiErrorCode,
  type ApiErrorDetail,
  type ApiErrorResponse,
  type ApiErrorStatus,
  type DetailedErrorCode,
} from '@beltwork/contracts'

/**
 * Codes that no route or service throws, because a hook or the error handler sends them outside any
 * handler (`http/error-handler.ts`, `http/rate-limit.ts`, `http/security.ts`).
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
  'app_outdated',
] as const satisfies readonly ApiErrorCode[]

type ReservedErrorCode = (typeof RESERVED_ERROR_CODES)[number]

export type ThrowableErrorCode = Exclude<ApiErrorCode, ReservedErrorCode>

/** Every code that carries no `details`. */
export type PlainErrorCode = Exclude<ThrowableErrorCode, DetailedErrorCode>

/**
 * Requires `details` for a code of `DETAILED_ERROR_CODES` and forbids it for any other. A code type
 * that mixes both accepts no arguments at all.
 */
type ApiErrorDetailsArgs<Code extends ThrowableErrorCode> = [Code] extends [DetailedErrorCode]
  ? [details: ApiErrorDetail[]]
  : [Code] extends [PlainErrorCode]
    ? []
    : never

/**
 * An expected failure of a request. The error handler answers it with the status of its code, so
 * services and routes never choose an HTTP status.
 */
export class ApiError<Code extends ThrowableErrorCode = ThrowableErrorCode> extends Error {
  readonly code: Code

  readonly status: ApiErrorStatus

  readonly body: ApiErrorResponse

  constructor(code: Code, ...[details]: ApiErrorDetailsArgs<Code>) {
    super(code)
    this.name = new.target.name
    this.code = code
    this.status = API_ERROR_STATUS[code]
    this.body = details ? { error: code, details } : { error: code }
  }
}

export function isApiError(error: unknown): error is ApiError {
  return error instanceof ApiError
}
