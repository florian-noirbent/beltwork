import { STATUS_CODES } from 'node:http'
import type { Socket } from 'node:net'
import {
  API_ERROR_STATUS,
  type ApiErrorCode,
  type ApiErrorDetail,
  type ApiErrorResponse,
  type ApiErrorStatus,
  type DetailedErrorCode,
} from '@beltwork/contracts'
import {
  errorCodes,
  type ConnectionError,
  type FastifyInstance,
  type FastifyReply,
  type FastifyRequest,
} from 'fastify'
import { isApiError } from '../errors/api-error.js'

/**
 * The one place where the API turns an error into a response. Routes and services throw; they
 * never pick a status. Every error response uses the envelope `{ error, details? }`:
 *
 * - `ApiError`: its `status` and `body`, which come from its code.
 * - Fastify errors caused by the request before a handler runs (`FASTIFY_REQUEST_ERRORS`): the
 *   code listed there; `invalid_payload` carries one detail with the Fastify code and message.
 * - No route for the method and path: `404 not_found`.
 * - A request the HTTP server cannot parse, before Fastify sees it (`answerClientError`):
 *   `400 invalid_payload`, `408 request_timeout` or `431 request_header_too_large`.
 * - Anything else is a bug or an outage: it is logged with the request id, and the client gets
 *   `500 internal_error` with no message, stack or SQL.
 *
 * A hook that answers a request itself with an error code (the rate limit's `429 rate_limited`,
 * the origin check's `403 origin_not_allowed`) sends it with `sendErrorCode`, through the same
 * path.
 *
 * The body is serialized here and sent as a string, so Fastify's serializer never runs on the
 * error path: when it fails, Fastify falls back to its default error handler, whose body carries
 * the error message.
 */

/** Status and body of an error response. */
export type ErrorResponse = {
  status: ApiErrorStatus
  body: ApiErrorResponse
}

/**
 * Builds an error response with the status of its code.
 *
 * @param code Error code.
 * @param details Issues to send, for `invalid_payload`.
 * @returns Status and envelope.
 */
function errorResponse(code: ApiErrorCode, details?: ApiErrorDetail[]): ErrorResponse {
  return {
    status: API_ERROR_STATUS[code],
    body: details ? { error: code, details } : { error: code },
  }
}

/** Response to an unexpected error. */
export const INTERNAL_ERROR_RESPONSE = errorResponse('internal_error')

/** Response to a request no route matches. */
export const NOT_FOUND_RESPONSE = errorResponse('not_found')

/** Content type of every error response. */
const JSON_CONTENT_TYPE = 'application/json; charset=utf-8'

/** `INTERNAL_ERROR_RESPONSE` serialized once, for when a body cannot be serialized. */
const INTERNAL_ERROR_JSON = JSON.stringify(INTERNAL_ERROR_RESPONSE.body)

/**
 * Fastify errors that a request causes before any handler runs, and the code each answers. They
 * are the only Fastify errors a client can trigger: routes validate their inputs with the
 * contract schemas, not with Fastify schemas.
 */
const FASTIFY_REQUEST_ERRORS = [
  [errorCodes.FST_ERR_CTP_INVALID_JSON_BODY, 'invalid_payload'],
  [errorCodes.FST_ERR_CTP_EMPTY_JSON_BODY, 'invalid_payload'],
  [errorCodes.FST_ERR_CTP_INVALID_CONTENT_LENGTH, 'invalid_payload'],
  [errorCodes.FST_ERR_BAD_URL, 'invalid_payload'],
  [errorCodes.FST_ERR_CTP_BODY_TOO_LARGE, 'payload_too_large'],
  [errorCodes.FST_ERR_CTP_INVALID_MEDIA_TYPE, 'unsupported_media_type'],
] as const satisfies ReadonlyArray<
  readonly [(typeof errorCodes)[keyof typeof errorCodes], ApiErrorCode]
>

/**
 * Maps an error to its response, when the error is expected.
 *
 * @param error Value thrown while handling a request.
 * @returns The response, or `undefined` for an unexpected error, which answers
 * `INTERNAL_ERROR_RESPONSE`. An unknown error answers `500` even when it carries a `4xx`
 * `statusCode`: only the errors listed here are known to be the client's fault.
 */
export function toErrorResponse(error: unknown): ErrorResponse | undefined {
  if (isApiError(error)) {
    return { status: error.status, body: error.body }
  }

  for (const [FastifyErrorClass, code] of FASTIFY_REQUEST_ERRORS) {
    if (error instanceof FastifyErrorClass) {
      return code === 'invalid_payload'
        ? errorResponse(code, [{ code: error.code, message: error.message }])
        : errorResponse(code)
    }
  }

  return undefined
}

/**
 * Sends an error response through Fastify, with its body serialized here. A body JSON cannot
 * carry (a `BigInt` in `details`) is logged and answered `500 internal_error`.
 *
 * @param request Request that failed, for its logger.
 * @param reply Reply to send.
 * @param response Status and body to send.
 */
function sendResponse(request: FastifyRequest, reply: FastifyReply, response: ErrorResponse) {
  let status = response.status
  let json: string
  try {
    json = JSON.stringify(response.body)
  } catch (error) {
    request.log.error({ err: error }, 'error response body cannot be serialized')
    status = INTERNAL_ERROR_RESPONSE.status
    json = INTERNAL_ERROR_JSON
  }

  void reply.code(status).type(JSON_CONTENT_TYPE).send(json)
}

/**
 * Sends the error response of a code, with the status `API_ERROR_STATUS` gives it, through the
 * path the error handler uses. For a hook that answers the request itself, before any handler
 * runs: `return sendErrorCode(request, reply, 'rate_limited')`.
 *
 * @param request Request to answer, for its logger.
 * @param reply Reply to send.
 * @param code Error code. Not one of `DETAILED_ERROR_CODES`, whose envelope needs `details`.
 * @returns The reply, sent.
 */
export function sendErrorCode(
  request: FastifyRequest,
  reply: FastifyReply,
  code: Exclude<ApiErrorCode, DetailedErrorCode>,
): FastifyReply {
  sendResponse(request, reply, errorResponse(code))
  return reply
}

/**
 * Sends the error response of an error, and logs the unexpected ones with the request id (the
 * request logger carries it as `reqId`). Used as the Fastify error handler and as its
 * `frameworkErrors` option.
 *
 * Limit: Fastify calls this handler once per request. When sending its response fails (an
 * `onSend` hook throws on it), Fastify answers with its default error handler instead, whose body
 * is `{ statusCode, error, message }` with the hook error's message. The API registers no `onSend`
 * hook. A body this handler cannot serialize is not such a failure: `sendResponse` answers it.
 *
 * @param error Value thrown while handling the request.
 * @param request Request that failed.
 * @param reply Reply to send.
 */
export function sendErrorResponse(
  error: unknown,
  request: FastifyRequest,
  reply: FastifyReply,
): void {
  let response = toErrorResponse(error)
  if (!response) {
    request.log.error({ err: error }, 'unexpected error while handling the request')
    response = INTERNAL_ERROR_RESPONSE
  }

  sendResponse(request, reply, response)
}

/**
 * Response to a request the HTTP server could not parse, by the code Node gives the error.
 *
 * @param error Error of Node's HTTP parser or server.
 * @returns Status and envelope.
 */
export function clientErrorResponse(error: ConnectionError): ErrorResponse {
  switch (error.code) {
    case 'ERR_HTTP_REQUEST_TIMEOUT':
      return errorResponse('request_timeout')
    case 'HPE_HEADER_OVERFLOW':
      return errorResponse('request_header_too_large')
    default:
      return errorResponse('invalid_payload', [
        { code: error.code, message: 'The request is not valid HTTP' },
      ])
  }
}

/**
 * Answers a request the HTTP server could not parse (malformed HTTP, headers over the size
 * limit, a timeout) with the error envelope, then closes the connection, as Fastify's default
 * `clientErrorHandler` does with its own body. No request exists yet, so no hook runs and no
 * CORS header is sent. Pass it as the `clientErrorHandler` option of `Fastify()`.
 *
 * @param error Error of Node's HTTP parser or server.
 * @param socket Connection of the request.
 */
export function answerClientError(error: ConnectionError, socket: Socket): void {
  // A reset connection is already destroyed: there is no one to answer.
  if (error.code === 'ECONNRESET' || socket.destroyed) {
    return
  }

  if (socket.writable) {
    const { status, body } = clientErrorResponse(error)
    const json = JSON.stringify(body)
    socket.write(
      `HTTP/1.1 ${status} ${STATUS_CODES[status]}\r\n` +
        `Content-Type: ${JSON_CONTENT_TYPE}\r\n` +
        `Content-Length: ${Buffer.byteLength(json)}\r\n` +
        'Connection: close\r\n\r\n' +
        json,
    )
  }
  socket.destroy(error)
}

/**
 * Installs the error handler and the not-found handler on the root instance, so they apply to
 * every route. Errors Fastify raises before routing (an invalid URL) bypass both, and requests
 * the HTTP server cannot parse never reach Fastify: pass `sendErrorResponse` as the
 * `frameworkErrors` option of `Fastify()` and `answerClientError` as its `clientErrorHandler`.
 *
 * @param app Root Fastify instance.
 */
export function registerErrorHandler(app: FastifyInstance): void {
  app.setErrorHandler(sendErrorResponse)
  app.setNotFoundHandler((request, reply) => {
    sendResponse(request, reply, NOT_FOUND_RESPONSE)
  })
}
