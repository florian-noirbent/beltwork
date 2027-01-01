import { connect } from 'node:net'
import type { AddressInfo } from 'node:net'
import {
  API_ERROR_CODES,
  API_ERROR_STATUS,
  apiErrorResponseSchema,
  DETAILED_ERROR_CODES,
  listApiRoutes,
  requestErrorResponses,
  type ApiErrorCode,
  type DetailedErrorCode,
} from '@beltwork/contracts'
import { DrizzleQueryError } from 'drizzle-orm'
import Fastify, {
  type ConnectionError,
  type FastifyInstance,
  type LightMyRequestResponse,
} from 'fastify'
import { afterEach, describe, expect, it } from 'vitest'
import type { z } from 'zod'
import { ApiError, RESERVED_ERROR_CODES, type ThrowableErrorCode } from '../errors/api-error.js'
import { REDACTED_QUERY_PARAMS, logSerializers } from '../utils/log-serializers.js'
import {
  answerClientError,
  clientErrorResponse,
  registerErrorHandler,
  sendErrorResponse,
  toErrorResponse,
} from './error-handler.js'

/**
 * Written out by hand, since clients rely on these statuses: moving a code to another status fails
 * here.
 */
const EXPECTED_STATUS: ReadonlyArray<readonly [ApiErrorCode, number]> = [
  ['invalid_payload', 400],
  ['unsupported_building_type', 400],
  ['invalid_slot_index', 400],
  ['unauthorized', 401],
  ['invalid_credentials', 401],
  ['invalid_google_token', 401],
  ['google_email_not_verified', 401],
  ['invalid_apple_token', 401],
  ['origin_not_allowed', 403],
  ['player_not_found', 404],
  ['station_not_found', 404],
  ['building_not_found', 404],
  ['asteroid_not_found', 404],
  ['operation_not_found', 404],
  ['not_found', 404],
  ['request_timeout', 408],
  ['app_outdated', 426],
  ['google_identity_in_use', 409],
  ['apple_identity_in_use', 409],
  ['email_already_used', 409],
  ['slot_occupied', 409],
  ['building_type_already_exists', 409],
  ['building_already_upgrading', 409],
  ['max_level_reached', 409],
  ['life_support_level_too_low', 409],
  ['prerequisite_not_met', 409],
  ['construction_queue_full', 409],
  ['needed_by_queue', 409],
  ['queue_item_not_found', 404],
  ['insufficient_resources', 409],
  ['construction_not_running', 409],
  ['blueprint_not_runnable_in_building', 409],
  ['building_under_construction', 409],
  ['building_level_too_low', 409],
  ['factory_job_active', 409],
  ['blueprint_not_found', 404],
  ['factory_job_not_found', 404],
  ['invalid_batch_count', 400],
  ['no_available_mining_rig', 409],
  ['asteroid_exhausted', 409],
  ['asteroid_has_rig', 409],
  ['scanner_required', 409],
  ['out_of_range', 409],
  ['scan_required', 409],
  ['storage_full', 409],
  ['insufficient_power', 409],
  ['thrusters_required', 409],
  ['operation_not_recallable', 409],
  ['wallet_not_found', 404],
  ['hub_not_found', 404],
  ['contract_week_not_found', 404],
  ['contract_not_found', 404],
  ['trade_dock_required', 409],
  ['no_free_freighter', 409],
  ['cargo_capacity_exceeded', 409],
  ['commodity_not_traded', 409],
  ['insufficient_inventory', 409],
  ['insufficient_funds', 409],
  ['hub_stock_limit', 409],
  ['zero_proceeds', 409],
  ['price_moved', 409],
  ['trip_mixed_destination', 409],
  ['contract_locked', 409],
  ['contract_closed', 409],
  ['contract_demand_limit', 409],
  ['cycler_out_of_reach', 409],
  ['help_request_not_found', 404],
  ['help_already_requested', 409],
  ['help_not_ready', 409],
  ['help_option_not_offered', 409],
  ['own_help_request', 409],
  ['chat_message_refused', 409],
  ['chat_banned', 409],
  ['chat_suspended', 409],
  ['chat_message_not_found', 404],
  ['chat_report_not_found', 404],
  ['chat_check_unavailable', 503],
  ['deal_not_available', 409],
  ['daily_gift_locked', 409],
  ['account_required', 409],
  ['vip_required', 409],
  ['vip_already_active', 409],
  ['vip_not_active', 409],
  ['vip_managed_by_store', 409],
  ['purchase_not_recognized', 409],
  ['purchase_of_another_player', 409],
  ['invalid_webhook_signature', 400],
  ['payments_unavailable', 503],
  ['invalid_reset_token', 400],
  ['email_unavailable', 503],
  ['idempotency_key_reused', 422],
  ['payload_too_large', 413],
  ['unsupported_media_type', 415],
  ['chat_too_fast', 429],
  ['stream_limit_reached', 429],
  ['rate_limited', 429],
  ['request_header_too_large', 431],
  ['internal_error', 500],
]

function isDetailed(code: ThrowableErrorCode): code is DetailedErrorCode {
  return (DETAILED_ERROR_CODES as readonly string[]).includes(code)
}

/** Only appears in the messages of the errors thrown below, never in a response body. */
const SECRET = 'secret-7f3a'

const PASSWORD_HASH = `$argon2id$v=19$${SECRET}-hash`

/** The SQL and its parameters in the message, the driver error as cause. */
const queryError = new DrizzleQueryError(
  'update "players" set "password_hash" = $1 where "players"."id" = $2',
  [PASSWORD_HASH, '7b0f1f8e'],
  new Error('connection terminated unexpectedly'),
)

function isThrowable(code: ApiErrorCode): code is ThrowableErrorCode {
  return !(RESERVED_ERROR_CODES as readonly ApiErrorCode[]).includes(code)
}

function expectNoLeak(response: LightMyRequestResponse): void {
  expect(response.body).not.toContain(SECRET)
  expect(response.body).not.toContain('password_hash')
  expect(response.body).not.toMatch(/"(message|stack|statusCode)"/)
}

/**
 * With the API's log serializers, a small body limit, and routes that fail in each way the handler
 * must answer.
 */
function buildServer(): { app: FastifyInstance; logLines: Array<Record<string, unknown>> } {
  const logLines: Array<Record<string, unknown>> = []
  const app = Fastify({
    bodyLimit: 64,
    frameworkErrors: sendErrorResponse,
    clientErrorHandler: answerClientError,
    logger: {
      level: 'warn',
      serializers: logSerializers,
      stream: { write: (line: string) => logLines.push(JSON.parse(line) as never) },
    },
  })
  registerErrorHandler(app)

  app.post('/echo/:id', (request) => request.body)
  app.get('/domain', () => {
    throw new ApiError('station_not_found')
  })
  app.get('/invalid', () => {
    throw new ApiError('invalid_payload', [{ path: ['cursor'], message: 'Invalid cursor' }])
  })
  app.get('/unserializable', () => {
    throw new ApiError('invalid_payload', [{ message: 'too big', limit: 10n }])
  })
  app.get('/crash', () => {
    throw queryError
  })
  app.get('/reject', () => Promise.reject(new Error(`rejected ${SECRET}`)))
  app.get('/client-status', () => {
    throw Object.assign(new Error(`teapot ${SECRET}`), { statusCode: 418 })
  })
  app.get('/late', async (_request, reply) => {
    await reply.send({ sent: true })
    throw new Error(`after the reply ${SECRET}`)
  })

  void app.register((scope, _options, done) => {
    scope.addHook('onSend', () => {
      throw new Error(`onSend ${SECRET}`)
    })
    scope.get('/hooked', () => ({ ok: true }))
    done()
  })
  void app.register((scope, _options, done) => {
    // Fails on any response but a 500: the route's own response, success or ApiError.
    scope.addHook('onSend', (_request, reply, payload, next) => {
      if (reply.statusCode === 500) {
        next(null, payload)
      } else {
        next(new Error(`onSend ${SECRET}`))
      }
    })
    scope.get('/hooked-success', () => ({ ok: true }))
    scope.get('/hooked-error', () => {
      throw new ApiError('station_not_found')
    })
    done()
  })
  void app.register((scope, _options, done) => {
    scope.addHook('onRequest', () => {
      throw new Error(`onRequest ${SECRET}`)
    })
    scope.get('/on-request', () => ({ ok: true }))
    done()
  })

  return { app, logLines }
}

function errorLines(logLines: Array<Record<string, unknown>>) {
  return logLines.filter((line) => line.level === 50)
}

describe('toErrorResponse', () => {
  it('covers every error code in the expected table', () => {
    expect(EXPECTED_STATUS.map(([code]) => code).sort()).toEqual([...API_ERROR_CODES].sort())
  })

  it.each(EXPECTED_STATUS)('gives %s the status %i', (code, status) => {
    expect(API_ERROR_STATUS[code]).toBe(status)
  })

  it.each(
    EXPECTED_STATUS.filter((entry): entry is readonly [ThrowableErrorCode, number] =>
      isThrowable(entry[0]),
    ),
  )('answers ApiError %s with status %i', (code, status) => {
    const details = [{ message: 'detail' }]
    const detailed = isDetailed(code)
    const error = detailed ? new ApiError(code, details) : new ApiError(code)

    expect(toErrorResponse(error)).toEqual({
      status,
      body: detailed ? { error: code, details } : { error: code },
    })
  })

  it('reserves the codes of requestErrorResponses but invalid_payload, and the 429 of the rate limit', () => {
    const accepts = (schema: z.ZodType | undefined, code: ApiErrorCode) =>
      schema?.safeParse({ error: code }).success === true
    // Sent by the error handler, outside any route contract.
    const requestCodes = API_ERROR_CODES.filter((code) =>
      Object.values(requestErrorResponses).some((schema) => accepts(schema, code)),
    )
    // Sent by the rate-limit hook. `stream_limit_reached` and `chat_too_fast` are thrown by their
    // handlers.
    const tooManyCodes = API_ERROR_CODES.filter((code) =>
      listApiRoutes().some(({ route }) => accepts(route.responses[429], code)),
    )
    expect(tooManyCodes).toEqual(['chat_too_fast', 'stream_limit_reached', 'rate_limited'])
    const rateLimitCodes = tooManyCodes.filter(
      (code) => code !== 'stream_limit_reached' && code !== 'chat_too_fast',
    )
    expect([...RESERVED_ERROR_CODES].sort()).toEqual([...requestCodes, ...rateLimitCodes].sort())
  })

  it('leaves unexpected errors to the 500 response', () => {
    expect(toErrorResponse(queryError)).toBeUndefined()
    expect(toErrorResponse('a string')).toBeUndefined()
    expect(toErrorResponse(Object.assign(new Error('x'), { statusCode: 400 }))).toBeUndefined()
    expect(
      toErrorResponse(Object.assign(new Error('x'), { code: 'FST_ERR_CTP_INVALID_JSON_BODY' })),
    ).toBeUndefined()
  })
})

describe('error handler', () => {
  it('answers an ApiError with its status and envelope', async () => {
    const { app } = buildServer()

    const notFound = await app.inject({ method: 'GET', url: '/domain' })
    expect(notFound.statusCode).toBe(404)
    expect(notFound.json()).toEqual({ error: 'station_not_found' })

    const invalid = await app.inject({ method: 'GET', url: '/invalid' })
    expect(invalid.statusCode).toBe(400)
    expect(invalid.json()).toEqual({
      error: 'invalid_payload',
      details: [{ path: ['cursor'], message: 'Invalid cursor' }],
    })
  })

  it.each([
    {
      name: 'a malformed JSON body',
      request: { payload: '{"name":', headers: { 'content-type': 'application/json' } },
      fastifyCode: 'FST_ERR_CTP_INVALID_JSON_BODY',
    },
    {
      name: 'a JSON body with a __proto__ key',
      request: {
        payload: '{"__proto__":{"admin":true}}',
        headers: { 'content-type': 'application/json' },
      },
      fastifyCode: 'FST_ERR_CTP_INVALID_JSON_BODY',
    },
    {
      name: 'an empty JSON body',
      request: { payload: '', headers: { 'content-type': 'application/json' } },
      fastifyCode: 'FST_ERR_CTP_EMPTY_JSON_BODY',
    },
    {
      name: 'a body shorter than its content-length',
      request: {
        payload: '{"a":1}',
        headers: { 'content-type': 'application/json', 'content-length': '20' },
      },
      fastifyCode: 'FST_ERR_CTP_INVALID_CONTENT_LENGTH',
    },
  ])('answers $name with 400 invalid_payload', async ({ request, fastifyCode }) => {
    const { app } = buildServer()
    const response = await app.inject({ method: 'POST', url: '/echo/1', ...request })

    expect(response.statusCode).toBe(400)
    const body = requestErrorResponses[400].parse(response.json())
    expect(body.details).toEqual([{ code: fastifyCode, message: expect.any(String) as string }])
  })

  it('answers an invalid URL with 400 invalid_payload', async () => {
    const { app } = buildServer()
    const response = await app.inject({ method: 'POST', url: '/echo/%E0%A4%A' })

    expect(response.statusCode).toBe(400)
    const body = requestErrorResponses[400].parse(response.json())
    expect(body.details[0]?.code).toBe('FST_ERR_BAD_URL')
  })

  it('answers a body without a parser with 415 unsupported_media_type', async () => {
    const { app } = buildServer()
    const response = await app.inject({
      method: 'POST',
      url: '/echo/1',
      payload: '<name/>',
      headers: { 'content-type': 'application/xml' },
    })

    expect(response.statusCode).toBe(415)
    expect(response.json()).toEqual({ error: 'unsupported_media_type' })
  })

  it('answers a body over the limit with 413 payload_too_large', async () => {
    const { app } = buildServer()
    const response = await app.inject({
      method: 'POST',
      url: '/echo/1',
      payload: { name: 'x'.repeat(100) },
    })

    expect(response.statusCode).toBe(413)
    expect(response.json()).toEqual({ error: 'payload_too_large' })
  })

  it('answers an unknown route with 404 not_found', async () => {
    const { app } = buildServer()
    const response = await app.inject({ method: 'GET', url: '/nowhere' })

    expect(response.statusCode).toBe(404)
    expect(response.json()).toEqual({ error: 'not_found' })
  })

  it('answers an unexpected error with 500 internal_error and logs it with the request id', async () => {
    const { app, logLines } = buildServer()
    const response = await app.inject({ method: 'GET', url: '/crash' })

    expect(response.statusCode).toBe(500)
    expect(apiErrorResponseSchema.parse(response.json())).toEqual({ error: 'internal_error' })
    expectNoLeak(response)

    expect(errorLines(logLines)).toHaveLength(1)
    expect(errorLines(logLines)[0]).toMatchObject({
      reqId: expect.any(String) as string,
      msg: 'unexpected error while handling the request',
      err: { type: 'DrizzleQueryError', query: queryError.query },
    })
  })

  it('logs a failed query without its parameters', async () => {
    const { app, logLines } = buildServer()
    await app.inject({ method: 'GET', url: '/crash' })

    const [line] = errorLines(logLines)
    const err = line?.err as { message: string; stack: string; params: unknown }
    expect(JSON.stringify(line)).not.toContain(PASSWORD_HASH)
    expect(JSON.stringify(line)).not.toContain(SECRET)
    expect(err.message).toContain(queryError.query)
    expect(err.message).toContain(REDACTED_QUERY_PARAMS)
    expect(err.message).toContain('connection terminated unexpectedly')
    expect(err.stack).toContain(REDACTED_QUERY_PARAMS)
    expect(err.params).toBe('[redacted]')
  })

  it.each([
    { name: 'a rejected promise', url: '/reject' },
    { name: 'an unknown error with a 4xx statusCode', url: '/client-status' },
    { name: 'an error thrown by an onRequest hook', url: '/on-request' },
  ])('answers $name with 500 internal_error', async ({ url }) => {
    const { app, logLines } = buildServer()
    const response = await app.inject({ method: 'GET', url })

    expect(response.statusCode).toBe(500)
    expect(response.json()).toEqual({ error: 'internal_error' })
    expectNoLeak(response)
    expect(errorLines(logLines)).toHaveLength(1)
  })

  it('keeps the response already sent when the handler throws after sending it', async () => {
    const { app } = buildServer()
    const response = await app.inject({ method: 'GET', url: '/late' })

    expect(response.statusCode).toBe(200)
    expect(response.json()).toEqual({ sent: true })
  })

  it('answers 500 internal_error when an error body cannot be serialized', async () => {
    const { app, logLines } = buildServer()
    const response = await app.inject({ method: 'GET', url: '/unserializable' })

    expect(response.statusCode).toBe(500)
    expect(response.json()).toEqual({ error: 'internal_error' })
    expect(response.headers['content-type']).toBe('application/json; charset=utf-8')
    expectNoLeak(response)
    expect(response.body).not.toContain('BigInt')
    expect(errorLines(logLines)).toMatchObject([
      { msg: 'error response body cannot be serialized' },
    ])
  })

  it('answers 500 internal_error when an onSend hook fails on the success response', async () => {
    const { app, logLines } = buildServer()
    const response = await app.inject({ method: 'GET', url: '/hooked-success' })

    expect(response.statusCode).toBe(500)
    expect(response.json()).toEqual({ error: 'internal_error' })
    expectNoLeak(response)
    expect(errorLines(logLines)).toMatchObject([
      { msg: 'unexpected error while handling the request' },
    ])
  })

  /**
   * The documented limit of `sendErrorResponse`. These tests fail if a Fastify upgrade changes it,
   * so the documentation can be updated.
   */
  it.each([
    { name: 'every response', url: '/hooked', status: 500 },
    { name: 'the ApiError response only', url: '/hooked-error', status: 404 },
  ])('leaves the answer to Fastify when an onSend hook fails on $name', async ({ url, status }) => {
    const { app } = buildServer()
    const response = await app.inject({ method: 'GET', url })

    expect(response.statusCode).toBe(status)
    expect(response.json()).toMatchObject({ statusCode: status, message: `onSend ${SECRET}` })
  })
})

describe('client errors', () => {
  let app: FastifyInstance | undefined

  afterEach(async () => {
    await app?.close()
    app = undefined
  })

  /** Reads what the server writes until it closes the connection. */
  async function sendRaw(request: string): Promise<string> {
    app = buildServer().app
    await app.listen({ host: '127.0.0.1', port: 0 })
    const { port } = app.server.address() as AddressInfo

    return new Promise((resolve, reject) => {
      const socket = connect(port, '127.0.0.1', () => socket.write(request))
      let received = ''
      socket.setEncoding('utf8')
      socket.on('data', (chunk: string) => (received += chunk))
      socket.on('close', () => resolve(received))
      socket.on('error', reject)
    })
  }

  function parseRaw(response: string): { statusLine: string; body: unknown } {
    const [head = '', body = ''] = response.split('\r\n\r\n')
    return { statusLine: head.split('\r\n')[0] ?? '', body: JSON.parse(body) }
  }

  it('answers malformed HTTP with 400 invalid_payload and closes the connection', async () => {
    const { statusLine, body } = parseRaw(await sendRaw('NOT HTTP AT ALL\r\n\r\n'))

    expect(statusLine).toBe('HTTP/1.1 400 Bad Request')
    expect(requestErrorResponses[400].parse(body).details).toEqual([
      { code: expect.stringMatching(/^HPE_/) as string, message: 'The request is not valid HTTP' },
    ])
  })

  it('answers headers over the size limit with 431 request_header_too_large', async () => {
    const { statusLine, body } = parseRaw(
      await sendRaw(`GET /domain HTTP/1.1\r\nHost: x\r\nX-Big: ${'a'.repeat(20_000)}\r\n\r\n`),
    )

    expect(statusLine).toBe('HTTP/1.1 431 Request Header Fields Too Large')
    expect(body).toEqual({ error: 'request_header_too_large' })
  })

  it('answers a request timeout with 408 request_timeout', () => {
    const error = Object.assign(new Error('timeout'), {
      code: 'ERR_HTTP_REQUEST_TIMEOUT',
    }) as ConnectionError
    expect(clientErrorResponse(error)).toEqual({
      status: 408,
      body: { error: 'request_timeout' },
    })
  })
})

/**
 * Type-level cases: `npm run typecheck` fails if any `@ts-expect-error` below stops being an
 * error. The errors are never thrown.
 */
describe('ApiError types', () => {
  it('requires details on invalid_payload and accepts none on other codes', () => {
    // @ts-expect-error The invalid_payload contract requires details.
    const missingDetails = new ApiError('invalid_payload')

    // @ts-expect-error No contract declares details on another code.
    const extraDetails = new ApiError('station_not_found', [{ message: 'x' }])

    expect([missingDetails, extraDetails]).toHaveLength(2)
  })

  it('refuses a code type that mixes invalid_payload with another code', () => {
    const code = 'invalid_payload' as 'invalid_payload' | 'station_not_found'

    // @ts-expect-error Whether details are required depends on the code.
    const withoutDetails = new ApiError(code)

    // @ts-expect-error Whether details are accepted depends on the code.
    const withDetails = new ApiError(code, [{ message: 'x' }])

    expect([withoutDetails, withDetails]).toHaveLength(2)
  })

  it('refuses the codes reserved to the error handler', () => {
    // @ts-expect-error Only the error handler answers internal_error.
    const internal = new ApiError('internal_error')

    // @ts-expect-error Only the not-found handler answers not_found.
    const notFound = new ApiError('not_found')

    expect([internal, notFound]).toHaveLength(2)
  })
})
