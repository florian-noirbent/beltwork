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
const WITHDRAWAL = {
  name: 'Ada Example',
  email: 'buyer@example.com',
  product: 'vip',
  details: 'Order 42, see https://example.com',
}

function startSite(email: FakeEmail | null = new FakeEmail()) {
  const { app, services } = buildTestServerWithServices({ email })
  const logger = createTestLogger()
  services.logger = logger
  const post = (
    form: 'contact' | 'withdrawal',
    payload: Record<string, unknown>,
    headers: Record<string, string> = {},
  ) => app.inject({ method: 'POST', url: `/v1/site/${form}`, payload, headers })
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

    const response = await startSite(email).post('contact', CONTACT)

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

    expect((await post('contact', CONTACT, { cookie })).statusCode).toBe(200)
    expect((await post('withdrawal', WITHDRAWAL, { cookie })).statusCode).toBe(200)

    expect(email.sent[0].text).toContain(`Player: ${player.id} (Ada)`)
    expect(email.sent[1].text).toContain(`Player: ${player.id} (Ada)`)
  })

  it('emails a withdrawal to the publisher, and its receipt to the buyer', async () => {
    const email = new FakeEmail()
    const { services, post } = startSite(email)

    expect((await post('withdrawal', WITHDRAWAL)).statusCode).toBe(200)

    const { name: product } = services.catalog.config.shop.vip
    const [toPublisher, receipt] = email.sent
    expect(toPublisher).toMatchObject({
      to: email.publisherAddress,
      replyTo: 'buyer@example.com',
    })
    for (const line of [
      'Received: 2026-03-11 18:00:00 UTC',
      `Product: ${product}`,
      'Name: Ada Example',
      WITHDRAWAL.details,
    ]) {
      expect(toPublisher.text).toContain(line)
    }
    expect(receipt.to).toBe('buyer@example.com')
    for (const line of [
      'Received: 2026-03-11 18:00:00 UTC',
      `Product: ${product}`,
      'Email: buyer@example.com',
    ]) {
      expect(receipt.text).toContain(line)
    }
    // Anyone can give a stranger's address, so nothing they typed freely goes there.
    expect(`${receipt.subject} ${receipt.text}`).not.toMatch(/Ada|Order 42|example\.com\//)
  })

  it('drops the message of a robot without telling it', async () => {
    const email = new FakeEmail()
    const { post } = startSite(email)

    for (const [form, payload] of [
      ['contact', CONTACT],
      ['withdrawal', WITHDRAWAL],
    ] as const) {
      const response = await post(form, { ...payload, website: 'https://spam.example' })
      expect(response.json()).toEqual({ ok: true })
    }
    expect(email.sent).toEqual([])
  })

  it('answers email_unavailable without settings or while the mail server is down', async () => {
    const down = new FakeEmail()
    down.isDown = true
    for (const email of [null, down]) {
      const { logger, post } = startSite(email)
      for (const [form, payload] of [
        ['contact', CONTACT],
        ['withdrawal', WITHDRAWAL],
      ] as const) {
        const response = await post(form, payload)
        expect(response.statusCode).toBe(503)
        expect(response.json()).toEqual({ error: 'email_unavailable' })
      }
      expect(logger.error).toHaveBeenCalledTimes(email === null ? 0 : 2)
      // Neither the message nor an address.
      expect(JSON.stringify(logger.error.mock.calls)).not.toMatch(/map|Order|@/)
    }
  })

  it('accepts a withdrawal whose receipt cannot be sent', async () => {
    const email = new FakeEmail()
    email.refusedRecipients.add('buyer@example.com')
    const { logger, post } = startSite(email)

    const response = await post('withdrawal', WITHDRAWAL)

    expect(response.json()).toEqual({ ok: true })
    expect(email.sent).toHaveLength(1)
    expect(logger.error).toHaveBeenCalledWith(
      expect.objectContaining({ kind: 'withdrawal_receipt' }),
      'email_failed',
    )
  })
})
