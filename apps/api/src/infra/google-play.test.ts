import { exportPKCS8, generateKeyPair, SignJWT } from 'jose'
import { beforeAll, describe, expect, it } from 'vitest'
import { InvalidPaymentEventError } from '../application/ports/payments.js'
import { parseEnv } from '../env-schema.js'
import { createTestClock } from '../test/testClock.js'
import { createGooglePlay, GooglePlay } from './google-play.js'

const PACKAGE = 'com.example.game'
const AUDIENCE = 'https://game.example/v1/shop/webhook/google'
const PUSH_ACCOUNT = 'push@example.iam.gserviceaccount.com'
const PRODUCT_PATH = 'purchases/productsv2/tokens/t1'
const SUBSCRIPTION_PATH = 'purchases/subscriptionsv2/tokens/t1'

const PRODUCT = {
  purchaseStateContext: { purchaseState: 'PURCHASED' },
  obfuscatedExternalAccountId: 'order-1',
  productLineItem: [
    {
      productId: 'pack',
      productOfferDetails: {
        consumptionState: 'CONSUMPTION_STATE_YET_TO_BE_CONSUMED',
        refundableQuantity: 1,
      },
    },
  ],
}

const SUBSCRIPTION = {
  subscriptionState: 'SUBSCRIPTION_STATE_ACTIVE',
  acknowledgementState: 'ACKNOWLEDGEMENT_STATE_PENDING',
  externalAccountIdentifiers: { obfuscatedExternalAccountId: 'order-2' },
  lineItems: [
    {
      productId: 'vip',
      expiryTime: '2026-04-11T18:00:00.123Z',
      latestSuccessfulOrderId: 'GPA.1',
      autoRenewingPlan: { autoRenewEnabled: true },
    },
  ],
}

let accountKeys: Awaited<ReturnType<typeof generateKeyPair>>
let pushKeys: Awaited<ReturnType<typeof generateKeyPair>>

beforeAll(async () => {
  accountKeys = await generateKeyPair('RS256', { extractable: true })
  pushKeys = await generateKeyPair('RS256')
})

/** Google's API, which answers a path of the app by its body or its status. */
async function googleAnswering(byPath: Readonly<Record<string, object | number>>) {
  const requests: { method: string; path: string; body: string }[] = []
  let tokens = 0
  const answer = (url: string, init?: RequestInit): Promise<Response> => {
    if (url.startsWith('https://oauth2.googleapis.com/')) {
      tokens += 1
      return Promise.resolve(Response.json({ access_token: 'access', expires_in: 3600 }))
    }
    expect(new Headers(init?.headers).get('authorization')).toBe('Bearer access')
    const path = url.split(`/applications/${PACKAGE}/`)[1]
    requests.push({
      method: init?.method ?? 'GET',
      path,
      body: typeof init?.body === 'string' ? init.body : '',
    })
    const found = byPath[path] ?? 404
    return Promise.resolve(
      typeof found === 'number' ? new Response('{}', { status: found }) : Response.json(found),
    )
  }
  const store = new GooglePlay({
    clock: createTestClock(),
    packageName: PACKAGE,
    serviceAccount: 'api@example.iam.gserviceaccount.com',
    privateKey: await exportPKCS8(accountKeys.privateKey),
    pushAccount: PUSH_ACCOUNT,
    pushAudience: AUDIENCE,
    fetch: answer as typeof fetch,
    pushKeys: () => Promise.resolve(pushKeys.publicKey),
  })
  return { store, requests, countTokens: () => tokens }
}

function encode(notification: object): string {
  return Buffer.from(JSON.stringify(notification)).toString('base64')
}

async function pushToken(claims: Record<string, unknown> = {}, audience = AUDIENCE) {
  const token = await new SignJWT({ email: PUSH_ACCOUNT, email_verified: true, ...claims })
    .setProtectedHeader({ alg: 'RS256' })
    .setIssuer('https://accounts.google.com')
    .setAudience(audience)
    .setIssuedAt()
    .setExpirationTime('1h')
    .sign(pushKeys.privateKey)
  return `Bearer ${token}`
}

describe('GooglePlay', () => {
  it.each([
    ['PURCHASED', undefined, 'paid'],
    ['PURCHASED', 0, 'void'],
    ['PENDING', undefined, 'pending'],
    ['CANCELLED', undefined, 'void'],
  ])('reads a product that is %s with %s left to refund as %s', async (state, left, status) => {
    const { store, countTokens } = await googleAnswering({
      [PRODUCT_PATH]: {
        ...PRODUCT,
        purchaseStateContext: { purchaseState: state },
        testPurchaseContext: { fopType: 'TEST' },
        productLineItem: [{ productId: 'pack', productOfferDetails: { refundableQuantity: left } }],
      },
    })
    const ref = { billing: 'once', transactionId: 't1' } as const
    await store.readPurchase(ref)
    expect(await store.readPurchase(ref)).toEqual({
      ...ref,
      storeProductId: 'pack',
      status,
      orderToken: 'order-1',
      previousTransactionId: null,
      isTest: true,
    })
    expect(countTokens()).toBe(1)
  })

  it('answers null for a token that Google does not know, and fails when it refuses the game', async () => {
    const ref = { billing: 'once', transactionId: 't1' } as const
    for (const status of [400, 404, 410]) {
      const { store } = await googleAnswering({ [PRODUCT_PATH]: status })
      expect(await store.readPurchase(ref)).toBeNull()
    }
    for (const status of [401, 403, 500]) {
      const { store } = await googleAnswering({ [PRODUCT_PATH]: status })
      await expect(store.readPurchase(ref)).rejects.toMatchObject({ statusCode: status })
    }
  })

  it('reads a subscription and the one it takes up again', async () => {
    const { store } = await googleAnswering({
      [SUBSCRIPTION_PATH]: {
        ...SUBSCRIPTION,
        outOfAppPurchaseContext: { expiredPurchaseToken: 't0' },
      },
    })
    expect(await store.readPurchase({ billing: 'monthly', transactionId: 't1' })).toEqual({
      billing: 'monthly',
      transactionId: 't1',
      storeProductId: 'vip',
      status: 'paid',
      orderToken: 'order-2',
      previousTransactionId: 't0',
      isTest: false,
    })
    expect(await store.readSubscription('t1')).toEqual({
      subscriptionId: 't1',
      purchaseId: 'order-2',
      customerId: null,
      status: 'active',
      paidUntil: new Date('2026-04-11T18:00:00.123Z'),
      paymentId: 'GPA.1',
    })
  })

  it.each([
    ['IN_GRACE_PERIOD', 'active'],
    ['CANCELED', 'cancelled'],
    ['ON_HOLD', 'past_due'],
    ['PAUSED', 'past_due'],
    ['EXPIRED', 'ended'],
  ])('reads a subscription that is %s as %s', async (state, status) => {
    const { store } = await googleAnswering({
      [SUBSCRIPTION_PATH]: { ...SUBSCRIPTION, subscriptionState: `SUBSCRIPTION_STATE_${state}` },
    })
    expect(await store.readSubscription('t1')).toMatchObject({ status })
  })

  it('takes a subscription that Google forgot for ended', async () => {
    const { store } = await googleAnswering({ [SUBSCRIPTION_PATH]: 410 })
    expect(await store.readSubscription('t1')).toMatchObject({ status: 'ended', paidUntil: null })
  })

  it('consumes a product and acknowledges a subscription, unless it is done', async () => {
    const consume = 'purchases/products/pack/tokens/t1:consume'
    const acknowledge = 'purchases/subscriptions/vip/tokens/t1:acknowledge'
    const { store, requests } = await googleAnswering({
      [PRODUCT_PATH]: PRODUCT,
      [SUBSCRIPTION_PATH]: SUBSCRIPTION,
      [consume]: {},
      [acknowledge]: {},
    })
    const pack = await store.readPurchase({ billing: 'once', transactionId: 't1' })
    const vip = await store.readPurchase({ billing: 'monthly', transactionId: 't1' })
    await store.confirmDelivery(pack!)
    await store.confirmDelivery(vip!)
    expect(requests.filter(({ method }) => method === 'POST').map(({ path }) => path)).toEqual([
      consume,
      acknowledge,
    ])

    const done = await googleAnswering({
      [PRODUCT_PATH]: {
        ...PRODUCT,
        productLineItem: [
          {
            productId: 'pack',
            productOfferDetails: { consumptionState: 'CONSUMPTION_STATE_CONSUMED' },
          },
        ],
      },
      [SUBSCRIPTION_PATH]: {
        ...SUBSCRIPTION,
        acknowledgementState: 'ACKNOWLEDGEMENT_STATE_ACKNOWLEDGED',
      },
    })
    await done.store.confirmDelivery(pack!)
    await done.store.confirmDelivery(vip!)
    expect(done.requests.filter(({ method }) => method === 'POST')).toEqual([])

    const ended = await googleAnswering({
      [SUBSCRIPTION_PATH]: { ...SUBSCRIPTION, subscriptionState: 'SUBSCRIPTION_STATE_EXPIRED' },
    })
    await ended.store.confirmDelivery(vip!)
    expect(ended.requests.filter(({ method }) => method === 'POST')).toEqual([])
  })

  it('cancels a subscription, and accepts that one that has ended cannot be', async () => {
    const cancel = `${SUBSCRIPTION_PATH}:cancel`
    const { store, requests } = await googleAnswering({ [cancel]: {} })
    await store.stopRenewal('t1')
    await store.endSubscription('t1')
    expect(requests.map(({ body }) => JSON.parse(body) as unknown)).toEqual([
      { cancellationContext: { cancellationType: 'USER_REQUESTED_STOP_RENEWALS' } },
      { cancellationContext: { cancellationType: 'DEVELOPER_REQUESTED_STOP_PAYMENTS' } },
    ])

    const active = await googleAnswering({ [cancel]: 400, [SUBSCRIPTION_PATH]: SUBSCRIPTION })
    await expect(active.store.endSubscription('t1')).rejects.toThrow()
    const ended = await googleAnswering({ [cancel]: 400, [SUBSCRIPTION_PATH]: 410 })
    await expect(ended.store.endSubscription('t1')).resolves.toBeUndefined()
  })

  it('names the purchase of a notification', async () => {
    const { store } = await googleAnswering({})
    const authorization = await pushToken()
    const read = (notification: object) =>
      store.readNotification({
        payload: encode({ version: '1.0', packageName: PACKAGE, ...notification }),
        authorization,
      })
    const purchaseToken = 't1'

    expect(
      await read({ subscriptionNotification: { notificationType: 2, purchaseToken } }),
    ).toEqual({ billing: 'monthly', transactionId: 't1' })
    const once = { billing: 'once', transactionId: 't1' }
    expect(await read({ oneTimeProductNotification: { purchaseToken, sku: 'pack' } })).toEqual(once)
    expect(await read({ voidedPurchaseNotification: { purchaseToken, productType: 2 } })).toEqual(
      once,
    )
    expect(
      await read({ voidedPurchaseNotification: { purchaseToken, productType: 1 } }),
    ).toMatchObject({ billing: 'monthly' })
    expect(await read({ testNotification: { version: '1.0' } })).toBeNull()
    expect(
      await read({ packageName: 'other', oneTimeProductNotification: { purchaseToken } }),
    ).toBeNull()
    expect(await store.readNotification({ payload: '!', authorization })).toBeNull()
  })

  it('refuses a push that is not of its Pub/Sub subscription', async () => {
    const { store } = await googleAnswering({})
    const { privateKey } = await generateKeyPair('RS256')
    const forged = await new SignJWT({ email: PUSH_ACCOUNT, email_verified: true })
      .setProtectedHeader({ alg: 'RS256' })
      .setIssuer('https://accounts.google.com')
      .setAudience(AUDIENCE)
      .setExpirationTime('1h')
      .sign(privateKey)
    const refused = [
      undefined,
      'Basic x',
      'Bearer x',
      `Bearer ${forged}`,
      await pushToken({}, 'https://other.example'),
      await pushToken({ email: 'other@example.com' }),
      await pushToken({ email_verified: false }),
    ]
    for (const authorization of refused) {
      await expect(
        store.readNotification({ payload: encode({ packageName: PACKAGE }), authorization }),
      ).rejects.toBeInstanceOf(InvalidPaymentEventError)
    }
  })

  it('needs its settings', () => {
    expect(createGooglePlay(parseEnv({}), createTestClock())).toBeNull()
  })
})
