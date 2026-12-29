import {
  APIException,
  AutoRenewStatus,
  Environment,
  InAppOwnershipType,
  Status,
  Type,
  VerificationException,
  VerificationStatus,
  type JWSRenewalInfoDecodedPayload,
  type JWSTransactionDecodedPayload,
  type ResponseBodyV2DecodedPayload,
} from '@apple/app-store-server-library'
import { exportPKCS8, generateKeyPair } from 'jose'
import { describe, expect, it } from 'vitest'
import { InvalidPaymentEventError } from '../application/ports/payments.js'
import { parseEnv } from '../env-schema.js'
import { AppleStore, createAppleStore, type AppleEnvironment } from './apple-store.js'
import { StoreRequestError } from './store-request-error.js'

const PACK: JWSTransactionDecodedPayload = {
  transactionId: '10',
  originalTransactionId: '10',
  productId: 'pack',
  type: Type.CONSUMABLE,
  appAccountToken: 'order-1',
  inAppOwnershipType: InAppOwnershipType.PURCHASED,
}

const EXPIRES = Date.parse('2026-04-11T18:00:00Z')

const VIP: JWSTransactionDecodedPayload = {
  ...PACK,
  transactionId: '21',
  originalTransactionId: '20',
  productId: 'vip',
  type: Type.AUTO_RENEWABLE_SUBSCRIPTION,
  expiresDate: EXPIRES,
}

type World = {
  packs?: JWSTransactionDecodedPayload[]
  subscription?: {
    status: Status
    transaction?: Partial<JWSTransactionDecodedPayload>
    renewal?: JWSRenewalInfoDecodedPayload
  }
  /** Of any request. */
  failure?: Error
  verification?: VerificationStatus
}

/** One of Apple's worlds, where a signed payload is its own JSON. */
function world(isTest: boolean, content: World): AppleEnvironment {
  const read = <T>(signed: string) => Promise.resolve(JSON.parse(signed) as T)
  const refuse = () => Promise.reject(content.failure ?? new APIException(404, 4040010))
  return {
    isTest,
    api: {
      getTransactionInfo: (id) => {
        const pack = content.packs?.find(({ transactionId }) => transactionId === id)
        return pack === undefined
          ? refuse()
          : Promise.resolve({ signedTransactionInfo: JSON.stringify(pack) })
      },
      getAllSubscriptionStatuses: () => {
        const { subscription } = content
        if (subscription === undefined) {
          return refuse()
        }
        const { status, transaction, renewal } = subscription
        const last = {
          originalTransactionId: '20',
          status,
          signedTransactionInfo: JSON.stringify({ ...VIP, ...transaction }),
          signedRenewalInfo: JSON.stringify(renewal ?? { autoRenewStatus: AutoRenewStatus.ON }),
        }
        return Promise.resolve({ data: [{ lastTransactions: [last] }] })
      },
    },
    verifier: {
      verifyAndDecodeTransaction: read,
      verifyAndDecodeRenewalInfo: read,
      verifyAndDecodeNotification: (signed) =>
        content.verification === undefined
          ? read<ResponseBodyV2DecodedPayload>(signed)
          : Promise.reject(new VerificationException(content.verification)),
    },
  }
}

const apple = (real: World, test: World = {}) =>
  new AppleStore([world(false, real), world(true, test)])

const once = (transactionId: string) => ({ billing: 'once', transactionId }) as const

describe('AppleStore', () => {
  it('reads a purchase among the real ones first, then among the test ones', async () => {
    const store = apple({ packs: [PACK] }, { packs: [PACK, { ...PACK, transactionId: '11' }] })
    expect(await store.readPurchase(once('10'))).toEqual({
      ...once('10'),
      storeProductId: 'pack',
      status: 'paid',
      orderToken: 'order-1',
      previousTransactionId: null,
      isTest: false,
    })
    expect(await store.readPurchase(once('11'))).toMatchObject({ isTest: true })
    expect(await store.readPurchase(once('12'))).toBeNull()
  })

  it('reads a refund, and no product of another kind', async () => {
    const store = apple({
      packs: [
        { ...PACK, revocationDate: 1 },
        { ...VIP, transactionId: '21' },
        { ...PACK, transactionId: '30', type: Type.NON_CONSUMABLE },
        { ...PACK, transactionId: '31', inAppOwnershipType: InAppOwnershipType.FAMILY_SHARED },
      ],
    })
    expect(await store.readPurchase(once('10'))).toMatchObject({ status: 'void' })
    for (const id of ['21', '30', '31']) {
      expect(await store.readPurchase(once(id))).toBeNull()
    }
  })

  it('fails when Apple does not answer', async () => {
    // 4040006 asks to try again.
    for (const failure of [new APIException(401), new APIException(404, 4040006)]) {
      const store = apple({ failure }, { packs: [PACK] })
      await expect(store.readPurchase(once('12'))).rejects.toBeInstanceOf(StoreRequestError)
      // An app that is not in the App Store yet has test purchases only.
      expect(await store.readPurchase(once('10'))).toMatchObject({ isTest: true })
    }
  })

  it('takes a subscription that Apple does not know any more for ended', async () => {
    expect(await apple({}).readSubscription('20')).toMatchObject({
      status: 'ended',
      paidUntil: null,
    })
  })

  it('names a subscription by its first transaction', async () => {
    const store = apple({ subscription: { status: Status.ACTIVE } })
    expect(await store.readPurchase({ billing: 'monthly', transactionId: '21' })).toMatchObject({
      billing: 'monthly',
      transactionId: '20',
      storeProductId: 'vip',
      status: 'paid',
      orderToken: 'order-1',
    })
  })

  const graceEnd = EXPIRES + 60_000
  it.each([
    ['active', Status.ACTIVE, {}, 'active', EXPIRES],
    ['not renewing', Status.ACTIVE, { autoRenewStatus: AutoRenewStatus.OFF }, 'cancelled', EXPIRES],
    [
      'in its grace period',
      Status.BILLING_GRACE_PERIOD,
      { gracePeriodExpiresDate: graceEnd },
      'active',
      graceEnd,
    ],
    ['not paid', Status.BILLING_RETRY, {}, 'past_due', EXPIRES],
    ['over', Status.EXPIRED, {}, 'ended', EXPIRES],
    ['refunded', Status.REVOKED, {}, 'ended', null],
  ])('reads a subscription that is %s', async (_name, status, renewal, expected, paidUntil) => {
    const store = apple({ subscription: { status, renewal } })
    expect(await store.readSubscription('20')).toEqual({
      subscriptionId: '20',
      purchaseId: 'order-1',
      customerId: null,
      status: expected,
      paidUntil: paidUntil === null ? null : new Date(paidUntil),
      paymentId: '21',
    })
  })

  it('leaves out a subscription shared by a family', async () => {
    const transaction = { inAppOwnershipType: InAppOwnershipType.FAMILY_SHARED }
    const store = apple({ subscription: { status: Status.ACTIVE, transaction } })
    expect(await store.readPurchase({ billing: 'monthly', transactionId: '20' })).toBeNull()
    expect(await store.readSubscription('20')).toMatchObject({ status: 'ended' })
  })

  it('names the purchase of a notification, of either world', async () => {
    const notification = (transaction?: JWSTransactionDecodedPayload) => ({
      payload: JSON.stringify({ data: { signedTransactionInfo: JSON.stringify(transaction) } }),
      authorization: undefined,
    })
    const store = apple({ verification: VerificationStatus.INVALID_ENVIRONMENT }, {})
    expect(await store.readNotification(notification(PACK))).toEqual(once('10'))
    expect(await store.readNotification(notification(VIP))).toEqual({
      billing: 'monthly',
      transactionId: '20',
    })
    expect(await store.readNotification(notification())).toBeNull()
  })

  it('refuses a notification that neither world signed, and asks again for one it cannot check', async () => {
    const notification = { payload: 'x', authorization: undefined }
    const forged = { verification: VerificationStatus.VERIFICATION_FAILURE }
    await expect(apple(forged, forged).readNotification(notification)).rejects.toBeInstanceOf(
      InvalidPaymentEventError,
    )
    const unchecked = { verification: VerificationStatus.RETRYABLE_VERIFICATION_FAILURE }
    await expect(apple(unchecked).readNotification(notification)).rejects.toMatchObject({
      statusCode: 503,
    })
  })

  it('checks signatures against the certificate of Apple', async () => {
    const { privateKey } = await generateKeyPair('ES256', { extractable: true })
    const env = {
      APPLE_BUNDLE_ID: 'com.example.game',
      APPLE_APP_ID: '1',
      APPLE_ISSUER_ID: 'issuer',
      APPLE_KEY_ID: 'key',
      APPLE_PRIVATE_KEY: (await exportPKCS8(privateKey)).replaceAll('\n', '\\n'),
    }
    const store = createAppleStore(parseEnv(env))
    const body = { data: { bundleId: 'com.example.game', environment: Environment.PRODUCTION } }
    const payload = ['{"alg":"ES256","x5c":["a","b","c"]}', JSON.stringify(body), 'signature']
      .map((part) => Buffer.from(part).toString('base64url'))
      .join('.')

    await expect(
      store!.readNotification({ payload, authorization: undefined }),
    ).rejects.toBeInstanceOf(InvalidPaymentEventError)
    expect(createAppleStore(parseEnv({}))).toBeNull()
  })
})
