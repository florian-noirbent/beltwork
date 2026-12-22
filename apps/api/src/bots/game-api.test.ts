import { apiRoutes, IDEMPOTENCY_KEY_HEADER } from '@beltwork/contracts'
import type { FastifyInstance, InjectOptions } from 'fastify'
import { describe, expect, it } from 'vitest'
import { z } from 'zod'
import { botRemoteAddress, createInjectedGameApi } from './game-api.js'

/** A game API over a stand-in server that keeps the requests and gives one answer. */
function apiAnswering(statusCode: number, body: unknown) {
  const requests: InjectOptions[] = []
  const inject = (options: InjectOptions) => {
    requests.push(options)
    return Promise.resolve({
      statusCode,
      body: body === undefined ? '' : JSON.stringify(body),
      json: () => body,
    })
  }
  const api = createInjectedGameApi({
    app: { inject } as unknown as FastifyInstance,
    cookie: 'session=token',
    remoteAddress: 'fd00::1',
  })
  return { api, requests }
}

/** A route that no server has, as one added after this code would be. */
const futureRoute = {
  method: 'POST',
  path: '/v1/future/:thingId/parts/:part',
  summary: 'A route added later.',
  params: z.object({ thingId: z.string(), part: z.string() }),
  query: z.object({ after: z.coerce.number().optional(), tag: z.array(z.string()).optional() }),
  body: z.object({ text: z.string() }),
  idempotent: true,
  responses: { 200: z.object({ ok: z.literal(true) }), 409: z.object({ error: z.string() }) },
} as const

const futureInputs = {
  params: { thingId: 'a/b', part: 'c d' },
  query: { after: 12, tag: ['x', 'y&z'] },
  body: { text: 'hello' },
}

describe('createInjectedGameApi', () => {
  it('builds the request of any route from its contract', async () => {
    const { api, requests } = apiAnswering(200, { ok: true })

    expect(await api.request(futureRoute, futureInputs)).toEqual({
      status: 200,
      body: { ok: true },
    })
    expect(requests[0]).toMatchObject({
      method: 'POST',
      url: '/v1/future/a%2Fb/parts/c%20d?after=12&tag=x&tag=y%26z',
      remoteAddress: 'fd00::1',
      payload: JSON.stringify({ text: 'hello' }),
      headers: { cookie: 'session=token', 'content-type': 'application/json' },
    })
  })

  it('sends a fresh idempotency key with every request of an idempotent route, and only there', async () => {
    const { api, requests } = apiAnswering(200, { ok: true })
    await api.request(futureRoute, futureInputs)
    await api.request(futureRoute, futureInputs)
    const keys = requests.map((request) => request.headers?.[IDEMPOTENCY_KEY_HEADER])
    expect(keys[0]).toBeTruthy()
    expect(keys[0]).not.toBe(keys[1])

    const signedOut = apiAnswering(200, { authenticated: false })
    await signedOut.api.request(apiRoutes.auth.sessionBootstrap, {})
    expect(signedOut.requests[0].headers).toEqual({ cookie: 'session=token' })
    expect(signedOut.requests[0].url).toBe('/v1/session/bootstrap')
  })

  it('returns a declared refusal as an answer', async () => {
    const { api } = apiAnswering(409, { error: 'taken' })

    expect(await api.request(futureRoute, futureInputs)).toEqual({
      status: 409,
      body: { error: 'taken' },
    })
  })

  it('throws on a status or a body that the contract does not declare', async () => {
    await expect(
      apiAnswering(500, { error: 'internal_error' }).api.request(futureRoute, futureInputs),
    ).rejects.toThrow('POST /v1/future/:thingId/parts/:part answered 500')
    await expect(
      apiAnswering(200, { ok: false }).api.request(futureRoute, futureInputs),
    ).rejects.toThrow('with a body its contract does not declare')
  })
})

describe('botRemoteAddress', () => {
  it('gives each bot an address whose first 64 bits, which the limiter counts by, are its own', () => {
    expect(botRemoteAddress('01234567-89ab-4def-8123-456789abcdef')).toBe('fd01:2345:6789:ab4d::1')
  })
})
