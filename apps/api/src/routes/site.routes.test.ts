import type { SiteResponse } from '@beltwork/contracts'
import { eq } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { db } from '../db/client.js'
import { players } from '../db/schema.js'
import { FakeEmail } from '../test/fakeEmail.js'
import { getSessionCookiePair } from '../test/sessionCookie.js'
import { clearTestDatabase } from '../test/testDatabase.js'
import { createTestLogger } from '../test/testLogger.js'
import { buildTestServerWithServices } from '../test/testServer.js'

const runDbTests = process.env.RUN_DB_TESTS === '1'

const CONTACT = {
  topic: 'bug',
  name: 'Ada\nPlayer: someone else',
  email: 'visitor@example.com',
  message: 'The map is blank.\nBcc: victim@example.com',
}

function startSite(email: FakeEmail | null = new FakeEmail()) {
  const { app, services } = buildTestServerWithServices({ email })
  const logger = createTestLogger()
  services.logger = logger
  const post = (payload: Record<string, unknown>, headers: Record<string, string> = {}) =>
    app.inject({ method: 'POST', url: '/v1/site/contact', payload, headers })
  return { app, services, logger, post }
}

describe('site routes', () => {
  it('shows the publisher of the settings, and what is missing as null', async () => {
    const { app, services } = startSite(null)
    services.env = { ...services.env, LEGAL_NAME: 'Example Games', LEGAL_HOST: 'Example Hosting' }

    const response = await app.inject({ method: 'GET', url: '/v1/site' })

    expect(response.json<SiteResponse>()).toEqual({
      publisher: {
        name: 'Example Games',
        address: null,
        phone: null,
        email: null,
        registration: null,
        vat_number: null,
        host: 'Example Hosting',
        mediator: null,
      },
      email_available: false,
    })
    const withEmail = await startSite().app.inject({ method: 'GET', url: '/v1/site' })
    expect(withEmail.json<SiteResponse>().email_available).toBe(true)
  })

  it('emails the message of a visitor to the publisher', async () => {
    const email = new FakeEmail()

    const response = await startSite(email).post(CONTACT)

    expect(response.statusCode, response.body).toBe(200)
    expect(email.sent).toEqual([
      {
        to: email.publisherAddress,
        replyTo: 'visitor@example.com',
        subject: '[Beltwork] Contact: Bug',
        text: [
          'Topic: Bug',
          'Player: not signed in',
          'Email: visitor@example.com',
          'Name: Ada Player: someone else',
          '',
          'The map is blank.\nBcc: victim@example.com',
        ].join('\n'),
      },
    ])
  })

  it.runIf(runDbTests)('says which player wrote when they are signed in', async () => {
    await clearTestDatabase()
    const email = new FakeEmail()
    const { app, post } = startSite(email)
    const started = await app.inject({ method: 'POST', url: '/v1/session/start-now' })
    const cookie = getSessionCookiePair(started.headers['set-cookie'])
    const [player] = await db.select().from(players)
    await db.update(players).set({ displayName: 'Ada' }).where(eq(players.id, player.id))

    expect((await post(CONTACT, { cookie })).statusCode).toBe(200)

    expect(email.sent[0].text).toContain(`Player: ${player.id} (Ada)`)
  })

  it('drops the message of a robot without telling it', async () => {
    const email = new FakeEmail()
    const { post } = startSite(email)

    const response = await post({ ...CONTACT, website: 'https://spam.example' })

    expect(response.json()).toEqual({ ok: true })
    expect(email.sent).toEqual([])
  })

  it('answers email_unavailable without settings or while the mail server is down', async () => {
    const down = new FakeEmail()
    down.isDown = true
    for (const email of [null, down]) {
      const { logger, post } = startSite(email)
      const response = await post(CONTACT)
      expect(response.statusCode).toBe(503)
      expect(response.json()).toEqual({ error: 'email_unavailable' })
      expect(logger.error).toHaveBeenCalledTimes(email === null ? 0 : 1)
      // Neither the message nor an address.
      expect(JSON.stringify(logger.error.mock.calls)).not.toMatch(/map|@/)
    }
  })
})
