import Fastify from 'fastify'
import { describe, expect, it } from 'vitest'
import { parseEnv } from '../env-schema.js'
import { apiRoutes } from '@beltwork/contracts'
import { corsOrigin, httpServerOptions, registerHttpPlugins } from './plugins.js'

const webAppUrl = 'https://beltwork.example'

const productionEnv = parseEnv({
  NODE_ENV: 'production',
  SESSION_COOKIE_SECRET: 'p'.repeat(32),
  METRICS_TOKEN: 'm'.repeat(32),
  CHAT_MODERATION_ENABLED: 'false',
  WEB_APP_URL: webAppUrl,
})

/**
 * Sends a CORS preflight for `GET /probe` from an origin.
 *
 * @param env Environment the server is built with.
 * @param origin Value of the `Origin` header.
 * @returns The `access-control-allow-origin` header of the answer, if any.
 */
async function preflightAllowOrigin(env: ReturnType<typeof parseEnv>, origin: string) {
  const app = Fastify()
  registerHttpPlugins(app, env)
  app.get('/probe', () => ({ ok: true }))
  const response = await app.inject({
    method: 'OPTIONS',
    url: '/probe',
    headers: { origin, 'access-control-request-method': 'GET' },
  })
  await app.close()
  return response.headers['access-control-allow-origin']
}

describe('corsOrigin', () => {
  it('allows only WEB_APP_URL in production', () => {
    expect(corsOrigin(productionEnv)).toBe(webAppUrl)
  })

  it('refuses every origin in production when WEB_APP_URL is missing', () => {
    expect(corsOrigin({ NODE_ENV: 'production', WEB_APP_URL: undefined })).toBe(false)
  })

  it('reflects any origin outside production', () => {
    expect(corsOrigin({ NODE_ENV: 'development', WEB_APP_URL: webAppUrl })).toBe(true)
    expect(corsOrigin({ NODE_ENV: 'test', WEB_APP_URL: undefined })).toBe(true)
  })
})

describe('registerHttpPlugins', () => {
  it('allows only the web app origin in production, whatever the request origin', async () => {
    // A fixed allowed origin is sent as is: a browser on another origin sees a mismatch and
    // refuses the response.
    expect(await preflightAllowOrigin(productionEnv, webAppUrl)).toBe(webAppUrl)
    expect(await preflightAllowOrigin(productionEnv, 'https://elsewhere.example')).toBe(webAppUrl)
  })

  it('answers a development preflight for any origin', async () => {
    const origin = 'http://192.168.1.20:5173'
    expect(await preflightAllowOrigin(parseEnv({}), origin)).toBe(origin)
  })
})

describe('httpServerOptions', () => {
  const loginUrl = apiRoutes.auth.login.path

  /**
   * Fastify instance built like `buildServerWithServices`, with a rate limit of one request per
   * client on the login route.
   */
  function buildApp(trustProxy: string | undefined) {
    const env = parseEnv({ TRUST_PROXY: trustProxy, AUTH_RATE_LIMIT_MAX: '1' })
    const app = Fastify(httpServerOptions(env))
    registerHttpPlugins(app, env)
    app.post(loginUrl, () => ({ ok: true }))
    return app
  }

  /** Sends a login request from `remoteAddress` that claims to forward `forwardedFor`. */
  function login(app: ReturnType<typeof buildApp>, remoteAddress: string, forwardedFor: string) {
    return app.inject({
      method: 'POST',
      url: loginUrl,
      remoteAddress,
      headers: { 'x-forwarded-for': forwardedFor },
    })
  }

  it('ignores X-Forwarded-For by default, so a client cannot pick its rate-limit key', async () => {
    const app = buildApp(undefined)
    expect((await login(app, '203.0.113.1', '198.51.100.1')).statusCode).toBe(200)
    expect((await login(app, '203.0.113.1', '198.51.100.2')).statusCode).toBe(429)
    await app.close()
  })

  it('keys the rate limit on the forwarded client behind a trusted proxy', async () => {
    const app = buildApp('10.0.0.0/8')
    expect((await login(app, '10.0.0.5', '198.51.100.1')).statusCode).toBe(200)
    expect((await login(app, '10.0.0.5', '198.51.100.1')).statusCode).toBe(429)
    expect((await login(app, '10.0.0.5', '198.51.100.2')).statusCode).toBe(200)
    await app.close()
  })

  it('ignores X-Forwarded-For from an address outside the trusted list', async () => {
    const app = buildApp('10.0.0.0/8')
    expect((await login(app, '203.0.113.1', '198.51.100.1')).statusCode).toBe(200)
    expect((await login(app, '203.0.113.1', '198.51.100.2')).statusCode).toBe(429)
    await app.close()
  })
})
