import { describe, expect, it } from 'vitest'
import { buildTestServer } from '../test/testServer.js'
import type {
  ApiErrorResponse,
  AuthenticatedSessionResponse,
  SessionBootstrapResponse,
} from '@beltwork/contracts'
import { clearTestDatabase } from '../test/testDatabase.js'
import { getSessionCookiePair } from '../test/sessionCookie.js'

describe('auth routes', () => {
  it('returns unauthenticated when bootstrap has no session cookie', async () => {
    const app = buildTestServer({
      checkReadiness: async () => {},
    })

    const response = await app.inject({
      method: 'GET',
      url: '/v1/session/bootstrap',
    })

    expect(response.statusCode).toBe(200)
    expect(response.json()).toEqual({ authenticated: false })
  })

  it('ignores a cookie of the site whose percent-encoding is invalid', async () => {
    const app = buildTestServer({
      checkReadiness: async () => {},
    })

    const response = await app.inject({
      method: 'GET',
      url: '/v1/session/bootstrap',
      headers: { cookie: 'other_app=%E0%A4%A' },
    })

    expect(response.statusCode).toBe(200)
    expect(response.json()).toEqual({ authenticated: false })
  })

  it('validates login payload', async () => {
    const app = buildTestServer({
      checkReadiness: async () => {},
    })

    const response = await app.inject({
      method: 'POST',
      url: '/v1/auth/login',
      payload: {
        email: 'not-an-email',
        password: '',
      },
    })

    expect(response.statusCode).toBe(400)
    expect(response.json<ApiErrorResponse>().error).toBe('invalid_payload')
  })

  it('returns invalid_google_token when verifier rejects token', async () => {
    const app = buildTestServer({
      checkReadiness: async () => {},
      verifyGoogleIdToken: () => Promise.reject(new Error('bad token')),
    })

    const response = await app.inject({
      method: 'POST',
      url: '/v1/auth/google',
      payload: {
        id_token: 'invalid-token',
      },
    })

    expect(response.statusCode).toBe(401)
    expect(response.json()).toEqual({ error: 'invalid_google_token' })
  })

  it('returns google_email_not_verified when verifier enforces verified email', async () => {
    const app = buildTestServer({
      checkReadiness: async () => {},
      verifyGoogleIdToken: () => Promise.reject(new Error('google_email_not_verified')),
    })

    const response = await app.inject({
      method: 'POST',
      url: '/v1/auth/google',
      payload: {
        id_token: 'token-with-unverified-email',
      },
    })

    expect(response.statusCode).toBe(401)
    expect(response.json()).toEqual({ error: 'google_email_not_verified' })
  })

  it('requires auth for google-link endpoint', async () => {
    const app = buildTestServer({
      checkReadiness: async () => {},
    })

    const response = await app.inject({
      method: 'POST',
      url: '/v1/settings/account/google-link',
      payload: {
        id_token: 'any-token',
      },
    })

    expect(response.statusCode).toBe(401)
    expect(response.json()).toEqual({ error: 'unauthorized' })
  })

  it('requires auth for save settings endpoint', async () => {
    const app = buildTestServer({
      checkReadiness: async () => {},
    })

    const response = await app.inject({
      method: 'POST',
      url: '/v1/settings/account',
      payload: {
        display_name: 'Pilot',
      },
    })

    expect(response.statusCode).toBe(401)
    expect(response.json()).toEqual({ error: 'unauthorized' })
  })

  it('always clears cookie on logout', async () => {
    const app = buildTestServer({
      checkReadiness: async () => {},
    })

    const response = await app.inject({
      method: 'POST',
      url: '/v1/session/logout',
    })

    expect(response.statusCode).toBe(200)
    expect(response.json()).toEqual({ ok: true })
    expect(response.headers['set-cookie']).toContain('Max-Age=0')
  })

  it.runIf(process.env.RUN_DB_TESTS === '1')(
    'creates guest session on start-now and bootstraps profile from cookie',
    async () => {
      await clearTestDatabase()

      const app = buildTestServer({
        checkReadiness: async () => {},
      })

      const startNowResponse = await app.inject({
        method: 'POST',
        url: '/v1/session/start-now',
      })

      expect(startNowResponse.statusCode).toBe(200)
      expect(startNowResponse.json<AuthenticatedSessionResponse>().authenticated).toBe(true)

      const cookiePair = getSessionCookiePair(startNowResponse.headers['set-cookie'])
      const bootstrapResponse = await app.inject({
        method: 'GET',
        url: '/v1/session/bootstrap',
        headers: {
          cookie: cookiePair,
        },
      })

      expect(bootstrapResponse.statusCode).toBe(200)
      expect(bootstrapResponse.json<SessionBootstrapResponse>()).toMatchObject({
        authenticated: true,
        profile: { auth_type: 'guest' },
      })
    },
  )

  it.runIf(process.env.RUN_DB_TESTS === '1')(
    'answers email_already_used when another player already has the email',
    async () => {
      await clearTestDatabase()

      const app = buildTestServer({
        checkReadiness: async () => {},
      })

      async function startGuestSession(): Promise<string> {
        const response = await app.inject({
          method: 'POST',
          url: '/v1/session/start-now',
        })
        return getSessionCookiePair(response.headers['set-cookie'])
      }

      const firstCookie = await startGuestSession()
      const secondCookie = await startGuestSession()
      const credentials = { email: 'pilot@example.com', password: 'correct horse battery' }

      const firstSaveResponse = await app.inject({
        method: 'POST',
        url: '/v1/settings/account',
        headers: { cookie: firstCookie },
        payload: credentials,
      })
      expect(firstSaveResponse.statusCode).toBe(200)

      const secondSaveResponse = await app.inject({
        method: 'POST',
        url: '/v1/settings/account',
        headers: { cookie: secondCookie },
        payload: { ...credentials, email: 'Pilot@Example.com' },
      })
      expect(secondSaveResponse.statusCode).toBe(409)
      expect(secondSaveResponse.json<ApiErrorResponse>()).toEqual({ error: 'email_already_used' })
    },
  )
})
