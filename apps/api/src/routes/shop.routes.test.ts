import type {
  JournalEventsResponse,
  ShopCheckoutResponse,
  ShopDeal,
  ShopResponse,
  StationSnapshotResponse,
  WalletResponse,
} from '@beltwork/contracts'
import { eq } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import type { CheckoutStatus, PaymentEvent } from '../application/ports/payments.js'
import { db } from '../db/client.js'
import { players } from '../db/schema.js'
import { get, readPurchases, sendEvent, startBuyer, type Buyer } from '../test/buyerFixtures.js'
import { FakeEmail } from '../test/fakeEmail.js'
import { expectLedgerConsistent } from '../test/invariants.js'
import { testGameCatalog } from '../test/testGameConfig.js'

const runDbTests = process.env.RUN_DB_TESTS === '1'

const DEAL = testGameCatalog.config.shop.deals[0]
const DEAL_PATH = `/v1/shop/deals/${DEAL.id}`
const OFFER_MS = DEAL.offer_duration_minutes * 60_000

function post(
  buyer: Buyer,
  action: 'show' | 'checkout',
  immediateDelivery = true,
  language = 'en',
) {
  return buyer.app.inject({
    method: 'POST',
    url: `${DEAL_PATH}/${action}`,
    headers: { cookie: buyer.cookie, 'accept-language': language },
    payload: action === 'checkout' ? { immediate_delivery: immediateDelivery } : undefined,
  })
}

function checkoutEvent(checkoutSessionId: string, status: CheckoutStatus = 'paid'): PaymentEvent {
  return { kind: 'checkout', checkoutSessionId, status, paymentId: 'pi_1', subscriptionId: null }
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
      daily_gift: null,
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
        store_product_id: DEAL.store_product_id,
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

  it('records when the buyer asked for the delivery right away, on the checkout already open', async () => {
    const buyer = await startBuyer()

    const opened = await post(buyer, 'checkout', false)
    expect(opened.statusCode, opened.body).toBe(200)
    expect(await readPurchases()).toMatchObject([{ deliveryRequestedAt: null }])

    buyer.clock.advance(60_000)
    const askedAt = buyer.clock.now()
    expect((await post(buyer, 'checkout', true)).json()).toEqual(opened.json())
    buyer.clock.advance(60_000)
    await post(buyer, 'checkout', false)
    expect(await readPurchases()).toMatchObject([{ deliveryRequestedAt: askedAt }])
  })

  it('opens one checkout, at the price of the config, however often it is asked', async () => {
    const buyer = await startBuyer()

    const responses = await Promise.all([post(buyer, 'checkout'), post(buyer, 'checkout')])
    responses.push(await post(buyer, 'checkout'))

    const secrets = responses.map((response) => response.json<ShopCheckoutResponse>().client_secret)
    expect(new Set(secrets).size).toBe(1)
    expect(await readPurchases()).toHaveLength(1)
    expect(buyer.payments.orders[0]).toMatchObject({
      productId: DEAL.id,
      billing: 'once',
      amountCents: DEAL.price_cents,
      currency: DEAL.currency,
    })
  })

  it('keeps the checkout of a request while the provider refuses a second one for it', async () => {
    const buyer = await startBuyer()
    const { payments } = buyer
    const createCheckout = payments.createCheckout.bind(payments)
    let refuseSecond = () => {}
    const secondAsked = new Promise<void>((resolve) => {
      refuseSecond = resolve
    })
    let calls = 0
    payments.createCheckout = async (order) => {
      calls += 1
      if (calls > 1) {
        refuseSecond()
        throw new Error('the same request is still running')
      }
      await secondAsked
      return createCheckout(order)
    }

    await Promise.all([post(buyer, 'checkout'), post(buyer, 'checkout')])

    const [purchase, ...others] = await readPurchases()
    expect(others).toEqual([])
    expect(purchase.status).toBe('open')
    expect((await post(buyer, 'checkout')).json<ShopCheckoutResponse>().client_secret).toBe(
      purchase.checkoutClientSecret,
    )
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

  it('confirms the purchase and what the buyer agreed to in one email', async () => {
    const buyer = await startBuyer()
    const email = new FakeEmail()
    buyer.services.email = email
    const session = await openCheckout(buyer)
    expect(email.sent).toEqual([])

    await sendEvent(buyer, checkoutEvent(session))
    await sendEvent(buyer, checkoutEvent(session))

    expect(email.sent).toHaveLength(1)
    const [{ to, subject, text }] = email.sent
    expect(to).toBe('buyer@example.com')
    expect(subject).toContain(DEAL.name)
    expect(text).toContain(`${DEAL.contents.credits.toLocaleString('en-US')} credits`)
    expect(text).toContain('you then lose your right to withdraw within 14 days')
    expect(text).toContain('/legal/sales')
  })

  it('confirms the purchase in the language of the page that opened the checkout', async () => {
    const buyer = await startBuyer()
    const email = new FakeEmail()
    buyer.services.email = email
    // The language of the last opening, on the checkout already open.
    await post(buyer, 'checkout', true, 'en')
    await post(buyer, 'checkout', true, 'fr')
    const [purchase] = await readPurchases()

    await sendEvent(buyer, checkoutEvent(purchase.checkoutSessionId!))

    const [{ subject, text }] = email.sent
    expect(subject).toBe('Beltwork\u00a0: votre achat (Pack de démarrage)')
    expect(text).toContain('Produit\u00a0: Pack de démarrage')
    expect(text).toContain('avez accepté de perdre alors votre droit de rétractation de 14 jours')
    expect(text).not.toContain('email.')
  })

  it('leaves the 14 days to a buyer who paid without asking for the delivery', async () => {
    const buyer = await startBuyer()
    const email = new FakeEmail()
    buyer.services.email = email
    await post(buyer, 'checkout', false)
    const [purchase] = await readPurchases()

    await sendEvent(buyer, checkoutEvent(purchase.checkoutSessionId!))

    const [{ text }] = email.sent
    expect(text).not.toContain('you asked us')
    expect(text).toContain('you can withdraw within 14 days')
  })

  it('delivers when the confirmation cannot be sent', async () => {
    const buyer = await startBuyer()
    const email = new FakeEmail()
    email.isDown = true
    buyer.services.email = email
    const before = await readAssets(buyer)

    const answer = await sendEvent(buyer, checkoutEvent(await openCheckout(buyer)))

    expect(answer.statusCode).toBe(200)
    expect((await readAssets(buyer)).credits).toBe(before.credits + DEAL.contents.credits)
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
      subscriptionId: null,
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
      subscriptionId: null,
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
