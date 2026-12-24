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
 * The one place where the API turns an error into a response. An expected error is answered with
 * its code. Anything else is logged and answers `500 internal_error` without a message, stack or
 * SQL.
 *
 * The body is serialized here, so Fastify's serializer never runs on the error path: when that
 * fails, Fastify's default error handler sends the error message.
 */

type ErrorResponse = {
  status: ApiErrorStatus
  body: ApiErrorResponse
}

function errorResponse(code: ApiErrorCode, details?: ApiErrorDetail[]): ErrorResponse {
  return {
    status: API_ERROR_STATUS[code],
    body: details ? { error: code, details } : { error: code },
  }
}

const INTERNAL_ERROR_RESPONSE = errorResponse('internal_error')

const NOT_FOUND_RESPONSE = errorResponse('not_found')

const JSON_CONTENT_TYPE = 'application/json; charset=utf-8'

/** For when a body cannot be serialized. */
const INTERNAL_ERROR_JSON = JSON.stringify(INTERNAL_ERROR_RESPONSE.body)

/** The only Fastify errors a client can trigger, and the code each answers. */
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

/** `undefined` for an unexpected error. */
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
 * A body that JSON cannot carry (a `BigInt` in `details`) is logged and answered `500
 * internal_error`.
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
 * For a hook that answers the request itself: `return sendErrorCode(request, reply,
 * 'rate_limited')`.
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
 * Logs the unexpected errors with the request id. Used as the Fastify error handler and as its
 * `frameworkErrors` option.
 *
 * When an `onSend` hook throws on this response, Fastify's default error handler sends the error
 * message instead. The API registers no such hook.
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
 * Answers a request the HTTP server could not parse, then closes the connection. No request exists
 * yet, so no hook runs and no CORS header is sent. For the `clientErrorHandler` option of
 * `Fastify`.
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
 * For every route. Errors before routing bypass it: pass `sendErrorResponse` as the
 * `frameworkErrors` option of `Fastify` and `answerClientError` as its `clientErrorHandler`.
 */
export function registerErrorHandler(app: FastifyInstance): void {
  app.setErrorHandler(sendErrorResponse)
  app.setNotFoundHandler((request, reply) => {
    sendResponse(request, reply, NOT_FOUND_RESPONSE)
  })
}
