import { APP_ORIGINS, apiRoutes } from '@beltwork/contracts'
import Fastify, { type FastifyInstance } from 'fastify'
import { afterEach, describe, expect, it } from 'vitest'
import { parseEnv, type Env } from '../env-schema.js'
import { registerHttpPlugins } from './plugins.js'
import { isAllowedRequestOrigin, securityHeaders, STRICT_TRANSPORT_SECURITY } from './security.js'

const webAppUrl = 'https://beltwork.example'

const productionEnv = parseEnv({
  NODE_ENV: 'production',
  SESSION_COOKIE_SECRET: 'p'.repeat(32),
  METRICS_TOKEN: 'm'.repeat(32),
  WEB_APP_URL: webAppUrl,
})

let app: FastifyInstance | undefined

/** Fastify instance with the shared HTTP plugins of `env`, a `GET /probe` and a `POST /probe`. */
function buildApp(env: Env): FastifyInstance {
  app = Fastify()
  registerHttpPlugins(app, env)
  app.get('/probe', () => ({ ok: true }))
  app.post('/probe', () => ({ ok: true }))
  app.get(apiRoutes.stream.open.path, () => ({ ok: true }))
  return app
}

afterEach(async () => {
  await app?.close()
  app = undefined
})

describe('isAllowedRequestOrigin', () => {
  it('allows reads from any origin', () => {
    for (const method of ['GET', 'HEAD', 'OPTIONS']) {
      expect(isAllowedRequestOrigin(method, 'https://evil.example', [webAppUrl])).toBe(true)
    }
  })

  it('allows a state-changing request only from the allowed origin', () => {
    for (const method of ['POST', 'PUT', 'PATCH', 'DELETE', 'post']) {
      expect(isAllowedRequestOrigin(method, webAppUrl, [webAppUrl])).toBe(true)
      expect(isAllowedRequestOrigin(method, 'https://evil.example', [webAppUrl])).toBe(false)
      expect(isAllowedRequestOrigin(method, 'https://api.beltwork.example', [webAppUrl])).toBe(
        false,
      )
      expect(isAllowedRequestOrigin(method, 'null', [webAppUrl])).toBe(false)
    }
  })

  it('checks the opening of a stream like a state-changing request', () => {
    expect(isAllowedRequestOrigin('GET', webAppUrl, [webAppUrl], true)).toBe(true)
    expect(isAllowedRequestOrigin('GET', 'https://evil.example', [webAppUrl], true)).toBe(false)
    expect(isAllowedRequestOrigin('GET', 'https://evil.example', true, true)).toBe(true)
    expect(isAllowedRequestOrigin('GET', undefined, [webAppUrl], true)).toBe(true)
  })

  it('allows a state-changing request without an Origin header', () => {
    expect(isAllowedRequestOrigin('POST', undefined, [webAppUrl])).toBe(true)
  })

  it('allows every origin, or none', () => {
    expect(isAllowedRequestOrigin('POST', 'http://localhost:5173', true)).toBe(true)
    expect(isAllowedRequestOrigin('POST', webAppUrl, [])).toBe(false)
  })
})

describe('securityHeaders', () => {
  it('sends Strict-Transport-Security in production only', () => {
    expect(securityHeaders('production')['strict-transport-security']).toBe(
      STRICT_TRANSPORT_SECURITY,
    )
    expect(securityHeaders('development')).not.toHaveProperty('strict-transport-security')
    expect(securityHeaders('test')).not.toHaveProperty('strict-transport-security')
  })
})

describe('securityPlugin', () => {
  it('adds the security headers to successes and to errors', async () => {
    const server = buildApp(productionEnv)
    const expected = securityHeaders('production')

    const responses = [
      await server.inject({ method: 'GET', url: '/probe' }),
      await server.inject({ method: 'GET', url: '/unknown' }),
      await server.inject({
        method: 'POST',
        url: '/probe',
        headers: { origin: 'https://evil.example' },
      }),
    ]

    for (const response of responses) {
      for (const [name, value] of Object.entries(expected)) {
        expect(response.headers[name], `${name} on ${response.statusCode}`).toBe(value)
      }
    }
    expect(responses.map((response) => response.statusCode)).toEqual([200, 404, 403])
  })

  it('refuses a state-changing request from another origin in production', async () => {
    const server = buildApp(productionEnv)

    const refused = await server.inject({
      method: 'POST',
      url: '/probe',
      headers: { origin: 'https://evil.example' },
    })
    expect(refused.statusCode).toBe(403)
    expect(refused.json()).toEqual({ error: 'origin_not_allowed' })

    const fromWebApp = await server.inject({
      method: 'POST',
      url: '/probe',
      headers: { origin: webAppUrl },
    })
    expect(fromWebApp.statusCode).toBe(200)

    const withoutOrigin = await server.inject({ method: 'POST', url: '/probe' })
    expect(withoutOrigin.statusCode).toBe(200)

    const read = await server.inject({
      method: 'GET',
      url: '/probe',
      headers: { origin: 'https://evil.example' },
    })
    expect(read.statusCode).toBe(200)
  })

  it('refuses to open the live update stream from another origin in production', async () => {
    const server = buildApp(productionEnv)
    const open = (headers: Record<string, string>) =>
      server.inject({ method: 'GET', url: apiRoutes.stream.open.path, headers })

    const refused = await open({ origin: 'https://evil.example' })
    expect(refused.statusCode).toBe(403)
    expect(refused.json()).toEqual({ error: 'origin_not_allowed' })
    expect(refused.headers['content-security-policy']).toBe(
      securityHeaders('production')['content-security-policy'],
    )

    expect((await open({ origin: webAppUrl })).statusCode).toBe(200)
    expect((await open({})).statusCode).toBe(200)
  })

  it('refuses the phone apps older than MIN_APP_BUILD, and nobody else', async () => {
    const server = buildApp({ ...productionEnv, MIN_APP_BUILD: 12 })
    const read = (headers: Record<string, string>) =>
      server.inject({ method: 'GET', url: '/probe', headers })

    for (const origin of APP_ORIGINS) {
      const outdated = await read({ origin, 'x-app-build': '11' })
      expect(outdated.statusCode).toBe(426)
      expect(outdated.json()).toEqual({ error: 'app_outdated' })
      // Without it the page cannot read the status.
      expect(outdated.headers['access-control-allow-origin']).toBe(origin)
      expect((await read({ origin, 'x-app-build': '12, 12' })).statusCode).toBe(426)
      expect((await read({ origin, 'x-app-build': '12' })).statusCode).toBe(200)
      expect((await read({ origin })).statusCode).toBe(200)
    }
    expect((await read({ origin: webAppUrl, 'x-app-build': '1' })).statusCode).toBe(200)
  })

  it('still answers the CORS preflight of the web app', async () => {
    const server = buildApp(productionEnv)

    const preflight = await server.inject({
      method: 'OPTIONS',
      url: '/probe',
      headers: { origin: webAppUrl, 'access-control-request-method': 'POST' },
    })
    expect(preflight.statusCode).toBe(204)
    expect(preflight.headers['access-control-allow-origin']).toBe(webAppUrl)
  })

  it('allows any origin outside production, like CORS', async () => {
    const server = buildApp(parseEnv({}))

    const response = await server.inject({
      method: 'POST',
      url: '/probe',
      headers: { origin: 'http://192.168.1.20:5173' },
    })
    expect(response.statusCode).toBe(200)
  })
})
