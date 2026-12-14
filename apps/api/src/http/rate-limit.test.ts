import { apiRoutes } from '@beltwork/contracts'
import Fastify, { type FastifyInstance } from 'fastify'
import { afterEach, describe, expect, it } from 'vitest'
import { rateLimitedRouteKeys, rateLimitPlugin } from './rate-limit.js'

const limitedA = { method: 'POST', path: '/limited-a' } as const
const limitedB = { method: 'POST', path: '/limited-b/:id' } as const
const open = { method: 'GET', path: '/open' } as const

let app: FastifyInstance | undefined

/**
 * Fastify instance with `/limited-a` and `/limited-b/:id` limited to `max` requests per minute,
 * and `/open` not limited. The plugin is registered without `await`, then the routes, as in
 * `buildServer`.
 */
function buildLimitedApp(max: number): FastifyInstance {
  app = Fastify()
  void app.register(rateLimitPlugin, {
    max,
    timeWindowMs: 60_000,
    routeKeys: new Set([
      `${limitedA.method} ${limitedA.path}`,
      `${limitedB.method} ${limitedB.path}`,
    ]),
  })
  for (const route of [limitedA, limitedB, open]) {
    app.route({ method: route.method, url: route.path, handler: () => ({ ok: true }) })
  }
  return app
}

afterEach(async () => {
  await app?.close()
  app = undefined
})

describe('rateLimitedRouteKeys', () => {
  it('lists the routes whose contract declares 429', () => {
    const keys = rateLimitedRouteKeys()
    expect(keys).toContain(`POST ${apiRoutes.auth.login.path}`)
    expect(keys).toContain(`POST ${apiRoutes.auth.startNow.path}`)
    expect(keys).not.toContain(`GET ${apiRoutes.auth.sessionBootstrap.path}`)
    expect(keys).not.toContain(`POST ${apiRoutes.auth.logout.path}`)
    expect(keys).not.toContain(`GET ${apiRoutes.station.getStation.path}`)
  })
})

describe('rateLimitPlugin', () => {
  it('answers 429 rate_limited with retry-after once the budget is used', async () => {
    const limitedApp = buildLimitedApp(2)

    for (const remaining of [1, 0]) {
      const response = await limitedApp.inject({ method: 'POST', url: limitedA.path })
      expect(response.statusCode).toBe(200)
      expect(response.headers['x-ratelimit-limit']).toBe('2')
      expect(response.headers['x-ratelimit-remaining']).toBe(String(remaining))
    }

    const refused = await limitedApp.inject({ method: 'POST', url: limitedA.path })
    expect(refused.statusCode).toBe(429)
    expect(refused.json()).toEqual({ error: 'rate_limited' })
    // Sent through the error handler's path, like every other error response.
    expect(refused.headers['content-type']).toBe('application/json; charset=utf-8')
    expect(Number(refused.headers['retry-after'])).toBeGreaterThan(0)
    expect(refused.headers['x-ratelimit-remaining']).toBe('0')
  })

  it('shares one budget across the limited routes, matched by path pattern', async () => {
    const limitedApp = buildLimitedApp(2)

    expect((await limitedApp.inject({ method: 'POST', url: limitedA.path })).statusCode).toBe(200)
    expect((await limitedApp.inject({ method: 'POST', url: '/limited-b/1' })).statusCode).toBe(200)
    expect((await limitedApp.inject({ method: 'POST', url: '/limited-b/2' })).statusCode).toBe(429)
  })

  it('does not limit or count the other routes', async () => {
    const limitedApp = buildLimitedApp(1)

    for (let i = 0; i < 3; i += 1) {
      const response = await limitedApp.inject({ method: 'GET', url: open.path })
      expect(response.statusCode).toBe(200)
      expect(response.headers['x-ratelimit-limit']).toBeUndefined()
    }
    expect((await limitedApp.inject({ method: 'POST', url: limitedA.path })).statusCode).toBe(200)
  })

  it('keeps one budget per client address', async () => {
    const limitedApp = buildLimitedApp(1)
    const from = (remoteAddress: string) =>
      limitedApp.inject({ method: 'POST', url: limitedA.path, remoteAddress })

    expect((await from('203.0.113.1')).statusCode).toBe(200)
    expect((await from('203.0.113.1')).statusCode).toBe(429)
    expect((await from('203.0.113.2')).statusCode).toBe(200)
  })
})
