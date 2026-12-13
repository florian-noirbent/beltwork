import Fastify from 'fastify'
import { describe, expect, it } from 'vitest'
import { parseEnv } from '../env-schema.js'
import { corsOrigin, registerHttpPlugins } from './plugins.js'

const webAppUrl = 'https://beltwork.example'

const productionEnv = parseEnv({
  NODE_ENV: 'production',
  SESSION_COOKIE_SECRET: 'p'.repeat(32),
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
