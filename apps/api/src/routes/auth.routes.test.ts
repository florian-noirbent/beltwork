import {
  APP_ORIGINS,
  COMMANDER_PORTRAIT_COUNT,
  SESSION_ENDED,
  SESSION_TOKEN_HEADER,
  type ApiErrorResponse,
  type AuthenticatedSessionResponse,
  type SessionBootstrapResponse,
} from '@beltwork/contracts'
import { eq } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { db } from '../db/client.js'
import { playerIdentities, players } from '../db/schema.js'
import type { AppleIdentityClaims } from '../types/api.js'
import { buildTestServer } from '../test/testServer.js'
import { clearTestDatabase } from '../test/testDatabase.js'
import { getSessionCookiePair } from '../test/sessionCookie.js'
import { createTestClock } from '../test/testClock.js'

const DAY_MS = 24 * 60 * 60 * 1000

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

  it.runIf(process.env.RUN_DB_TESTS === '1')(
    'stores a random portrait for a new guest, and keeps the portrait the player picks',
    async () => {
      await clearTestDatabase()
      const app = buildTestServer({ checkReadiness: async () => {} })

      const started = await app.inject({ method: 'POST', url: '/v1/session/start-now' })
      const cookie = getSessionCookiePair(started.headers['set-cookie'])
      const { profile } = started.json<AuthenticatedSessionResponse>()
      const [stored] = await db
        .select({ portrait: players.portrait })
        .from(players)
        .where(eq(players.id, profile.id))
      expect(stored?.portrait).toBe(profile.portrait)

      const picked = (profile.portrait % COMMANDER_PORTRAIT_COUNT) + 1
      const saved = await app.inject({
        method: 'POST',
        url: '/v1/settings/account',
        headers: { cookie },
        payload: { portrait: picked },
      })
      expect(saved.statusCode).toBe(200)
      expect(saved.json<AuthenticatedSessionResponse>().profile.portrait).toBe(picked)

      const bootstrap = await app.inject({
        method: 'GET',
        url: '/v1/session/bootstrap',
        headers: { cookie },
      })
      expect(bootstrap.json<AuthenticatedSessionResponse>().profile.portrait).toBe(picked)

      for (const portrait of [0, COMMANDER_PORTRAIT_COUNT + 1]) {
        const refused = await app.inject({
          method: 'POST',
          url: '/v1/settings/account',
          headers: { cookie },
          payload: { portrait },
        })
        expect(refused.statusCode).toBe(400)
        expect(refused.json<ApiErrorResponse>().error).toBe('invalid_payload')
      }
    },
  )

  describe.runIf(process.env.RUN_DB_TESTS === '1')('session rotation', () => {
    const credentials = { email: 'rotate@example.com', password: 'correct horse battery' }

    /** Its Google account has the email of `credentials`. */
    function buildGoogleServer(sub: string) {
      return buildTestServer({
        checkReadiness: async () => {},
        verifyGoogleIdToken: () =>
          Promise.resolve({ sub, email: credentials.email, emailVerified: true }),
      })
    }

    async function signInWithGoogle(app: ReturnType<typeof buildTestServer>) {
      const response = await app.inject({
        method: 'POST',
        url: '/v1/auth/google',
        payload: { id_token: 'token' },
      })
      expect(response.statusCode).toBe(200)
      return response
    }

    async function isSignedIn(app: ReturnType<typeof buildTestServer>, cookie: string) {
      const response = await app.inject({
        method: 'GET',
        url: '/v1/session/bootstrap',
        headers: { cookie },
      })
      return response.json<SessionBootstrapResponse>().authenticated
    }

    async function startGuest(app: ReturnType<typeof buildTestServer>, cookie?: string) {
      const response = await app.inject({
        method: 'POST',
        url: '/v1/session/start-now',
        headers: cookie === undefined ? {} : { cookie },
      })
      expect(response.statusCode).toBe(200)
      return getSessionCookiePair(response.headers['set-cookie'])
    }

    async function saveSettings(
      app: ReturnType<typeof buildTestServer>,
      cookie: string,
      payload: Record<string, string>,
    ) {
      const response = await app.inject({
        method: 'POST',
        url: '/v1/settings/account',
        headers: { cookie },
        payload,
      })
      expect(response.statusCode).toBe(200)
      return response
    }

    async function login(app: ReturnType<typeof buildTestServer>, cookie?: string) {
      const response = await app.inject({
        method: 'POST',
        url: '/v1/auth/login',
        headers: cookie === undefined ? {} : { cookie },
        payload: credentials,
      })
      expect(response.statusCode).toBe(200)
      return getSessionCookiePair(response.headers['set-cookie'])
    }

    it('replaces the guest session when the guest saves an email and a password', async () => {
      await clearTestDatabase()
      const app = buildTestServer({ checkReadiness: async () => {} })
      const guestCookie = await startGuest(app)

      const saved = await saveSettings(app, guestCookie, credentials)
      expect(saved.json<AuthenticatedSessionResponse>().profile.has_password).toBe(true)
      const upgradedCookie = getSessionCookiePair(saved.headers['set-cookie'])

      expect(upgradedCookie).not.toBe(guestCookie)
      expect(await isSignedIn(app, guestCookie)).toBe(false)
      expect(await isSignedIn(app, upgradedCookie)).toBe(true)
    })

    it('revokes every other session of the player when the password changes', async () => {
      await clearTestDatabase()
      const app = buildTestServer({ checkReadiness: async () => {} })
      const guestCookie = await startGuest(app)
      const firstDevice = getSessionCookiePair(
        (await saveSettings(app, guestCookie, credentials)).headers['set-cookie'],
      )
      const secondDevice = await login(app)

      const changed = await saveSettings(app, secondDevice, {
        ...credentials,
        password: 'another long password',
        current_password: credentials.password,
      })
      const changedCookie = getSessionCookiePair(changed.headers['set-cookie'])

      expect(await isSignedIn(app, firstDevice)).toBe(false)
      expect(await isSignedIn(app, secondDevice)).toBe(false)
      expect(await isSignedIn(app, changedCookie)).toBe(true)
    })

    it('asks for the current password before it changes the email or the password', async () => {
      await clearTestDatabase()
      const app = buildTestServer({ checkReadiness: async () => {} })
      const cookie = getSessionCookiePair(
        (await saveSettings(app, await startGuest(app), credentials)).headers['set-cookie'],
      )

      for (const current of [{}, { current_password: 'a wrong password' }]) {
        const refused = await app.inject({
          method: 'POST',
          url: '/v1/settings/account',
          headers: { cookie },
          payload: { email: 'thief@example.com', password: 'another long password', ...current },
        })
        expect(refused.statusCode).toBe(401)
        expect(refused.json()).toEqual({ error: 'invalid_credentials' })
      }
      expect(await isSignedIn(app, await login(app))).toBe(true)
    })

    it('extends the session and its cookie once a day while the player comes back', async () => {
      await clearTestDatabase()
      const clock = createTestClock()
      const app = buildTestServer({ checkReadiness: async () => {}, clock })
      const cookie = await startGuest(app)
      const visit = () =>
        app.inject({ method: 'GET', url: '/v1/session/bootstrap', headers: { cookie } })

      expect((await visit()).headers['set-cookie']).toBeUndefined()
      for (let visits = 0; visits < 3; visits += 1) {
        clock.advance(20 * DAY_MS)
        const back = await visit()
        expect(back.json<SessionBootstrapResponse>().authenticated).toBe(true)
        expect(getSessionCookiePair(back.headers['set-cookie'])).toBe(cookie)
        expect((await visit()).headers['set-cookie']).toBeUndefined()
      }

      clock.advance(31 * DAY_MS)
      const late = await visit()
      expect(late.json()).toEqual({ authenticated: false })
      expect(late.headers['set-cookie']).toBeUndefined()
    })

    it('gives the player of a new Google account a name of the game', async () => {
      await clearTestDatabase()
      const app = buildGoogleServer('google-new')

      const response = await signInWithGoogle(app)

      const { profile } = response.json<AuthenticatedSessionResponse>()
      expect(profile.display_name).toMatch(/^\w+ \w+ \d{4}$/)
      expect(profile).toMatchObject({
        auth_type: 'google',
        email: credentials.email,
        has_password: false,
      })
    })

    it('takes an account over for the Google owner of its email', async () => {
      await clearTestDatabase()
      const app = buildGoogleServer('google-owner')
      const squatter = getSessionCookiePair(
        (await saveSettings(app, await startGuest(app), credentials)).headers['set-cookie'],
      )
      const [{ id: playerId }] = await db.select({ id: players.id }).from(players)
      await db
        .insert(playerIdentities)
        .values({ playerId, provider: 'google', providerUserId: 'google-squatter' })

      const owner = await signInWithGoogle(app)

      expect(owner.json<AuthenticatedSessionResponse>().profile.id).toBe(playerId)
      expect(await isSignedIn(app, getSessionCookiePair(owner.headers['set-cookie']))).toBe(true)
      expect(await isSignedIn(app, squatter)).toBe(false)
      const passwordLogin = await app.inject({
        method: 'POST',
        url: '/v1/auth/login',
        payload: credentials,
      })
      expect(passwordLogin.statusCode).toBe(401)
      expect(await db.select().from(playerIdentities)).toMatchObject([
        { playerId, providerUserId: 'google-owner' },
      ])
    })

    it('keeps the password of a player who linked Google themselves', async () => {
      await clearTestDatabase()
      const app = buildGoogleServer('google-linked')
      const cookie = getSessionCookiePair(
        (await saveSettings(app, await startGuest(app), credentials)).headers['set-cookie'],
      )
      await app.inject({
        method: 'POST',
        url: '/v1/settings/account/google-link',
        headers: { cookie },
        payload: { id_token: 'token' },
      })

      expect((await signInWithGoogle(app)).statusCode).toBe(200)
      await login(app)
    })

    describe('with Apple', () => {
      const PROVEN = { sub: 'apple-1', email: credentials.email }

      /** Its Google account and its Apple account have the email of `credentials`. */
      function buildAppleServer(identity: AppleIdentityClaims = PROVEN) {
        return buildTestServer({
          checkReadiness: async () => {},
          verifyGoogleIdToken: () =>
            Promise.resolve({ sub: 'google-1', email: credentials.email, emailVerified: true }),
          appleSignIn: {
            verifyIdentityToken: () => Promise.resolve(identity),
            exchangeCode: (_code, client) => Promise.resolve({ client, refreshToken: 'refresh' }),
            revokeAccess: () => Promise.resolve(),
          },
        })
      }

      async function signInWithApple(app: ReturnType<typeof buildTestServer>) {
        const response = await app.inject({
          method: 'POST',
          url: '/v1/auth/apple',
          payload: { id_token: 'token' },
        })
        expect(response.statusCode, response.body).toBe(200)
        return response.json<AuthenticatedSessionResponse>().profile
      }

      it('gives two players without a proven email an account each, and finds them again', async () => {
        await clearTestDatabase()
        const first = await signInWithApple(buildAppleServer({ sub: 'apple-1', email: null }))
        const second = await signInWithApple(buildAppleServer({ sub: 'apple-2', email: null }))
        const again = await signInWithApple(buildAppleServer({ sub: 'apple-1', email: null }))

        expect(first).toMatchObject({ auth_type: 'apple', email: '', apple_linked: true })
        expect(second.id).not.toBe(first.id)
        expect(again.id).toBe(first.id)
      })

      it('takes an account over for the owner of its email', async () => {
        await clearTestDatabase()
        const app = buildAppleServer()
        const squatter = getSessionCookiePair(
          (await saveSettings(app, await startGuest(app), credentials)).headers['set-cookie'],
        )

        expect(await signInWithApple(app)).toMatchObject({
          auth_type: 'apple',
          has_password: false,
        })
        expect(await isSignedIn(app, squatter)).toBe(false)
      })

      it('joins the Google account with the same email, which stays', async () => {
        await clearTestDatabase()
        const app = buildAppleServer()
        const google = await signInWithGoogle(app)

        const profile = await signInWithApple(app)

        expect(profile).toMatchObject({
          id: google.json<AuthenticatedSessionResponse>().profile.id,
          auth_type: 'google',
          google_linked: true,
          apple_linked: true,
          apple_linked_email: credentials.email,
        })
        expect(await isSignedIn(app, getSessionCookiePair(google.headers['set-cookie']))).toBe(true)
      })

      it('is joined by the Google account with the same email', async () => {
        await clearTestDatabase()
        const app = buildAppleServer()
        const apple = await signInWithApple(app)

        const google = await signInWithGoogle(app)

        expect(google.json<AuthenticatedSessionResponse>().profile).toMatchObject({
          id: apple.id,
          auth_type: 'apple',
          google_linked: true,
          apple_linked: true,
        })
      })

      it('removes a Google account with another email when it takes an account over', async () => {
        await clearTestDatabase()
        const app = buildAppleServer()
        await saveSettings(app, await startGuest(app), credentials)
        const [{ id: playerId }] = await db.select({ id: players.id }).from(players)
        await db.insert(playerIdentities).values({
          playerId,
          provider: 'google',
          providerUserId: 'google-squatter',
          email: 'squatter@example.com',
        })

        expect(await signInWithApple(app)).toMatchObject({ id: playerId, google_linked: false })
      })

      it('keeps the last email of the account', async () => {
        await clearTestDatabase()
        await signInWithApple(buildAppleServer({ sub: 'apple-1', email: 'old@example.com' }))
        await signInWithApple(buildAppleServer({ sub: 'apple-1', email: null }))
        const read = () => db.select({ email: playerIdentities.email }).from(playerIdentities)
        expect(await read()).toEqual([{ email: 'old@example.com' }])

        await signInWithApple(buildAppleServer({ sub: 'apple-1', email: 'new@example.com' }))
        expect(await read()).toEqual([{ email: 'new@example.com' }])
      })

      it('gives one player to first sign-ins with both providers at once', async () => {
        await clearTestDatabase()
        const app = buildAppleServer()
        const [apple, google] = await Promise.all([signInWithApple(app), signInWithGoogle(app)])
        expect(google.json<AuthenticatedSessionResponse>().profile.id).toBe(apple.id)
        expect(await db.select().from(playerIdentities)).toHaveLength(2)
      })

      it('turns a guest who links it into an account, with a new session', async () => {
        await clearTestDatabase()
        const app = buildAppleServer()
        const guestCookie = await startGuest(app)
        const linked = await app.inject({
          method: 'POST',
          url: '/v1/settings/account/apple-link',
          headers: { cookie: guestCookie },
          payload: { id_token: 'token' },
        })
        expect(linked.json<AuthenticatedSessionResponse>().profile).toMatchObject({
          auth_type: 'apple',
          email: credentials.email,
          apple_linked: true,
        })
        expect(await isSignedIn(app, guestCookie)).toBe(false)
        expect(await isSignedIn(app, getSessionCookiePair(linked.headers['set-cookie']))).toBe(true)
      })

      it('is refused while it is off', async () => {
        const app = buildTestServer({ checkReadiness: async () => {} })
        const response = await app.inject({
          method: 'POST',
          url: '/v1/auth/apple',
          payload: { id_token: 'token' },
        })
        expect(response.statusCode).toBe(401)
        expect(response.json()).toEqual({ error: 'invalid_apple_token' })
      })
    })

    it('keeps the session when only the display name changes', async () => {
      await clearTestDatabase()
      const app = buildTestServer({ checkReadiness: async () => {} })
      const guestCookie = await startGuest(app)

      const renamed = await saveSettings(app, guestCookie, { display_name: 'Pilot' })

      expect(renamed.headers['set-cookie']).toBeUndefined()
      expect(await isSignedIn(app, guestCookie)).toBe(true)
    })

    it('revokes the session the browser held before a sign-in', async () => {
      await clearTestDatabase()
      const app = buildTestServer({ checkReadiness: async () => {} })
      const accountCookie = getSessionCookiePair(
        (await saveSettings(app, await startGuest(app), credentials)).headers['set-cookie'],
      )

      const signedInCookie = await login(app, accountCookie)

      expect(signedInCookie).not.toBe(accountCookie)
      expect(await isSignedIn(app, accountCookie)).toBe(false)
      expect(await isSignedIn(app, signedInCookie)).toBe(true)

      const guestCookie = await startGuest(app, signedInCookie)
      expect(await isSignedIn(app, signedInCookie)).toBe(false)
      expect(await isSignedIn(app, guestCookie)).toBe(true)
    })

    it('replaces the session when a Google identity is linked, and not when it was already', async () => {
      await clearTestDatabase()
      const app = buildTestServer({
        checkReadiness: async () => {},
        verifyGoogleIdToken: () =>
          Promise.resolve({
            sub: 'google-rotation',
            email: 'rotation@gmail.example',
            emailVerified: true,
          }),
      })
      const guestCookie = await startGuest(app)

      const link = (cookie: string) =>
        app.inject({
          method: 'POST',
          url: '/v1/settings/account/google-link',
          headers: { cookie },
          payload: { id_token: 'token' },
        })
      const linked = await link(guestCookie)
      expect(linked.statusCode).toBe(200)
      const linkedCookie = getSessionCookiePair(linked.headers['set-cookie'])

      expect(await isSignedIn(app, guestCookie)).toBe(false)
      expect(await isSignedIn(app, linkedCookie)).toBe(true)

      const again = await link(linkedCookie)
      expect(again.statusCode).toBe(200)
      expect(again.headers['set-cookie']).toBeUndefined()
    })
  })
})

describe.skipIf(process.env.RUN_DB_TESTS !== '1')('session of a phone app', () => {
  const [origin] = APP_ORIGINS

  function buildApp() {
    return buildTestServer({ checkReadiness: async () => {} })
  }

  it('gives the token in a header, takes it as a bearer token and ends it at logout', async () => {
    await clearTestDatabase()
    const app = buildApp()
    const started = await app.inject({
      method: 'POST',
      url: '/v1/session/start-now',
      headers: { origin },
    })
    const token = String(started.headers[SESSION_TOKEN_HEADER])
    expect(started.statusCode).toBe(200)
    expect(token).toMatch(/^\S+\.\S+$/)
    expect(started.headers).not.toHaveProperty('set-cookie')
    expect(started.headers['access-control-expose-headers']).toBe(SESSION_TOKEN_HEADER)

    const bootstrap = () =>
      app.inject({
        method: 'GET',
        url: '/v1/session/bootstrap',
        headers: { origin, authorization: `Bearer ${token}` },
      })
    expect((await bootstrap()).json<SessionBootstrapResponse>().authenticated).toBe(true)

    const logout = await app.inject({
      method: 'POST',
      url: '/v1/session/logout',
      headers: { origin, authorization: `Bearer ${token}` },
    })
    expect(logout.headers[SESSION_TOKEN_HEADER]).toBe(SESSION_ENDED)
    expect(logout.headers).not.toHaveProperty('set-cookie')
    expect((await bootstrap()).json()).toEqual({ authenticated: false })
  })

  it('keeps the cookie of a browser and the token of an app apart', async () => {
    await clearTestDatabase()
    const app = buildApp()
    const started = await app.inject({ method: 'POST', url: '/v1/session/start-now' })
    expect(started.headers).not.toHaveProperty(SESSION_TOKEN_HEADER)
    const cookie = getSessionCookiePair(started.headers['set-cookie'])
    const token = decodeURIComponent(cookie.slice(cookie.indexOf('=') + 1))

    const read = (headers: Record<string, string>) =>
      app.inject({ method: 'GET', url: '/v1/station', headers })
    expect((await read({ cookie })).statusCode).toBe(200)
    // A page on the player's computer may have the origin of the Android app.
    expect((await read({ cookie, origin: 'https://localhost' })).statusCode).toBe(401)
    expect((await read({ authorization: `Bearer ${token}` })).statusCode).toBe(401)
    expect((await read({ origin, authorization: `Bearer ${token}` })).statusCode).toBe(200)
    expect((await read({ origin, authorization: 'Bearer forged.token' })).statusCode).toBe(401)
  })
})
