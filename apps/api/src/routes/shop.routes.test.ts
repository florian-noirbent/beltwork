import type {
  JournalEventsResponse,
  ShopCheckoutResponse,
  ShopDeal,
  ShopResponse,
  StationSnapshotResponse,
  WalletResponse,
} from '@beltwork/contracts'
import { eq } from 'drizzle-orm'
import type { FastifyInstance } from 'fastify'
import { describe, expect, it } from 'vitest'
import type { CheckoutStatus, PaymentEvent } from '../application/ports/payments.js'
import { db } from '../db/client.js'
import { playerJournalEntries, players, purchases, stations } from '../db/schema.js'
import { FAKE_SIGNATURE, FakePayments } from '../test/fakePayments.js'
import { expectLedgerConsistent } from '../test/invariants.js'
import { getSessionCookiePair } from '../test/sessionCookie.js'
import { readTestStationId } from '../test/stationFixtures.js'
import { createTestClock, type TestClock } from '../test/testClock.js'
import { clearTestDatabase } from '../test/testDatabase.js'
import { testGameCatalog } from '../test/testGameConfig.js'
import { buildTestServerWithServices } from '../test/testServer.js'

const runDbTests = process.env.RUN_DB_TESTS === '1'

const DEAL = testGameCatalog.config.shop.deals[0]
const DEAL_PATH = `/v1/shop/deals/${DEAL.id}`
const OFFER_MS = DEAL.offer_duration_minutes * 60_000

type Buyer = {
  app: FastifyInstance
  clock: TestClock
  payments: FakePayments
  cookie: string
  playerId: string
  stationId: string
}

/** With a saved account and a finished Trade Dock, unless told otherwise. */
async function startBuyer(
  options: { hasTradeDock?: boolean; isGuest?: boolean; shopEnabled?: boolean } = {},
): Promise<Buyer> {
  await clearTestDatabase()
  const clock = createTestClock()
  const payments = new FakePayments()
  const { app, services } = buildTestServerWithServices({ clock, payments })
  services.env = { ...services.env, SHOP_ENABLED: options.shopEnabled ?? true }

  const started = await app.inject({ method: 'POST', url: '/v1/session/start-now' })
  const cookie = getSessionCookiePair(started.headers['set-cookie'])
  const stationId = await readTestStationId(app, cookie)
  const [station] = await db
    .select({ playerId: stations.playerId })
    .from(stations)
    .where(eq(stations.id, stationId))
  const { playerId } = station
  if (options.isGuest !== true) {
    await db
      .update(players)
      .set({ authType: 'local', email: 'buyer@example.com', passwordHash: 'scrypt$x$y' })
      .where(eq(players.id, playerId))
  }
  if (options.hasTradeDock ?? true) {
    await db.insert(playerJournalEntries).values({
      playerId,
      stationId,
      eventType: 'station.building.construction.completed.v1',
      importance: 'info',
      description: 'Trade Dock built.',
      occurredAt: clock.now(),
      metadataJson: { building_type: 'trade_dock' },
    })
  }
  return { app, clock, payments, cookie, playerId, stationId }
}

function get<T>(buyer: Buyer, url: string): Promise<T> {
  return buyer.app
    .inject({ method: 'GET', url, headers: { cookie: buyer.cookie } })
    .then((response) => response.json<T>())
}

function post(buyer: Buyer, action: 'show' | 'checkout') {
  return buyer.app.inject({
    method: 'POST',
    url: `${DEAL_PATH}/${action}`,
    headers: { cookie: buyer.cookie },
  })
}

function sendEvent(buyer: Buyer, event: PaymentEvent | null, signature = FAKE_SIGNATURE) {
  return buyer.app.inject({
    method: 'POST',
    url: '/v1/shop/webhook/stripe',
    headers: { 'content-type': 'application/json', 'stripe-signature': signature },
    payload: JSON.stringify(event),
  })
}

async function readPurchases() {
  return db.select().from(purchases).orderBy(purchases.createdAt)
}

function checkoutEvent(checkoutSessionId: string, status: CheckoutStatus = 'paid'): PaymentEvent {
  return { kind: 'checkout', checkoutSessionId, status, paymentId: 'pi_1' }
}

async function openCheckout(buyer: Buyer): Promise<string> {
  const response = await post(buyer, 'checkout')
  expect(response.statusCode, response.body).toBe(200)
  return (await readPurchases()).at(-1)!.checkoutSessionId!
}

async function readAssets(buyer: Buyer) {
  const station = await get<StationSnapshotResponse>(buyer, '/v1/station')
  const wallet = await get<WalletResponse>(buyer, '/v1/wallet')
  return {
    credits: wallet.balance_credits,
    inventory: new Map(station.inventory.map((line) => [line.resource_key, line.amount])),
  }
}

describe.runIf(runDbTests)('the store', () => {
  it('has nothing to sell while it is switched off', async () => {
    const buyer = await startBuyer({ shopEnabled: false })

    expect(await get<ShopResponse>(buyer, '/v1/shop')).toEqual({
      enabled: false,
      account_required: false,
      deals: [],
      vip: null,
    })
    for (const action of ['show', 'checkout'] as const) {
      const refused = await post(buyer, action)
      expect(refused.statusCode).toBe(409)
      expect(refused.json()).toEqual({ error: 'deal_not_available' })
    }
  })

  it('offers the starter pack once the Trade Dock is finished', async () => {
    const locked = await startBuyer({ hasTradeDock: false })
    expect((await get<ShopResponse>(locked, '/v1/shop')).deals).toEqual([])
    expect((await post(locked, 'show')).statusCode).toBe(409)

    const buyer = await startBuyer()
    expect((await get<ShopResponse>(buyer, '/v1/shop')).deals).toEqual([
      {
        id: DEAL.id,
        name: DEAL.name,
        description: DEAL.description,
        price_cents: DEAL.price_cents,
        currency: DEAL.currency,
        credits: DEAL.contents.credits,
        resources: DEAL.contents.resources,
        ends_at: null,
      },
    ])
  })

  it('starts the time limit when the deal is first shown, and ends it for good', async () => {
    const buyer = await startBuyer()
    const endsAt = new Date(buyer.clock.now().getTime() + OFFER_MS).toISOString()

    expect((await post(buyer, 'show')).json<ShopDeal>().ends_at).toBe(endsAt)
    buyer.clock.advance(OFFER_MS - 1)
    expect((await post(buyer, 'show')).json<ShopDeal>().ends_at).toBe(endsAt)
    expect((await get<ShopResponse>(buyer, '/v1/shop')).deals).toMatchObject([{ ends_at: endsAt }])

    buyer.clock.advance(1)
    expect((await get<ShopResponse>(buyer, '/v1/shop')).deals).toEqual([])
    expect((await post(buyer, 'show')).statusCode).toBe(409)
    expect((await post(buyer, 'checkout')).statusCode).toBe(409)
  })

  it('asks a guest to save their account before they buy', async () => {
    const buyer = await startBuyer({ isGuest: true })

    expect(await get<ShopResponse>(buyer, '/v1/shop')).toMatchObject({ account_required: true })
    const refused = await post(buyer, 'checkout')
    expect(refused.statusCode).toBe(409)
    expect(refused.json()).toEqual({ error: 'account_required' })
    expect(await readPurchases()).toEqual([])
  })

  it('opens one checkout, at the price of the config, however often it is asked', async () => {
    const buyer = await startBuyer()

    const responses = await Promise.all([post(buyer, 'checkout'), post(buyer, 'checkout')])
    responses.push(await post(buyer, 'checkout'))

    const secrets = responses.map((response) => response.json<ShopCheckoutResponse>().client_secret)
    expect(new Set(secrets).size).toBe(1)
    expect(await readPurchases()).toHaveLength(1)
    expect(buyer.payments.orders[0]).toMatchObject({
      dealId: DEAL.id,
      amountCents: DEAL.price_cents,
      currency: DEAL.currency,
    })
  })

  it('gives the contents once, when the payment is confirmed', async () => {
    const buyer = await startBuyer()
    const before = await readAssets(buyer)
    const session = await openCheckout(buyer)
    expect(await readAssets(buyer)).toEqual(before)

    const answers = await Promise.all([
      sendEvent(buyer, checkoutEvent(session)),
      sendEvent(buyer, checkoutEvent(session)),
    ])
    answers.push(await sendEvent(buyer, checkoutEvent(session)))

    expect(answers.map((answer) => answer.statusCode)).toEqual([200, 200, 200])
    const after = await readAssets(buyer)
    expect(after.credits).toBe(before.credits + DEAL.contents.credits)
    for (const { resource_key: key, amount } of DEAL.contents.resources) {
      expect(after.inventory.get(key)).toBe((before.inventory.get(key) ?? 0) + amount)
    }
    const { events } = await get<JournalEventsResponse>(
      buyer,
      '/v1/journal/events?event_type=shop.purchase.received.v1',
    )
    expect(events).toHaveLength(1)
    expect((await get<ShopResponse>(buyer, '/v1/shop')).deals).toEqual([])
    expect((await post(buyer, 'checkout')).statusCode).toBe(409)
    await expectLedgerConsistent()
  })

  it('still gives a checkout that is paid after the offer or the store closed', async () => {
    const buyer = await startBuyer()
    const before = await readAssets(buyer)
    buyer.clock.advance(OFFER_MS - 60_000)
    const session = await openCheckout(buyer)
    buyer.clock.advance(OFFER_MS)

    await sendEvent(buyer, checkoutEvent(session))

    expect((await readAssets(buyer)).credits).toBe(before.credits + DEAL.contents.credits)
  })

  it('waits for a slow payment method, and offers the deal again when it fails', async () => {
    const buyer = await startBuyer()
    const before = await readAssets(buyer)
    const session = await openCheckout(buyer)

    await sendEvent(buyer, checkoutEvent(session, 'processing'))
    expect((await get<ShopResponse>(buyer, '/v1/shop')).deals).toEqual([])
    expect((await readAssets(buyer)).credits).toBe(before.credits)

    await sendEvent(buyer, checkoutEvent(session, 'failed'))
    expect((await get<ShopResponse>(buyer, '/v1/shop')).deals).toHaveLength(1)
    expect((await readAssets(buyer)).credits).toBe(before.credits)
  })

  it('keeps the contents and the sale closed after a refund', async () => {
    const buyer = await startBuyer()
    await sendEvent(buyer, checkoutEvent(await openCheckout(buyer)))
    const paid = await readAssets(buyer)

    await sendEvent(buyer, { kind: 'refund', paymentId: 'pi_1' })

    expect(await readPurchases()).toMatchObject([{ status: 'refunded' }])
    expect(await readAssets(buyer)).toEqual(paid)
    expect((await get<ShopResponse>(buyer, '/v1/shop')).deals).toEqual([])
  })

  it('replaces a checkout that ran out unpaid', async () => {
    const buyer = await startBuyer()
    const first = await openCheckout(buyer)
    buyer.clock.advance(40 * 60_000)
    buyer.payments.checkouts.set(first, {
      checkoutSessionId: first,
      status: 'expired',
      paymentId: null,
    })

    const second = await openCheckout(buyer)

    expect(second).not.toBe(first)
    expect(await readPurchases()).toMatchObject([{ status: 'expired' }, { status: 'open' }])
  })

  it('finds a payment whose event was lost instead of selling twice', async () => {
    const buyer = await startBuyer()
    const before = await readAssets(buyer)
    const session = await openCheckout(buyer)
    buyer.clock.advance(40 * 60_000)
    buyer.payments.checkouts.set(session, {
      checkoutSessionId: session,
      status: 'paid',
      paymentId: 'pi_1',
    })

    expect((await post(buyer, 'checkout')).json()).toEqual({ error: 'deal_not_available' })

    expect(await readPurchases()).toMatchObject([{ status: 'paid' }])
    expect((await readAssets(buyer)).credits).toBe(before.credits + DEAL.contents.credits)
  })

  it('answers payments_unavailable while the provider is down, and sells afterwards', async () => {
    const buyer = await startBuyer()
    buyer.payments.isDown = true
    const refused = await post(buyer, 'checkout')
    expect(refused.statusCode).toBe(503)
    expect(refused.json()).toEqual({ error: 'payments_unavailable' })

    buyer.payments.isDown = false
    expect((await post(buyer, 'checkout')).statusCode).toBe(200)
  })

  it('refuses an event that is not signed, and ignores one of another product', async () => {
    const buyer = await startBuyer()
    const session = await openCheckout(buyer)

    const forged = await sendEvent(buyer, checkoutEvent(session), 'forged')
    expect(forged.statusCode).toBe(400)
    expect(forged.json()).toEqual({ error: 'invalid_webhook_signature' })
    expect(await readPurchases()).toMatchObject([{ status: 'open' }])

    expect((await sendEvent(buyer, checkoutEvent('cs_other'))).statusCode).toBe(200)
    expect((await sendEvent(buyer, null)).statusCode).toBe(200)
  })

  it('keeps the record of a payment when the player is deleted', async () => {
    const buyer = await startBuyer()
    const session = await openCheckout(buyer)
    await db.delete(players).where(eq(players.id, buyer.playerId))

    expect((await sendEvent(buyer, checkoutEvent(session))).statusCode).toBe(200)

    expect(await readPurchases()).toMatchObject([{ playerId: null, status: 'paid' }])
  })
})
