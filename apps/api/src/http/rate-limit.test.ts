import { apiRoutes, type RateLimitBudget } from '@beltwork/contracts'
import Fastify, { type FastifyInstance } from 'fastify'
import { afterEach, describe, expect, it } from 'vitest'
import { rateLimitedRoutes, rateLimitPlugin } from './rate-limit.js'

const limitedA = { method: 'POST', path: '/limited-a' } as const
const limitedB = { method: 'POST', path: '/limited-b/:id' } as const
const traded = { method: 'POST', path: '/traded' } as const
const open = { method: 'GET', path: '/open' } as const

let app: FastifyInstance | undefined

function buildLimitedApp(max: number, tradeMax = 10): FastifyInstance {
  app = Fastify()
  void app.register(rateLimitPlugin, {
    budgets: {
      auth: { max, timeWindowMs: 60_000 },
      trade: { max: tradeMax, timeWindowMs: 60_000 },
      write: { max: 10, timeWindowMs: 60_000 },
      email: { max: 10, timeWindowMs: 60_000 },
      report: { max: 10, timeWindowMs: 60_000 },
      stream: { max: 10, timeWindowMs: 60_000 },
    },
    routes: new Map<string, RateLimitBudget>([
      [`${limitedA.method} ${limitedA.path}`, 'auth'],
      [`${limitedB.method} ${limitedB.path}`, 'auth'],
      [`${traded.method} ${traded.path}`, 'trade'],
    ]),
  })
  for (const route of [limitedA, limitedB, traded, open]) {
    app.route({ method: route.method, url: route.path, handler: () => ({ ok: true }) })
  }
  return app
}

afterEach(async () => {
  await app?.close()
  app = undefined
})

describe('rateLimitedRoutes', () => {
  it('gives the routes whose contract names a budget, with that budget', () => {
    const routes = rateLimitedRoutes()
    expect(routes.get(`POST ${apiRoutes.auth.login.path}`)).toBe('auth')
    expect(routes.get(`POST ${apiRoutes.auth.startNow.path}`)).toBe('auth')
    expect(routes.get(`POST ${apiRoutes.hub.createQuote.path}`)).toBe('trade')
    expect(routes.get(`POST ${apiRoutes.contract.createQuote.path}`)).toBe('trade')
    expect(routes.get(`POST ${apiRoutes.trade.commitTrip.path}`)).toBe('trade')
    expect(routes.has(`GET ${apiRoutes.auth.sessionBootstrap.path}`)).toBe(false)
    expect(routes.get(`POST ${apiRoutes.auth.logout.path}`)).toBe('write')
    expect(routes.get(`POST ${apiRoutes.station.createBuilding.path}`)).toBe('write')
    expect(routes.get(`DELETE ${apiRoutes.production.stopProduction.path}`)).toBe('write')
    expect(routes.has(`GET ${apiRoutes.station.getStation.path}`)).toBe(false)
    expect(routes.has(`GET ${apiRoutes.trade.listTrips.path}`)).toBe(false)
    expect(routes.get(`GET ${apiRoutes.stream.open.path}`)).toBe('stream')
    expect(routes.get(`POST ${apiRoutes.site.sendContactMessage.path}`)).toBe('email')
    expect(routes.get(`POST ${apiRoutes.auth.requestPasswordReset.path}`)).toBe('email')
    expect(routes.get(`POST ${apiRoutes.chat.reportMessage.path}`)).toBe('report')
    expect(routes.has(`GET ${apiRoutes.site.getSite.path}`)).toBe(false)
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

  it('counts each budget apart, with its own size', async () => {
    const limitedApp = buildLimitedApp(1, 2)

    expect((await limitedApp.inject({ method: 'POST', url: limitedA.path })).statusCode).toBe(200)
    expect((await limitedApp.inject({ method: 'POST', url: limitedA.path })).statusCode).toBe(429)
    for (const remaining of [1, 0]) {
      const response = await limitedApp.inject({ method: 'POST', url: traded.path })
      expect(response.statusCode).toBe(200)
      expect(response.headers['x-ratelimit-limit']).toBe('2')
      expect(response.headers['x-ratelimit-remaining']).toBe(String(remaining))
    }
    expect((await limitedApp.inject({ method: 'POST', url: traded.path })).statusCode).toBe(429)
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
