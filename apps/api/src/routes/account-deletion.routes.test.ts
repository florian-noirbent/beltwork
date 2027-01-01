import { and, eq, isNull } from 'drizzle-orm'
import { describe, expect, it, vi } from 'vitest'
import type { SubscriptionState } from '../application/ports/payments.js'
import { db, pool } from '../db/client.js'
import {
  accounts,
  chatMessages,
  passwordResetTokens,
  playerIdentities,
  players,
  sessions,
  stations,
  vipSubscriptions,
} from '../db/schema.js'
import { readPurchases, sendEvent, startBuyer, type Buyer } from '../test/buyerFixtures.js'
import { getSessionCookiePair } from '../test/sessionCookie.js'
import { testGameCatalog } from '../test/testGameConfig.js'
import type { AppleSignIn } from '../types/api.js'
import { createTestLogger } from '../test/testLogger.js'
import { hashPassword } from '../utils/passwords.js'

const runDbTests = process.env.RUN_DB_TESTS === '1'

const PASSWORD = 'correct horse battery'
const SUBSCRIPTION = 'sub_1'
const DEAL_CHECKOUT = `/v1/shop/deals/${testGameCatalog.config.shop.deals[0].id}/checkout`
const VIP_CHECKOUT = '/v1/shop/vip/checkout'

function post(buyer: Buyer, url: string, payload: Record<string, unknown> = {}) {
  return buyer.app.inject({ method: 'POST', url, payload, headers: { cookie: buyer.cookie } })
}

function deleteAccount(buyer: Buyer, password: string | undefined = PASSWORD) {
  return post(buyer, '/v1/settings/account/delete', { password })
}

async function startAccount(): Promise<Buyer> {
  const buyer = await startBuyer()
  await db
    .update(players)
    .set({ passwordHash: await hashPassword(PASSWORD) })
    .where(eq(players.id, buyer.playerId))
  return buyer
}

async function openCheckout(buyer: Buyer, url: string): Promise<string> {
  const response = await post(buyer, url, { immediate_delivery: true })
  expect(response.statusCode, response.body).toBe(200)
  return (await readPurchases()).at(-1)!.checkoutSessionId!
}

/** The provider has the payment, and has sent no event. */
async function payVip(buyer: Buyer, status: SubscriptionState['status'] = 'active') {
  const checkoutSessionId = await openCheckout(buyer, VIP_CHECKOUT)
  const purchase = (await readPurchases()).at(-1)!
  buyer.payments.subscriptions.set(SUBSCRIPTION, {
    subscriptionId: SUBSCRIPTION,
    purchaseId: purchase.id,
    customerId: 'cus_1',
    status,
    paidUntil: new Date(buyer.clock.now().getTime() + 20 * 24 * 60 * 60_000),
    paymentId: 'pi_1',
  })
  const checkout = {
    checkoutSessionId,
    status: 'paid',
    paymentId: null,
    subscriptionId: SUBSCRIPTION,
  } as const
  buyer.payments.checkouts.set(checkoutSessionId, checkout)
  return checkout
}

async function startVip(status?: SubscriptionState['status']): Promise<Buyer> {
  const buyer = await startAccount()
  const checkout = await payVip(buyer, status)
  expect((await sendEvent(buyer, { kind: 'checkout', ...checkout })).statusCode).toBe(200)
  return buyer
}

async function playerExists(buyer: Buyer): Promise<boolean> {
  const rows = await db
    .select({ id: players.id })
    .from(players)
    .where(eq(players.id, buyer.playerId))
  return rows.length > 0
}

function subscriptionStatus(buyer: Buyer) {
  return buyer.payments.subscriptions.get(SUBSCRIPTION)?.status
}

/** Every table with a text of the database that holds one of the words. */
async function tablesHolding(words: readonly string[]): Promise<string[]> {
  const { rows } = await pool.query<{ name: string }>(
    `select table_name as name from information_schema.tables
     where table_schema = 'public' and table_type = 'BASE TABLE'`,
  )
  const holding: string[] = []
  for (const { name } of rows) {
    const found = await pool.query(
      `select 1 from "${name}" as row where row_to_json(row)::text ilike any($1) limit 1`,
      [words.map((word) => `%${word}%`)],
    )
    if (found.rows.length > 0) {
      holding.push(name)
    }
  }
  return holding.sort()
}

describe.runIf(runDbTests)('account deletion', () => {
  it('leaves nothing of the person, and keeps the records of payments without them', async () => {
    const buyer = await startVip()
    const { playerId } = buyer
    await db.update(players).set({ displayName: 'Ada Secretname' }).where(eq(players.id, playerId))
    await db.insert(playerIdentities).values({
      playerId,
      provider: 'google',
      providerUserId: 'google-secret-id',
      email: 'ada@gmail.example',
    })
    await db.insert(passwordResetTokens).values({
      playerId,
      tokenHash: 'hash',
      createdAt: buyer.clock.now(),
      expiresAt: new Date(buyer.clock.now().getTime() + 60_000),
    })
    const posted = await post(buyer, '/v1/chat/messages', { body: 'my secret words' })
    expect(posted.statusCode, posted.body).toBe(200)
    const words = [
      playerId,
      'Ada Secretname',
      'buyer@example.com',
      'google-secret-id',
      'ada@gmail.example',
      'my secret words',
    ]
    expect(await tablesHolding(words)).toEqual(
      expect.arrayContaining(['chat_messages', 'player_identities', 'players', 'purchases']),
    )

    const response = await deleteAccount(buyer)

    expect(response.statusCode, response.body).toBe(200)
    expect(response.json()).toEqual({ ok: true })
    expect(String(response.headers['set-cookie'])).toContain('Max-Age=0')
    expect(await tablesHolding(words)).toEqual([])
    expect(await db.select().from(stations)).toEqual([])
    expect(await db.select().from(sessions)).toEqual([])
    expect(await readPurchases()).toMatchObject([{ playerId: null, status: 'paid' }])
    expect(await db.select().from(vipSubscriptions)).toMatchObject([
      { playerId: null, status: 'ended' },
    ])
    // The ledger stays whole (ADR-0008).
    const wallets = await db
      .select()
      .from(accounts)
      .where(and(eq(accounts.kind, 'wallet'), isNull(accounts.playerId)))
    expect(wallets).toHaveLength(1)
    expect((await deleteAccount(buyer)).statusCode).toBe(401)
  })

  it('leaves the other players and their messages alone', async () => {
    const buyer = await startAccount()
    const started = await buyer.app.inject({ method: 'POST', url: '/v1/session/start-now' })
    const other = { ...buyer, cookie: getSessionCookiePair(started.headers['set-cookie']) }
    expect((await post(other, '/v1/chat/messages', { body: 'hello' })).statusCode).toBe(200)

    expect((await deleteAccount(buyer)).statusCode).toBe(200)

    expect(await db.select().from(players)).toHaveLength(1)
    expect(await db.select().from(chatMessages)).toMatchObject([{ body: 'hello' }])
  })

  it('asks for the password of a player who has one, and only of them', async () => {
    const buyer = await startAccount()
    for (const payload of [{}, { password: 'wrong' }]) {
      const response = await post(buyer, '/v1/settings/account/delete', payload)
      expect(response.statusCode).toBe(401)
      expect(response.json()).toEqual({ error: 'invalid_credentials' })
    }
    expect(await playerExists(buyer)).toBe(true)

    const guest = await startBuyer({ isGuest: true })
    expect((await post(guest, '/v1/settings/account/delete')).statusCode).toBe(200)
    expect(await playerExists(guest)).toBe(false)
  })

  it.each(['active', 'past_due'] as const)(
    'ends a subscription that is %s at the provider',
    async (status) => {
      const buyer = await startVip(status)
      expect((await deleteAccount(buyer)).statusCode).toBe(200)
      expect(subscriptionStatus(buyer)).toBe('ended')
    },
  )

  it('deletes nothing while the provider does not answer', async () => {
    const buyer = await startVip()
    buyer.payments.isDown = true

    const response = await deleteAccount(buyer)

    expect(response.statusCode).toBe(503)
    expect(response.json()).toEqual({ error: 'payments_unavailable' })
    expect(await playerExists(buyer)).toBe(true)

    buyer.payments.isDown = false
    expect((await deleteAccount(buyer)).statusCode).toBe(200)
  })

  it('closes an open payment form, so that it cannot be paid any more', async () => {
    const buyer = await startAccount()
    const checkoutSessionId = await openCheckout(buyer, DEAL_CHECKOUT)

    expect((await deleteAccount(buyer)).statusCode).toBe(200)

    expect(buyer.payments.checkouts.get(checkoutSessionId)?.status).toBe('expired')
    expect(await readPurchases()).toMatchObject([{ playerId: null, status: 'expired' }])
  })

  it('ends the subscription of a form that was paid just before', async () => {
    const buyer = await startAccount()
    await payVip(buyer)

    expect((await deleteAccount(buyer)).statusCode).toBe(200)

    expect(subscriptionStatus(buyer)).toBe('ended')
    expect(await readPurchases()).toMatchObject([{ playerId: null, status: 'paid' }])
  })

  it('closes a payment form that opens during the deletion', async () => {
    const buyer = await startAccount()
    const { payments } = buyer
    const createCheckout = payments.createCheckout.bind(payments)
    payments.createCheckout = async (order) => {
      expect((await deleteAccount(buyer)).statusCode).toBe(200)
      return createCheckout(order)
    }

    const response = await post(buyer, DEAL_CHECKOUT, { immediate_delivery: true })

    expect(response.json()).toEqual({ error: 'deal_not_available' })
    const [purchase] = await readPurchases()
    expect(purchase).toMatchObject({ playerId: null, status: 'expired' })
    expect(payments.checkouts.get(purchase.checkoutSessionId!)?.status).toBe('expired')
  })

  it('starts again when a payment form opens while the others are being closed', async () => {
    const buyer = await startAccount()
    const { payments } = buyer
    await openCheckout(buyer, DEAL_CHECKOUT)
    const closeCheckout = payments.closeCheckout.bind(payments)
    let hasOpened = false
    payments.closeCheckout = async (checkoutSessionId) => {
      if (!hasOpened) {
        hasOpened = true
        await openCheckout(buyer, VIP_CHECKOUT)
      }
      return closeCheckout(checkoutSessionId)
    }

    expect((await deleteAccount(buyer)).statusCode).toBe(200)

    expect((await readPurchases()).map((purchase) => purchase.status)).toEqual([
      'expired',
      'expired',
    ])
  })

  it('answers the payment events that come after the deletion, and reports what was charged', async () => {
    const buyer = await startAccount()
    const checkoutSessionId = await openCheckout(buyer, DEAL_CHECKOUT)
    const processing = {
      kind: 'checkout',
      checkoutSessionId,
      status: 'processing',
      paymentId: 'pi_2',
      subscriptionId: null,
    } as const
    // A bank payment that has started cannot be stopped.
    buyer.payments.checkouts.set(checkoutSessionId, processing)
    expect((await deleteAccount(buyer)).statusCode).toBe(200)
    const logger = createTestLogger()
    buyer.services.logger = logger

    for (let time = 0; time < 2; time += 1) {
      const paid = await sendEvent(buyer, { ...processing, status: 'paid' })
      expect(paid.statusCode, paid.body).toBe(200)
    }

    expect(await readPurchases()).toMatchObject([{ playerId: null, status: 'paid' }])
    expect(logger.error).toHaveBeenCalledTimes(1)
    expect(logger.error).toHaveBeenCalledWith(expect.anything(), 'purchase_paid_without_station')
    const refund = await sendEvent(buyer, { kind: 'refund', paymentId: 'pi_2' })
    expect(refund.statusCode).toBe(200)
  })

  describe('of a player who signs in with Apple', () => {
    /** With an `origin` of the phone apps, whose session is a bearer token. */
    async function deleteWithApple(
      code: string | undefined,
      apple: Partial<AppleSignIn> = {},
      origin?: string,
    ) {
      const buyer = await startAccount()
      await db.insert(playerIdentities).values([
        { playerId: buyer.playerId, provider: 'apple', providerUserId: 'apple-1' },
        { playerId: buyer.playerId, provider: 'google', providerUserId: 'google-1' },
      ])
      const logger = createTestLogger()
      const appleSignIn = {
        verifyIdentityToken: vi.fn(() => Promise.reject(new Error('unused'))),
        exchangeCode: vi.fn<AppleSignIn['exchangeCode']>((_code, client) =>
          Promise.resolve({ client, refreshToken: 'refresh' }),
        ),
        revokeAccess: vi.fn(() => Promise.resolve()),
        ...apple,
      }
      Object.assign(buyer.services, { logger, appleSignIn })
      const token = decodeURIComponent(buyer.cookie.slice(buyer.cookie.indexOf('=') + 1))
      const response = await buyer.app.inject({
        method: 'POST',
        url: '/v1/settings/account/delete',
        payload: { password: PASSWORD, apple_authorization_code: code },
        headers:
          origin === undefined
            ? { cookie: buyer.cookie }
            : { origin, authorization: `Bearer ${token}` },
      })
      return { response, appleSignIn, logger, isDeleted: !(await playerExists(buyer)) }
    }

    it('ends the access to the Apple account with a new code', async () => {
      const { isDeleted, appleSignIn } = await deleteWithApple('code')
      expect(isDeleted).toBe(true)
      expect(appleSignIn.exchangeCode).toHaveBeenCalledExactlyOnceWith('code', 'web', ['apple-1'])
      expect(appleSignIn.revokeAccess).toHaveBeenCalledExactlyOnceWith({
        client: 'web',
        refreshToken: 'refresh',
      })
    })

    it('tells Apple that a code comes from the app', async () => {
      const { isDeleted, appleSignIn } = await deleteWithApple('code', {}, 'capacitor://localhost')
      expect(isDeleted).toBe(true)
      expect(appleSignIn.exchangeCode).toHaveBeenCalledExactlyOnceWith('code', 'app', ['apple-1'])
      expect(appleSignIn.revokeAccess).toHaveBeenCalledExactlyOnceWith({
        client: 'app',
        refreshToken: 'refresh',
      })
    })

    it('deletes without a code', async () => {
      const { isDeleted, appleSignIn } = await deleteWithApple(undefined)
      expect(isDeleted).toBe(true)
      expect(appleSignIn.revokeAccess).not.toHaveBeenCalled()
    })

    it('deletes nothing with a code that Apple refuses', async () => {
      const { isDeleted, response } = await deleteWithApple('old', {
        exchangeCode: () => Promise.reject(new Error('invalid_grant')),
      })
      expect(isDeleted).toBe(false)
      expect(response.statusCode).toBe(401)
      expect(response.json()).toEqual({ error: 'invalid_apple_token' })
    })

    it('deletes when Apple does not take the token back', async () => {
      const { isDeleted, logger } = await deleteWithApple('code', {
        revokeAccess: () => Promise.reject(new Error('down')),
      })
      expect(isDeleted).toBe(true)
      expect(logger.warn).toHaveBeenCalledWith(expect.anything(), 'apple_access_not_revoked')
    })
  })

  it('answers the late events of the subscription it ended', async () => {
    const buyer = await startVip()
    expect((await deleteAccount(buyer)).statusCode).toBe(200)
    const event = { kind: 'subscription', subscriptionId: SUBSCRIPTION } as const
    expect((await sendEvent(buyer, event)).statusCode).toBe(200)
    expect((await sendEvent(buyer, { kind: 'refund', paymentId: 'pi_1' })).statusCode).toBe(200)
  })
})
