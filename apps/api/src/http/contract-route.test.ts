import {
  apiRoutes,
  invalidPayloadErrorSchema,
  unauthorizedErrorSchema,
  type RouteContract,
} from '@beltwork/contracts'
import { DomainError } from '@beltwork/domain'
import Fastify, { type FastifyInstance, type FastifyRequest } from 'fastify'
import { describe, expect, expectTypeOf, it } from 'vitest'
import { z } from 'zod'
import { ApiError } from '../errors/api-error.js'
import { registerContractRoute, type ContractRouteHandler } from './contract-route.js'
import { registerErrorHandler, sendErrorResponse } from './error-handler.js'

/** A route that reads every input, with a transform so the handler sees parsed values. */
const echoRoute = {
  method: 'POST',
  path: '/echo/:id',
  summary: 'Echo the parsed inputs.',
  params: z.object({ id: z.uuid() }),
  query: z.object({ limit: z.coerce.number().int().positive() }),
  body: z.object({ name: z.string().trim().min(1) }),
  responses: {
    200: z.strictObject({
      id: z.string(),
      limit: z.number(),
      name: z.string(),
      player: z.string(),
    }),
    400: invalidPayloadErrorSchema,
    401: unauthorizedErrorSchema,
  },
} as const satisfies RouteContract

/** A route that reads no input. */
const pingRoute = {
  method: 'POST',
  path: '/ping',
  summary: 'Answer with the inputs the handler got.',
  responses: {
    200: z.strictObject({ params: z.unknown(), query: z.unknown(), body: z.unknown() }),
  },
} as const satisfies RouteContract

const validId = '7b0f1f8e-3c55-4a8e-9a43-1f1f1f1f1f1f'

/** Signed in when the request carries `x-player`. */
function authenticate(request: FastifyRequest): Promise<{ playerId: string } | null> {
  const player = request.headers['x-player']
  return Promise.resolve(typeof player === 'string' ? { playerId: player } : null)
}

function buildServer(): FastifyInstance {
  const app = Fastify()
  registerErrorHandler(app)
  registerContractRoute(
    app,
    echoRoute,
    (_request, _reply, { auth, params, query, body }) => ({
      id: params.id,
      limit: query.limit,
      name: body.name,
      player: auth.playerId,
    }),
    { authenticate },
  )
  registerContractRoute(app, pingRoute, (_request, _reply, { params, query, body }) => ({
    params,
    query,
    body,
  }))
  return app
}

describe('registerContractRoute', () => {
  it('passes the parsed inputs and the session to the handler', async () => {
    const response = await buildServer().inject({
      method: 'POST',
      url: `/echo/${validId}?limit=5`,
      headers: { 'x-player': 'pilot' },
      payload: { name: '  Vega  ', ignored: true },
    })

    expect(response.statusCode).toBe(200)
    expect(response.json()).toEqual({ id: validId, limit: 5, name: 'Vega', player: 'pilot' })
  })

  it('answers 401 before reading any input', async () => {
    const response = await buildServer().inject({
      method: 'POST',
      url: '/echo/not-a-uuid?limit=0',
      payload: {},
    })

    expect(response.statusCode).toBe(401)
    expect(response.json()).toEqual({ error: 'unauthorized' })
  })

  it('reports the issues of every invalid input, params then query then body', async () => {
    const response = await buildServer().inject({
      method: 'POST',
      url: '/echo/not-a-uuid?limit=0',
      headers: { 'x-player': 'pilot' },
      payload: { name: ' ' },
    })

    expect(response.statusCode).toBe(400)
    const body = invalidPayloadErrorSchema.parse(response.json())
    expect(body.details.map((detail) => detail.path)).toEqual([['id'], ['limit'], ['name']])
  })

  it('answers a single invalid input with the Zod issues of that input only', async () => {
    const response = await buildServer().inject({
      method: 'POST',
      url: `/echo/${validId}?limit=5`,
      headers: { 'x-player': 'pilot' },
      payload: { name: 42 },
    })

    const issues = echoRoute.body.safeParse({ name: 42 }).error?.issues
    expect(response.statusCode).toBe(400)
    expect(response.json()).toEqual({ error: 'invalid_payload', details: issues })
  })

  it('answers 500 internal_error, and logs it, when a handler throws an ApiError its contract does not declare', async () => {
    const logLines: Array<Record<string, unknown>> = []
    const app = Fastify({
      logger: {
        level: 'error',
        stream: { write: (line: string) => logLines.push(JSON.parse(line) as never) },
      },
    })
    app.setErrorHandler(sendErrorResponse)
    registerContractRoute(app, pingRoute, () => {
      throw new ApiError('station_not_found')
    })
    registerContractRoute(app, echoRoute, () => Promise.reject(new ApiError('unauthorized')), {
      authenticate,
    })

    const undeclared = await app.inject({ method: 'POST', url: '/ping' })
    expect(undeclared.statusCode).toBe(500)
    expect(undeclared.json()).toEqual({ error: 'internal_error' })
    expect(logLines).toMatchObject([
      {
        msg: 'unexpected error while handling the request',
        err: {
          type: 'UndeclaredApiError',
          message: expect.stringContaining(
            'POST /ping threw 404 station_not_found, which its contract does not declare',
          ) as string,
        },
      },
    ])

    const declared = await app.inject({
      method: 'POST',
      url: `/echo/${validId}?limit=5`,
      headers: { 'x-player': 'pilot' },
      payload: { name: 'Vega' },
    })
    expect(declared.statusCode).toBe(401)
    expect(declared.json()).toEqual({ error: 'unauthorized' })
  })

  it('answers 500 internal_error, and logs it, when a handler throws a DomainError that maps to no ApiError', async () => {
    const logLines: Array<Record<string, unknown>> = []
    const app = Fastify({
      logger: {
        level: 'error',
        stream: { write: (line: string) => logLines.push(JSON.parse(line) as never) },
      },
    })
    app.setErrorHandler(sendErrorResponse)
    registerContractRoute(app, pingRoute, () => {
      throw new DomainError('invalid_level', 'level must be a whole number of at least 1, got 0')
    })

    const response = await app.inject({ method: 'POST', url: '/ping' })
    expect(response.statusCode).toBe(500)
    expect(response.json()).toEqual({ error: 'internal_error' })
    expect(logLines).toMatchObject([
      {
        msg: 'unexpected error while handling the request',
        err: { type: 'DomainError', code: 'invalid_level' },
      },
    ])
  })

  it('answers 500 internal_error when a route without a 400 response gets invalid inputs', async () => {
    const queryOnlyRoute = {
      method: 'GET',
      path: '/strict',
      summary: 'Read a query without declaring 400.',
      query: z.object({ limit: z.coerce.number().int() }),
      responses: { 200: z.strictObject({ limit: z.number() }) },
    } as const satisfies RouteContract
    const app = Fastify()
    registerErrorHandler(app)
    registerContractRoute(app, queryOnlyRoute, (_request, _reply, { query }) => query)

    const response = await app.inject({ method: 'GET', url: '/strict?limit=x' })
    expect(response.statusCode).toBe(500)
    expect(response.json()).toEqual({ error: 'internal_error' })
  })

  it('leaves out the inputs a contract does not declare', async () => {
    const response = await buildServer().inject({
      method: 'POST',
      url: '/ping?debug=1',
      payload: { anything: true },
    })

    expect(response.statusCode).toBe(200)
    expect(response.json()).toEqual({})
  })
})

/**
 * Type-level cases: `npm run typecheck` fails if any `@ts-expect-error` below stops being an
 * error. The handlers are never registered.
 */
describe('ContractRouteHandler types', () => {
  it('only lets a handler return the 200 body, or a reply sent with another status', () => {
    type Route = typeof apiRoutes.station.getStation

    // @ts-expect-error An error body returned without its status would be sent as a 200.
    const returnsErrorBody: ContractRouteHandler<Route> = () => ({
      error: 'station_not_found',
    })

    const sendsDeclaredError: ContractRouteHandler<Route> = (_request, reply) =>
      reply.code(404).send({ error: 'station_not_found' })

    const sendsUndeclaredCode: ContractRouteHandler<Route> = (_request, reply) =>
      // @ts-expect-error The contract declares no such code for 404.
      reply.code(404).send({ error: 'asteroid_not_found' })

    expect([returnsErrorBody, sendsDeclaredError, sendsUndeclaredCode]).toHaveLength(3)
  })

  it('types the inputs of a handler from its contract', () => {
    const handler: ContractRouteHandler<typeof apiRoutes.station.upgradeBuilding> = (
      _request,
      reply,
      { params, query, body, auth },
    ) => {
      expectTypeOf(params).toEqualTypeOf<{ buildingId: string }>()
      expectTypeOf(query).toEqualTypeOf<undefined>()
      expectTypeOf(body).toEqualTypeOf<{ action: 'upgrade' }>()
      expectTypeOf(auth).toEqualTypeOf<undefined>()
      return reply.code(404).send({ error: 'building_not_found' })
    }

    expect(handler).toBeTypeOf('function')
  })

  it('only accepts authenticate on a route that declares 401 unauthorized', () => {
    const app = Fastify()
    registerContractRoute(
      app,
      // @ts-expect-error `/live` declares no 401, so it cannot need a session.
      apiRoutes.health.live,
      () => ({ status: 'ok' as const }),
      { authenticate },
    )

    expect(app).toBeDefined()
  })
})
