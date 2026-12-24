import { describe, expect, it } from 'vitest'
import { buildServer } from './server.js'
import { testGameConfig } from './test/testGameConfig.js'

function testServer() {
  return buildServer({
    ...testGameConfig,
    checkReadiness: async () => {},
  })
}

describe('buildServer', () => {
  it('no longer serves the removed /v1/factories routes', async () => {
    const response = await testServer().inject({
      method: 'POST',
      url: '/v1/factories/factory-1/catch-up',
      payload: { elapsed_seconds: 60 },
    })

    expect(response.statusCode).toBe(404)
    expect(response.json()).toEqual({ error: 'not_found' })
  })

  /**
   * The two documented exceptions to the error envelope that come from CORS (`docs/route.md`,
   * section 3.2). These tests fail if they change, so the documentation can be updated.
   */
  describe('CORS', () => {
    const origin = 'https://beltwork.example'

    it('answers an invalid preflight with a plain-text 400 from @fastify/cors', async () => {
      const response = await testServer().inject({
        method: 'OPTIONS',
        url: '/live',
        headers: { origin },
      })

      expect(response.statusCode).toBe(400)
      expect(response.headers['content-type']).toMatch(/^text\/plain/)
      expect(response.body).toBe('Invalid Preflight Request')
    })

    it('answers an invalid URL with the envelope but without CORS headers', async () => {
      const app = testServer()
      const valid = await app.inject({ method: 'GET', url: '/live', headers: { origin } })
      expect(valid.headers['access-control-allow-origin']).toBe(origin)

      const badUrl = await app.inject({ method: 'GET', url: '/live%E0%A4%A', headers: { origin } })
      expect(badUrl.statusCode).toBe(400)
      expect(badUrl.json()).toMatchObject({ error: 'invalid_payload' })
      expect(badUrl.headers['access-control-allow-origin']).toBeUndefined()
    })
  })
})
