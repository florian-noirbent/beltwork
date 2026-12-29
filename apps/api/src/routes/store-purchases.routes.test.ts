import type {
  AppStore,
  ShopResponse,
  StoreOrderResponse,
  StorePurchaseResponse,
  WalletResponse,
} from '@beltwork/contracts'
import { eq } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import type { StorePurchase } from '../application/ports/app-stores.js'
import type { SubscriptionState } from '../application/ports/payments.js'
import { db } from '../db/client.js'
import { players, vipSubscriptions } from '../db/schema.js'
import { get, readPurchases, sendEvent, startBuyer, type Buyer } from '../test/buyerFixtures.js'
import { FakeEmail } from '../test/fakeEmail.js'
import { expectLedgerConsistent } from '../test/invariants.js'
import { getSessionCookiePair } from '../test/sessionCookie.js'
import { testGameCatalog } from '../test/testGameConfig.js'

const runDbTests = process.env.RUN_DB_TESTS === '1'

const { vip: VIP, deals } = testGameCatalog.config.shop
const DEAL = deals[0]
const DAY_MS = 24 * 60 * 60_000
const APP_STORES = ['apple', 'google'] as const
type Product = 'deal' | 'vip'

function call(buyer: Buyer, url: string, payload: object) {
  return buyer.app.inject({ method: 'POST', url, headers: { cookie: buyer.cookie }, payload })
}

function orderUrl(product: Product): string {
  return product === 'vip' ? '/v1/shop/vip/orders' : `/v1/shop/deals/${DEAL.id}/orders`
}

async function order(buyer: Buyer, store: AppStore, product: Product = 'deal'): Promise<string> {
  const response = await call(buyer, orderUrl(product), { store })
  expect(response.statusCode, response.body).toBe(200)
  const answer = response.json<StoreOrderResponse>()
  expect(answer.store_product_id).toBe(
    product === 'vip' ? VIP.store_product_id : DEAL.store_product_id,
  )
  return answer.order_token
}

/** What the store says of a purchase from now on. */
function setPurchase(
  buyer: Buyer,
  store: AppStore,
  transactionId: string,
  changes: Partial<StorePurchase>,
): void {
  const { purchases } = buyer.appStores[store]
  purchases.set(transactionId, {
    billing: 'once',
    transactionId,
    storeProductId: changes.billing === 'monthly' ? VIP.store_product_id : DEAL.store_product_id,
    status: 'paid',
    orderToken: null,
    previousTransactionId: null,
    isTest: false,
    ...purchases.get(transactionId),
    ...changes,
  })
}

function setSubscription(
  buyer: Buyer,
  store: AppStore,
  subscriptionId: string,
  changes: Partial<SubscriptionState> = {},
): void {
  const { subscriptions } = buyer.appStores[store]
  subscriptions.set(subscriptionId, {
    subscriptionId,
    purchaseId: null,
    customerId: null,
    status: 'active',
    paidUntil: new Date(buyer.clock.now().getTime() + 20 * DAY_MS),
    paymentId: 'order_1',
    ...subscriptions.get(subscriptionId),
    ...changes,
  })
}

function submit(buyer: Buyer, store: AppStore, transactionId: string, product: Product = 'deal') {
  return call(buyer, '/v1/shop/store-purchases', {
    store,
    transaction_id: transactionId,
    store_product_id: product === 'vip' ? VIP.store_product_id : DEAL.store_product_id,
  })
}

async function submitted(...args: Parameters<typeof submit>): Promise<string> {
  const response = await submit(...args)
  expect(response.statusCode, response.body).toBe(200)
  return response.json<StorePurchaseResponse>().status
}

function notify(
  buyer: Buyer,
  store: AppStore,
  transactionId: string,
  billing: StorePurchase['billing'] = 'once',
) {
  const ref = JSON.stringify({ billing, transactionId })
  return buyer.app.inject({
    method: 'POST',
    url: `/v1/shop/webhook/${store}`,
    payload: store === 'apple' ? { signedPayload: ref } : { message: { data: ref } },
  })
}

async function buyDeal(buyer: Buyer, store: AppStore, transactionId = 't1'): Promise<void> {
  setPurchase(buyer, store, transactionId, { orderToken: await order(buyer, store) })
  expect(await submitted(buyer, store, transactionId)).toBe('delivered')
}

async function buyVip(buyer: Buyer, store: AppStore, transactionId = 's1'): Promise<string> {
  const orderToken = await order(buyer, store, 'vip')
  setPurchase(buyer, store, transactionId, { billing: 'monthly', orderToken })
  setSubscription(buyer, store, transactionId)
  expect(await submitted(buyer, store, transactionId, 'vip')).toBe('delivered')
  return orderToken
}

const readCredits = async (buyer: Buyer) =>
  (await get<WalletResponse>(buyer, '/v1/wallet')).balance_credits

const readShop = (buyer: Buyer, store = 'web') =>
  get<ShopResponse>(buyer, `/v1/shop?store=${store}`)

async function openStripeCheckout(buyer: Buyer, product: Product) {
  const url = product === 'vip' ? '/v1/shop/vip/checkout' : `/v1/shop/deals/${DEAL.id}/checkout`
  const response = await call(buyer, url, { immediate_delivery: true })
  return {
    response,
    purchase: (await readPurchases()).filter(({ store }) => store === 'web').at(-1),
  }
}

/** Another player of the same server, with a saved account and nothing built. */
async function startOther(buyer: Buyer): Promise<Buyer> {
  const started = await buyer.app.inject({ method: 'POST', url: '/v1/session/start-now' })
  const cookie = getSessionCookiePair(started.headers['set-cookie'])
  const rows = await db
    .select({ id: players.id })
    .from(players)
    .where(eq(players.authType, 'guest'))
  const playerId = rows[0].id
  await db
    .update(players)
    .set({ authType: 'local', email: 'other@example.com', passwordHash: 'scrypt$x$y' })
    .where(eq(players.id, playerId))
  return { ...buyer, cookie, playerId }
}

describe.runIf(runDbTests)('purchases in the phone apps', () => {
  describe.each(APP_STORES)('a deal of %s', (store) => {
    it('is delivered once, however often the app and the store tell of it', async () => {
      const buyer = await startBuyer()
      const email = new FakeEmail()
      buyer.services.email = email
      const before = await readCredits(buyer)
      const orderToken = await order(buyer, store)
      expect(await order(buyer, store)).toBe(orderToken)
      setPurchase(buyer, store, 't1', { orderToken })

      const answers = await Promise.all([
        submit(buyer, store, 't1'),
        notify(buyer, store, 't1'),
        submit(buyer, store, 't1'),
      ])
      answers.push(await notify(buyer, store, 't1'))

      expect(answers.map(({ statusCode }) => statusCode)).toEqual([200, 200, 200, 200])
      expect(await readCredits(buyer)).toBe(before + DEAL.contents.credits)
      expect(await readPurchases()).toMatchObject([
        { store, status: 'paid', storeTransactionId: 't1', isTest: false },
      ])
      expect(buyer.appStores[store].confirmed).toContain('t1')
      expect((await readShop(buyer, store)).deals).toEqual([])
      expect((await call(buyer, orderUrl('deal'), { store })).statusCode).toBe(409)
      // The store sends its own receipt.
      expect(email.sent).toEqual([])
      await expectLedgerConsistent()
    })

    it('waits for a pending payment, and is offered again when it is cancelled', async () => {
      const buyer = await startBuyer()
      const before = await readCredits(buyer)
      setPurchase(buyer, store, 't1', { orderToken: await order(buyer, store), status: 'pending' })

      expect(await submitted(buyer, store, 't1')).toBe('pending')
      expect((await readShop(buyer)).deals).toEqual([])
      expect((await openStripeCheckout(buyer, 'deal')).response.statusCode).toBe(409)
      expect(buyer.appStores[store].confirmed).toEqual([])

      setPurchase(buyer, store, 't1', { status: 'void' })
      expect((await notify(buyer, store, 't1')).statusCode).toBe(200)
      expect((await readShop(buyer)).deals).toHaveLength(1)
      expect(await readCredits(buyer)).toBe(before)
    })

    it('stays bought and delivered after a refund', async () => {
      const buyer = await startBuyer()
      await buyDeal(buyer, store)
      const credits = await readCredits(buyer)

      setPurchase(buyer, store, 't1', { status: 'void' })
      await notify(buyer, store, 't1')

      expect(await readPurchases()).toMatchObject([{ status: 'refunded' }])
      expect(await readCredits(buyer)).toBe(credits)
      expect((await readShop(buyer, store)).deals).toEqual([])
    })

    it('is confirmed on the next try when the store went down after the delivery', async () => {
      const buyer = await startBuyer()
      const before = await readCredits(buyer)
      const provider = buyer.appStores[store]
      setPurchase(buyer, store, 't1', { orderToken: await order(buyer, store) })
      const confirm = provider.confirmDelivery.bind(provider)
      provider.confirmDelivery = () => Promise.reject(new Error('down'))
      expect((await submit(buyer, store, 't1')).statusCode).toBe(503)

      provider.confirmDelivery = confirm
      expect(await submitted(buyer, store, 't1')).toBe('delivered')
      expect(provider.confirmed).toEqual(['t1'])
      expect(await readCredits(buyer)).toBe(before + DEAL.contents.credits)
    })

    it('goes to the player who ordered it, whoever reports it', async () => {
      const buyer = await startBuyer()
      const before = await readCredits(buyer)
      const other = await startOther(buyer)
      const othersCredits = await readCredits(other)
      setPurchase(buyer, store, 't1', { orderToken: await order(buyer, store) })

      const answer = await submit(other, store, 't1')

      expect(answer.json()).toEqual({ error: 'purchase_of_another_player' })
      expect(await readCredits(buyer)).toBe(before + DEAL.contents.credits)
      expect(await readCredits(other)).toBe(othersCredits)
    })

    it('is not recognized without an order of the game', async () => {
      const buyer = await startBuyer()
      const orderToken = await order(buyer, store)
      setPurchase(buyer, store, 'none', {})
      setPurchase(buyer, store, 'text', { orderToken: 'someone' })
      setPurchase(buyer, store, 'product', { orderToken, storeProductId: 'other' })

      for (const transactionId of ['none', 'text', 'product', 'unknown']) {
        const answer = await submit(buyer, store, transactionId)
        expect(answer.json()).toEqual({ error: 'purchase_not_recognized' })
        expect((await notify(buyer, store, transactionId)).statusCode).toBe(200)
      }
      expect(buyer.appStores[store].confirmed).toEqual([])
      expect(await readPurchases()).toMatchObject([{ status: 'open' }])
    })

    it('counts test money only where it is allowed', async () => {
      const buyer = await startBuyer()
      setPurchase(buyer, store, 't1', { orderToken: await order(buyer, store), isTest: true })
      buyer.services.env = { ...buyer.services.env, STORE_TEST_PURCHASES: false }
      expect((await submit(buyer, store, 't1')).statusCode).toBe(409)

      buyer.services.env = { ...buyer.services.env, STORE_TEST_PURCHASES: true }
      expect(await submitted(buyer, store, 't1')).toBe('delivered')
      expect(await readPurchases()).toMatchObject([{ status: 'paid', isTest: true }])
    })

    it('asks a guest to save their account, and is not sold while the store is off', async () => {
      const buyer = await startBuyer({ isGuest: true })
      expect((await call(buyer, orderUrl('deal'), { store })).json()).toEqual({
        error: 'account_required',
      })
      buyer.services.env = {
        ...buyer.services.env,
        APPLE_STORE_ENABLED: false,
        GOOGLE_PLAY_ENABLED: false,
      }
      expect(await readShop(buyer, store)).toMatchObject({ enabled: false, deals: [], vip: null })
      expect(await readShop(buyer)).toMatchObject({ enabled: true })
      for (const product of ['deal', 'vip'] as const) {
        expect((await call(buyer, orderUrl(product), { store })).json()).toEqual({
          error: 'deal_not_available',
        })
      }
    })
  })

  it('closes the form of Stripe when the player turns to the app', async () => {
    const buyer = await startBuyer()
    const { purchase } = await openStripeCheckout(buyer, 'deal')

    await buyDeal(buyer, 'google')

    expect(buyer.payments.checkouts.get(purchase!.checkoutSessionId!)?.status).toBe('expired')
    expect((await openStripeCheckout(buyer, 'deal')).response.statusCode).toBe(409)
  })

  it('does not sell in the app what was just paid on the web', async () => {
    const buyer = await startBuyer()
    const { purchase } = await openStripeCheckout(buyer, 'deal')
    const checkoutSessionId = purchase!.checkoutSessionId!
    buyer.payments.checkouts.set(checkoutSessionId, {
      checkoutSessionId,
      status: 'paid',
      paymentId: 'pi_1',
      subscriptionId: null,
    })

    const answer = await call(buyer, orderUrl('deal'), { store: 'apple' })

    expect(answer.json()).toEqual({ error: 'deal_not_available' })
    expect(await readPurchases()).toMatchObject([{ store: 'web', status: 'paid' }])
  })

  it('closes a form opened after the order, once the order is paid', async () => {
    const buyer = await startBuyer()
    setPurchase(buyer, 'apple', 't1', { orderToken: await order(buyer, 'apple') })
    const { purchase } = await openStripeCheckout(buyer, 'deal')

    expect(await submitted(buyer, 'apple', 't1')).toBe('delivered')

    expect(buyer.payments.checkouts.get(purchase!.checkoutSessionId!)?.status).toBe('expired')
    expect((await readPurchases()).map(({ status }) => status).sort()).toEqual(['expired', 'paid'])
  })

  it('leaves a second payment to the refund of Google, and delivers one of Apple', async () => {
    for (const store of APP_STORES) {
      const buyer = await startBuyer()
      const before = await readCredits(buyer)
      const orderToken = await order(buyer, store)
      setPurchase(buyer, store, 't1', { orderToken })
      setPurchase(buyer, store, 't2', { orderToken })
      await submitted(buyer, store, 't1')

      const isApple = store === 'apple'
      expect(await submitted(buyer, store, 't2')).toBe(isApple ? 'delivered' : 'refused')
      expect(await submitted(buyer, store, 't2')).toBe(isApple ? 'delivered' : 'refused')

      const times = isApple ? 2 : 1
      expect(await readCredits(buyer)).toBe(before + times * DEAL.contents.credits)
      expect(buyer.appStores[store].confirmed.includes('t2')).toBe(isApple)
    }
  })

  it.each(['pending', 'paid'] as const)(
    'gives nothing for a second payment that is %s while Stripe waits for the first',
    async (status) => {
      const buyer = await startBuyer()
      const before = await readCredits(buyer)
      const orderToken = await order(buyer, 'google')
      const { purchase } = await openStripeCheckout(buyer, 'deal')
      const checkout = {
        checkoutSessionId: purchase!.checkoutSessionId!,
        paymentId: 'pi_1',
        subscriptionId: null,
      }
      await sendEvent(buyer, { kind: 'checkout', ...checkout, status: 'processing' })
      setPurchase(buyer, 'google', 't1', { orderToken, status })

      expect((await notify(buyer, 'google', 't1')).statusCode).toBe(200)
      expect(await submitted(buyer, 'google', 't1')).toBe(status === 'paid' ? 'refused' : 'pending')

      await sendEvent(buyer, { kind: 'checkout', ...checkout, status: 'paid' })
      expect(await readCredits(buyer)).toBe(before + DEAL.contents.credits)
      expect(buyer.appStores.google.confirmed).toEqual([])
    },
  )

  it('renews an order that got old, and still delivers the old one', async () => {
    const buyer = await startBuyer()
    const first = await order(buyer, 'google')
    buyer.clock.advance(40 * 60_000)
    const second = await order(buyer, 'google')
    expect(second).not.toBe(first)

    setPurchase(buyer, 'google', 't1', { orderToken: first, status: 'pending' })
    expect(await submitted(buyer, 'google', 't1')).toBe('pending')
    expect((await readShop(buyer, 'google')).deals).toEqual([])
    setPurchase(buyer, 'google', 't1', { status: 'paid' })
    expect(await submitted(buyer, 'google', 't1')).toBe('delivered')
  })

  describe.each(APP_STORES)('VIP of %s', (store) => {
    it('works everywhere, renews, and is managed by its store', async () => {
      const buyer = await startBuyer()
      await buyVip(buyer, store)
      for (const shownIn of ['web', ...APP_STORES]) {
        expect((await readShop(buyer, shownIn)).vip).toMatchObject({ status: 'active', store })
      }
      expect((await openStripeCheckout(buyer, 'vip')).response.json()).toEqual({
        error: 'vip_already_active',
      })
      for (const other of APP_STORES) {
        expect((await call(buyer, orderUrl('vip'), { store: other })).statusCode).toBe(409)
      }
      expect((await call(buyer, '/v1/shop/vip/cancel', {})).json()).toEqual({
        error: 'vip_managed_by_store',
      })

      const paidUntil = new Date(buyer.clock.now().getTime() + 28 * DAY_MS)
      setSubscription(buyer, store, 's1', { paidUntil })
      await notify(buyer, store, 's1', 'monthly')
      expect((await readShop(buyer)).vip?.paid_until).toBe(paidUntil.toISOString())

      setSubscription(buyer, store, 's1', { status: 'cancelled' })
      await notify(buyer, store, 's1', 'monthly')
      expect((await readShop(buyer)).vip?.status).toBe('cancelled')
      expect(await readPurchases()).toHaveLength(1)
    })

    it('ends with a refund', async () => {
      const buyer = await startBuyer()
      await buyVip(buyer, store)
      setSubscription(buyer, store, 's1', { status: 'ended', paidUntil: null })
      await notify(buyer, store, 's1', 'monthly')
      expect((await readShop(buyer)).vip).toMatchObject({ status: 'none', store: null })
      const answer = await openStripeCheckout(buyer, 'vip')
      expect(answer.response.statusCode).toBe(200)
    })

    it('is not sold elsewhere while its store still tries to charge it', async () => {
      const buyer = await startBuyer()
      await buyVip(buyer, store)
      setSubscription(buyer, store, 's1', { status: 'past_due', paidUntil: buyer.clock.now() })
      await notify(buyer, store, 's1', 'monthly')
      expect((await readShop(buyer)).vip).toMatchObject({ status: 'payment_failed', store })
      expect((await openStripeCheckout(buyer, 'vip')).response.statusCode).toBe(409)

      // The notification of its end was lost.
      setSubscription(buyer, store, 's1', { status: 'ended' })
      expect((await openStripeCheckout(buyer, 'vip')).response.statusCode).toBe(200)
    })
  })

  it('stops the subscription of Stripe when VIP was bought twice', async () => {
    const buyer = await startBuyer()
    const orderToken = await order(buyer, 'apple', 'vip')
    const { purchase } = await openStripeCheckout(buyer, 'vip')
    const checkout = {
      checkoutSessionId: purchase!.checkoutSessionId!,
      status: 'paid',
      paymentId: null,
      subscriptionId: 'sub_1',
    } as const
    buyer.payments.checkouts.set(checkout.checkoutSessionId, checkout)
    buyer.payments.subscriptions.set('sub_1', {
      subscriptionId: 'sub_1',
      purchaseId: purchase!.id,
      customerId: 'cus_1',
      status: 'active',
      paidUntil: new Date(buyer.clock.now().getTime() + 20 * DAY_MS),
      paymentId: 'pi_1',
    })
    await sendEvent(buyer, { kind: 'checkout', ...checkout })

    buyer.clock.advance(1000)
    setPurchase(buyer, 'apple', 's1', { billing: 'monthly', orderToken })
    setSubscription(buyer, 'apple', 's1')
    expect(await submitted(buyer, 'apple', 's1', 'vip')).toBe('delivered')

    expect(buyer.payments.subscriptions.get('sub_1')?.status).toBe('cancelled')
    expect(buyer.appStores.apple.subscriptions.get('s1')?.status).toBe('active')
  })

  it('stops a newer subscription of Google when an old one of Apple starts again', async () => {
    const buyer = await startBuyer()
    await buyVip(buyer, 'apple')
    setSubscription(buyer, 'apple', 's1', { status: 'ended', paidUntil: buyer.clock.now() })
    await notify(buyer, 'apple', 's1', 'monthly')
    buyer.clock.advance(1000)
    await buyVip(buyer, 'google', 's2')

    const paidUntil = new Date(buyer.clock.now().getTime() + 20 * DAY_MS)
    setSubscription(buyer, 'apple', 's1', { status: 'active', paidUntil })
    await notify(buyer, 'apple', 's1', 'monthly')

    expect(buyer.appStores.google.subscriptions.get('s2')?.status).toBe('cancelled')
  })

  it('follows a subscription taken up again in the pages of Google Play', async () => {
    const buyer = await startBuyer()
    await buyVip(buyer, 'google', 's1')
    setSubscription(buyer, 'google', 's1', { status: 'ended', paidUntil: buyer.clock.now() })
    await notify(buyer, 'google', 's1', 'monthly')
    setPurchase(buyer, 'google', 's2', { billing: 'monthly', previousTransactionId: 's1' })
    setSubscription(buyer, 'google', 's2')

    await Promise.all([
      notify(buyer, 'google', 's2', 'monthly'),
      notify(buyer, 'google', 's2', 'monthly'),
    ])
    await notify(buyer, 'google', 's2', 'monthly')

    expect((await readShop(buyer)).vip).toMatchObject({ status: 'active', store: 'google' })
    expect(await readPurchases()).toHaveLength(2)
    expect(buyer.appStores.google.confirmed).toContain('s2')
  })

  it('moves a subscription of Apple to the player who starts it again', async () => {
    const buyer = await startBuyer()
    await buyVip(buyer, 'apple')
    const other = await startOther(buyer)
    const orderToken = await order(other, 'apple', 'vip')
    setPurchase(buyer, 'apple', 's1', { orderToken })

    expect(await submitted(other, 'apple', 's1', 'vip')).toBe('delivered')

    expect((await readShop(other)).vip?.status).toBe('active')
    expect((await readShop(buyer)).vip?.status).toBe('none')
    expect((await submit(buyer, 'apple', 's1', 'vip')).json()).toEqual({
      error: 'purchase_of_another_player',
    })
  })

  it.each(APP_STORES)('lets a player of %s delete their account', async (store) => {
    const buyer = await startBuyer()
    await buyVip(buyer, store)
    await db.update(players).set({ passwordHash: null }).where(eq(players.id, buyer.playerId))

    const answer = await call(buyer, '/v1/settings/account/delete', {})

    expect(answer.statusCode, answer.body).toBe(200)
    const [subscription] = await db.select().from(vipSubscriptions)
    expect(subscription).toMatchObject({
      playerId: null,
      status: store === 'google' ? 'cancelled' : 'active',
    })
    expect((await notify(buyer, store, 's1', 'monthly')).statusCode).toBe(200)

    const heir = await startOther(buyer)
    expect(await submitted(heir, store, 's1', 'vip')).toBe('delivered')
    expect((await readShop(heir)).vip?.store).toBe(store)
  })

  it('leaves VIP that is paid after the account was deleted to the refund of Google', async () => {
    const buyer = await startBuyer()
    const orderToken = await order(buyer, 'google', 'vip')
    await db.update(players).set({ passwordHash: null }).where(eq(players.id, buyer.playerId))
    expect((await call(buyer, '/v1/settings/account/delete', {})).statusCode).toBe(200)
    setPurchase(buyer, 'google', 's1', { billing: 'monthly', orderToken })
    setSubscription(buyer, 'google', 's1')

    expect((await notify(buyer, 'google', 's1', 'monthly')).statusCode).toBe(200)

    expect(buyer.appStores.google.confirmed).toEqual([])
    expect(buyer.appStores.google.subscriptions.get('s1')?.status).toBe('cancelled')
  })

  it('refuses a forged notification, and answers 503 while the store is down', async () => {
    const buyer = await startBuyer()
    const forged = [
      { url: '/v1/shop/webhook/apple', payload: { signedPayload: 'forged' } },
      { url: '/v1/shop/webhook/google', payload: { message: { data: 'forged' } } },
    ]
    for (const request of forged) {
      const answer = await buyer.app.inject({ method: 'POST', ...request })
      expect(answer.json()).toEqual({ error: 'invalid_webhook_signature' })
    }
    for (const store of APP_STORES) {
      buyer.appStores[store].isDown = true
      expect((await notify(buyer, store, 't1')).statusCode).toBe(503)
      expect((await submit(buyer, store, 't1')).statusCode).toBe(503)
    }
  })
})
