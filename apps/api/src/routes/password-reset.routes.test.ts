import type { AuthenticatedSessionResponse, SessionBootstrapResponse } from '@beltwork/contracts'
import { eq } from 'drizzle-orm'
import { describe, expect, it, vi } from 'vitest'
import { db } from '../db/client.js'
import { passwordResetTokens, players } from '../db/schema.js'
import {
  PASSWORD_RESET_DURATION_MS,
  PASSWORD_RESET_PAUSE_MS,
  sendPasswordResetEmail,
} from '../services/password-reset.service.js'
import { FakeEmail } from '../test/fakeEmail.js'
import { getSessionCookiePair } from '../test/sessionCookie.js'
import { createTestClock } from '../test/testClock.js'
import { clearTestDatabase } from '../test/testDatabase.js'
import { createTestLogger } from '../test/testLogger.js'
import { buildTestServerWithServices } from '../test/testServer.js'

const runDbTests = process.env.RUN_DB_TESTS === '1'

const EMAIL = 'pilot@example.com'
const OLD_PASSWORD = 'the old password'
const NEW_PASSWORD = 'the new password'

/** With one player who has an email and a password. */
async function startPlayer() {
  await clearTestDatabase()
  const email = new FakeEmail()
  const clock = createTestClock()
  const { app, services } = buildTestServerWithServices({
    email,
    clock,
    verifyGoogleIdToken: () =>
      Promise.resolve({ sub: 'google-1', email: EMAIL, emailVerified: true }),
  })
  const logger = createTestLogger()
  services.logger = logger
  const post = (url: string, payload: Record<string, unknown> = {}, cookie?: string) =>
    app.inject({
      method: 'POST',
      url,
      payload,
      headers: cookie === undefined ? {} : { cookie },
    })
  const saveCredentials = async (cookie: string, password: string) => {
    const saved = await post(
      '/v1/settings/account',
      { email: EMAIL, password, current_password: OLD_PASSWORD },
      cookie,
    )
    expect(saved.statusCode, saved.body).toBe(200)
    return getSessionCookiePair(saved.headers['set-cookie'])
  }
  const started = await post('/v1/session/start-now')
  const cookie = await saveCredentials(
    getSessionCookiePair(started.headers['set-cookie']),
    OLD_PASSWORD,
  )
  return {
    app,
    services,
    logger,
    email,
    clock,
    cookie,
    post,
    saveCredentials,
    /** Sends the email and waits for it, which the route does not. */
    async requestToken(): Promise<string> {
      await sendPasswordResetEmail(services, EMAIL, 'en')
      return tokenOf(email)
    },
    reset: (token: string, password = NEW_PASSWORD) =>
      post('/v1/auth/password-reset', { token, password }),
    async canSignIn(password: string) {
      return (await post('/v1/auth/login', { email: EMAIL, password })).statusCode === 200
    },
    async isSignedIn(sessionCookie: string) {
      const response = await app.inject({
        method: 'GET',
        url: '/v1/session/bootstrap',
        headers: { cookie: sessionCookie },
      })
      return response.json<SessionBootstrapResponse>().authenticated
    },
  }
}

function tokenOf(email: FakeEmail): string {
  const token = /\/reset-password#token=([\w-]+)$/m.exec(email.sent.at(-1)?.text ?? '')?.[1]
  expect(token).toBeDefined()
  return token ?? ''
}

describe('password reset without emails', () => {
  it('answers email_unavailable', async () => {
    const { app } = buildTestServerWithServices()
    const response = await app.inject({
      method: 'POST',
      url: '/v1/auth/password-reset/request',
      payload: { email: EMAIL },
    })
    expect(response.statusCode).toBe(503)
    expect(response.json()).toEqual({ error: 'email_unavailable' })
  })
})

describe.runIf(runDbTests)('password reset', () => {
  it('emails a link that sets the password, signs in and ends every other session', async () => {
    const player = await startPlayer()

    const requested = await player.post('/v1/auth/password-reset/request', {
      email: ' Pilot@Example.com ',
    })
    expect(requested.json()).toEqual({ ok: true })
    await vi.waitFor(() => expect(player.email.sent).toHaveLength(1))
    expect(player.email.sent[0].to).toBe(EMAIL)
    expect(player.email.sent[0].text).toContain('http://localhost:5173/reset-password#token=')

    const token = tokenOf(player.email)
    const [stored] = await db.select().from(passwordResetTokens)
    expect(JSON.stringify(stored)).not.toContain(token)

    const response = await player.reset(token)
    expect(response.statusCode, response.body).toBe(200)
    expect(response.json<AuthenticatedSessionResponse>().profile.email).toBe(EMAIL)
    expect(await player.isSignedIn(getSessionCookiePair(response.headers['set-cookie']))).toBe(true)
    expect(await player.isSignedIn(player.cookie)).toBe(false)
    expect(await player.canSignIn(OLD_PASSWORD)).toBe(false)
    expect(await player.canSignIn(NEW_PASSWORD)).toBe(true)
    expect(JSON.stringify(Object.values(player.logger).map((log) => log.mock.calls))).not.toContain(
      token,
    )
  })

  it('writes the email in the language of the page that asked for it', async () => {
    const player = await startPlayer()

    await player.app.inject({
      method: 'POST',
      url: '/v1/auth/password-reset/request',
      headers: { 'accept-language': 'fr-CA,fr;q=0.9,en;q=0.8' },
      payload: { email: EMAIL },
    })

    await vi.waitFor(() => expect(player.email.sent).toHaveLength(1))
    const [{ subject, text }] = player.email.sent
    expect(subject).toBe('Beltwork\u00a0: choisissez un nouveau mot de passe')
    expect(text).toContain('Ouvrez ce lien')
    expect(text).not.toContain('email.')
    expect(await player.reset(tokenOf(player.email))).toMatchObject({ statusCode: 200 })
  })

  it('links to the web app of the settings', async () => {
    const player = await startPlayer()
    player.services.env = { ...player.services.env, WEB_APP_URL: 'https://beltwork.example' }
    await player.requestToken()
    expect(player.email.sent[0].text).toContain('https://beltwork.example/reset-password#token=')
  })

  it('gives the same answer for an unknown email, and sends nothing', async () => {
    const player = await startPlayer()

    const response = await player.post('/v1/auth/password-reset/request', {
      email: 'nobody@example.com',
    })
    await sendPasswordResetEmail(player.services, 'nobody@example.com', 'en')

    expect(response.statusCode).toBe(200)
    expect(response.json()).toEqual({ ok: true })
    expect(player.email.sent).toEqual([])
  })

  it('answers before the email is sent, also when it then fails', async () => {
    const player = await startPlayer()
    player.email.isDown = true

    const response = await player.post('/v1/auth/password-reset/request', { email: EMAIL })
    expect(response.json()).toEqual({ ok: true })
    await vi.waitFor(async () => {
      expect(player.logger.error).toHaveBeenCalled()
      expect(await db.select().from(passwordResetTokens)).toEqual([])
    })

    // The failed one does not count, so the player can ask again at once.
    player.email.isDown = false
    await player.requestToken()
  })

  it('sends one email per account every two minutes, however many ask at once', async () => {
    const player = await startPlayer()
    const request = () => sendPasswordResetEmail(player.services, EMAIL, 'en')

    await Promise.all([request(), request(), request()])
    player.clock.advance(PASSWORD_RESET_PAUSE_MS - 1)
    await request()
    expect(player.email.sent).toHaveLength(1)

    const first = tokenOf(player.email)
    player.clock.advance(1)
    await request()
    expect(player.email.sent).toHaveLength(2)

    // Both links work until one is used, which ends the other.
    expect((await player.reset(first)).statusCode).toBe(200)
    expect((await player.reset(tokenOf(player.email))).statusCode).toBe(400)
  })

  it('takes a token once, when two requests use it together', async () => {
    const player = await startPlayer()
    const token = await player.requestToken()

    const responses = await Promise.all([
      player.reset(token, 'first password'),
      player.reset(token, 'second password'),
    ])

    expect(responses.map((response) => response.statusCode).sort()).toEqual([200, 400])
    const winner = responses[0].statusCode === 200 ? 'first password' : 'second password'
    expect(await player.canSignIn(winner)).toBe(true)
  })

  it('refuses an unknown or expired token, and changes nothing', async () => {
    const player = await startPlayer()
    const token = await player.requestToken()
    player.clock.advance(PASSWORD_RESET_DURATION_MS)

    for (const refused of [token, 'unknown']) {
      const response = await player.reset(refused)
      expect(response.statusCode).toBe(400)
      expect(response.json()).toEqual({ error: 'invalid_reset_token' })
    }
    expect(await player.canSignIn(OLD_PASSWORD)).toBe(true)
  })

  it('refuses the token of a link sent before the credentials changed', async () => {
    const player = await startPlayer()
    const token = await player.requestToken()

    await player.saveCredentials(player.cookie, 'changed meanwhile')

    expect((await player.reset(token)).statusCode).toBe(400)
    expect(await player.canSignIn('changed meanwhile')).toBe(true)
  })

  it('keeps the token when only the name changes', async () => {
    const player = await startPlayer()
    const token = await player.requestToken()
    await player.post('/v1/settings/account', { display_name: 'Ada' }, player.cookie)
    expect((await player.reset(token)).statusCode).toBe(200)
  })

  it('lets a player who only used Google set a password, and keeps the Google sign-in', async () => {
    const player = await startPlayer()
    await db.delete(players)
    const google = () => player.post('/v1/auth/google', { id_token: 'token' })
    const { profile } = (await google()).json<AuthenticatedSessionResponse>()

    expect((await player.reset(await player.requestToken())).statusCode).toBe(200)

    expect(await player.canSignIn(NEW_PASSWORD)).toBe(true)
    expect((await google()).json<AuthenticatedSessionResponse>().profile).toEqual({
      ...profile,
      has_password: true,
    })
    const [row] = await db.select().from(players).where(eq(players.id, profile.id))
    expect(row.authType).toBe('google')
  })
})
