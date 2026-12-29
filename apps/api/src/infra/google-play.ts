import { createRemoteJWKSet, importPKCS8, jwtVerify, SignJWT, type JWTVerifyGetKey } from 'jose'
import { z } from 'zod'
import type {
  AppStoreProvider,
  StoreNotification,
  StorePurchase,
  StorePurchaseRef,
} from '../application/ports/app-stores.js'
import {
  InvalidPaymentEventError,
  type SubscriptionState,
  type SubscriptionStatus,
} from '../application/ports/payments.js'
import type { Clock } from '../clock.js'
import type { Env } from '../env-schema.js'
import { StoreRequestError } from './store-request-error.js'

const TOKEN_URL = 'https://oauth2.googleapis.com/token'
const API_URL = 'https://androidpublisher.googleapis.com/androidpublisher/v3/applications'
const API_SCOPE = 'https://www.googleapis.com/auth/androidpublisher'
const GOOGLE_ISSUERS = ['https://accounts.google.com', 'accounts.google.com']

/** The player waits for it. */
const REQUEST_TIMEOUT_MS = 10_000

/** An access token is renewed this long before its end. */
const TOKEN_MARGIN_MS = 60_000

/** Google answers them for a purchase token that it does not know, or that is long over. */
const UNKNOWN_PURCHASE_STATUSES: readonly number[] = [400, 404, 410]

const accessTokenSchema = z.object({ access_token: z.string(), expires_in: z.number() })

const productPurchaseSchema = z.object({
  purchaseStateContext: z.object({ purchaseState: z.string() }),
  acknowledgementState: z.string().optional(),
  obfuscatedExternalAccountId: z.string().optional(),
  testPurchaseContext: z.unknown().optional(),
  productLineItem: z
    .array(
      z.object({
        productId: z.string(),
        productOfferDetails: z
          .object({
            consumptionState: z.string().optional(),
            refundableQuantity: z.int().optional(),
          })
          .optional(),
      }),
    )
    .min(1),
})

const subscriptionPurchaseSchema = z.object({
  subscriptionState: z.string(),
  acknowledgementState: z.string().optional(),
  linkedPurchaseToken: z.string().optional(),
  outOfAppPurchaseContext: z.object({ expiredPurchaseToken: z.string().optional() }).optional(),
  externalAccountIdentifiers: z
    .object({ obfuscatedExternalAccountId: z.string().optional() })
    .optional(),
  testPurchase: z.unknown().optional(),
  lineItems: z
    .array(
      z.object({
        productId: z.string(),
        expiryTime: z.coerce.date().optional(),
        latestSuccessfulOrderId: z.string().optional(),
      }),
    )
    .min(1),
})

type SubscriptionPurchase = z.infer<typeof subscriptionPurchaseSchema>

/** Google adds fields and kinds of notification over time, so anything else is let through. */
const notificationSchema = z.object({
  packageName: z.string(),
  subscriptionNotification: z.object({ purchaseToken: z.string() }).optional(),
  oneTimeProductNotification: z.object({ purchaseToken: z.string() }).optional(),
  voidedPurchaseNotification: z
    .object({ purchaseToken: z.string(), productType: z.int() })
    .optional(),
})

const VOIDED_SUBSCRIPTION = 1

type GooglePlayOptions = {
  clock: Clock
  packageName: string
  serviceAccount: string
  privateKey: string
  pushAccount: string
  pushAudience: string
  /** For tests. */
  fetch?: typeof fetch
  pushKeys?: JWTVerifyGetKey
}

/** Google Play Billing, read through the Google Play Developer API. */
export class GooglePlay implements AppStoreProvider {
  readonly canStopCharges = true
  readonly returnsUnconfirmed = true
  private readonly fetch: typeof fetch
  private readonly pushKeys: JWTVerifyGetKey
  private accessToken: { value: string; renewAt: number } | null = null

  constructor(private readonly options: GooglePlayOptions) {
    this.fetch = options.fetch ?? fetch
    this.pushKeys =
      options.pushKeys ?? createRemoteJWKSet(new URL('https://www.googleapis.com/oauth2/v3/certs'))
  }

  async readPurchase(ref: StorePurchaseRef): Promise<StorePurchase | null> {
    const { billing, transactionId } = ref
    if (billing === 'monthly') {
      const purchase = await this.findSubscription(transactionId)
      if (purchase === null) {
        return null
      }
      return {
        ...ref,
        storeProductId: purchase.lineItems[0].productId,
        status: subscriptionPurchaseStatus(purchase),
        orderToken: purchase.externalAccountIdentifiers?.obfuscatedExternalAccountId ?? null,
        previousTransactionId:
          purchase.linkedPurchaseToken ??
          purchase.outOfAppPurchaseContext?.expiredPurchaseToken ??
          null,
        isTest: purchase.testPurchase !== undefined,
      }
    }
    const purchase = await this.findProduct(transactionId)
    if (purchase === null) {
      return null
    }
    const [{ productId, productOfferDetails }] = purchase.productLineItem
    return {
      ...ref,
      storeProductId: productId,
      status: productPurchaseStatus(
        purchase.purchaseStateContext.purchaseState,
        productOfferDetails?.refundableQuantity,
      ),
      orderToken: purchase.obfuscatedExternalAccountId ?? null,
      previousTransactionId: null,
      isTest: purchase.testPurchaseContext !== undefined,
    }
  }

  async readSubscription(subscriptionId: string): Promise<SubscriptionState> {
    const purchase = await this.findSubscription(subscriptionId)
    if (purchase === null) {
      // Google forgets a subscription 60 days after its end.
      return {
        subscriptionId,
        purchaseId: null,
        customerId: null,
        status: 'ended',
        paidUntil: null,
        paymentId: null,
      }
    }
    const [item] = purchase.lineItems
    return {
      subscriptionId,
      purchaseId: purchase.externalAccountIdentifiers?.obfuscatedExternalAccountId ?? null,
      customerId: null,
      status: subscriptionStatus(purchase.subscriptionState),
      paidUntil: item.expiryTime ?? null,
      paymentId: item.latestSuccessfulOrderId ?? null,
    }
  }

  stopRenewal(subscriptionId: string): Promise<void> {
    return this.cancel(subscriptionId, 'USER_REQUESTED_STOP_RENEWALS')
  }

  endSubscription(subscriptionId: string): Promise<void> {
    return this.cancel(subscriptionId, 'DEVELOPER_REQUESTED_STOP_PAYMENTS')
  }

  /** A consumed product can be bought again, by another player of the same Google account. */
  async confirmDelivery({ billing, transactionId, storeProductId }: StorePurchase): Promise<void> {
    const product = encodeURIComponent(storeProductId)
    const token = encodeURIComponent(transactionId)
    if (billing === 'monthly') {
      const purchase = await this.findSubscription(transactionId)
      // Google has already given back one that ended without being acknowledged.
      if (
        purchase?.acknowledgementState === 'ACKNOWLEDGEMENT_STATE_PENDING' &&
        subscriptionStatus(purchase.subscriptionState) !== 'ended'
      ) {
        await this.post(`purchases/subscriptions/${product}/tokens/${token}:acknowledge`, {})
      }
      return
    }
    const purchase = await this.findProduct(transactionId)
    const consumption = purchase?.productLineItem[0].productOfferDetails?.consumptionState
    if (purchase !== null && consumption !== 'CONSUMPTION_STATE_CONSUMED') {
      await this.post(`purchases/products/${product}/tokens/${token}:consume`)
    }
  }

  async readNotification({
    payload,
    authorization,
  }: StoreNotification): Promise<StorePurchaseRef | null> {
    await this.verifyPush(authorization)
    const notification = notificationSchema.safeParse(parseJson(payload))
    if (!notification.success || notification.data.packageName !== this.options.packageName) {
      return null
    }
    const {
      subscriptionNotification: subscription,
      oneTimeProductNotification: product,
      voidedPurchaseNotification: voided,
    } = notification.data
    if (subscription !== undefined) {
      return { billing: 'monthly', transactionId: subscription.purchaseToken }
    }
    if (product !== undefined) {
      return { billing: 'once', transactionId: product.purchaseToken }
    }
    return voided === undefined
      ? null
      : {
          billing: voided.productType === VOIDED_SUBSCRIPTION ? 'monthly' : 'once',
          transactionId: voided.purchaseToken,
        }
  }

  /** Pub/Sub signs each push as the service account of its subscription. */
  private async verifyPush(authorization: string | undefined): Promise<void> {
    const token = authorization?.match(/^Bearer (\S+)$/i)?.[1]
    if (token === undefined) {
      throw new InvalidPaymentEventError('the push has no token')
    }
    const { payload } = await jwtVerify(token, this.pushKeys, {
      audience: this.options.pushAudience,
      issuer: GOOGLE_ISSUERS,
    }).catch((error: unknown) => {
      throw new InvalidPaymentEventError('the push is not signed by Google', { cause: error })
    })
    if (payload.email !== this.options.pushAccount || payload.email_verified !== true) {
      throw new InvalidPaymentEventError('the push comes from another account')
    }
  }

  private async cancel(subscriptionId: string, cancellationType: string): Promise<void> {
    const token = encodeURIComponent(subscriptionId)
    try {
      await this.post(`purchases/subscriptionsv2/tokens/${token}:cancel`, {
        cancellationContext: { cancellationType },
      })
    } catch (error) {
      // Google refuses to cancel one that has ended.
      const { status } = await this.readSubscription(subscriptionId)
      if (status !== 'ended' && status !== 'cancelled') {
        throw error
      }
    }
  }

  private findSubscription(token: string): Promise<SubscriptionPurchase | null> {
    return this.find(
      `purchases/subscriptionsv2/tokens/${encodeURIComponent(token)}`,
      subscriptionPurchaseSchema,
    )
  }

  private findProduct(token: string): Promise<z.infer<typeof productPurchaseSchema> | null> {
    return this.find(
      `purchases/productsv2/tokens/${encodeURIComponent(token)}`,
      productPurchaseSchema,
    )
  }

  private async find<T>(path: string, schema: z.ZodType<T>): Promise<T | null> {
    const response = await this.send('GET', path)
    if (UNKNOWN_PURCHASE_STATUSES.includes(response.status)) {
      await response.body?.cancel()
      return null
    }
    return schema.parse(await readJson(response))
  }

  private async post(path: string, body?: unknown): Promise<void> {
    const response = await this.send('POST', path, body)
    if (!response.ok) {
      await readJson(response)
    }
    await response.body?.cancel()
  }

  private async send(method: 'GET' | 'POST', path: string, body?: unknown): Promise<Response> {
    const accessToken = await this.getAccessToken()
    return this.fetch(`${API_URL}/${encodeURIComponent(this.options.packageName)}/${path}`, {
      method,
      headers: {
        authorization: `Bearer ${accessToken}`,
        ...(body === undefined ? {} : { 'content-type': 'application/json' }),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    })
  }

  private async getAccessToken(): Promise<string> {
    if (
      this.accessToken !== null &&
      this.accessToken.renewAt > this.options.clock.now().getTime()
    ) {
      return this.accessToken.value
    }
    const assertion = await new SignJWT({ scope: API_SCOPE })
      .setProtectedHeader({ alg: 'RS256', typ: 'JWT' })
      .setIssuer(this.options.serviceAccount)
      .setAudience(TOKEN_URL)
      .setIssuedAt()
      .setExpirationTime('1h')
      .sign(await importPKCS8(this.options.privateKey, 'RS256'))
    const askedAt = this.options.clock.now().getTime()
    const response = await this.fetch(TOKEN_URL, {
      method: 'POST',
      body: new URLSearchParams({
        grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
        assertion,
      }),
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    })
    const { access_token: value, expires_in: seconds } = accessTokenSchema.parse(
      await readJson(response),
    )
    this.accessToken = { value, renewAt: askedAt + seconds * 1000 - TOKEN_MARGIN_MS }
    return value
  }
}

async function readJson(response: Response): Promise<unknown> {
  if (!response.ok) {
    await response.body?.cancel()
    throw new StoreRequestError('google refused the request', response.status)
  }
  return response.json()
}

function parseJson(base64: string): unknown {
  try {
    return JSON.parse(Buffer.from(base64, 'base64').toString('utf8'))
  } catch {
    return null
  }
}

function productPurchaseStatus(
  state: string,
  refundableQuantity: number | undefined,
): StorePurchase['status'] {
  switch (state) {
    case 'PURCHASED':
      return refundableQuantity === 0 ? 'void' : 'paid'
    case 'PENDING':
      return 'pending'
    default:
      return 'void'
  }
}

function subscriptionPurchaseStatus({
  subscriptionState,
}: SubscriptionPurchase): StorePurchase['status'] {
  switch (subscriptionState) {
    case 'SUBSCRIPTION_STATE_PENDING':
      return 'pending'
    case 'SUBSCRIPTION_STATE_PENDING_PURCHASE_CANCELED':
    case 'SUBSCRIPTION_STATE_UNSPECIFIED':
      return 'void'
    default:
      return 'paid'
  }
}

function subscriptionStatus(state: string): SubscriptionStatus {
  switch (state) {
    case 'SUBSCRIPTION_STATE_ACTIVE':
    case 'SUBSCRIPTION_STATE_IN_GRACE_PERIOD':
      return 'active'
    case 'SUBSCRIPTION_STATE_CANCELED':
      return 'cancelled'
    case 'SUBSCRIPTION_STATE_ON_HOLD':
    case 'SUBSCRIPTION_STATE_PAUSED':
      return 'past_due'
    default:
      return 'ended'
  }
}

/** `null` without the settings: nothing is sold through Google, and no notification is accepted. */
export function createGooglePlay(
  env: Pick<
    Env,
    | 'GOOGLE_PLAY_PACKAGE_NAME'
    | 'GOOGLE_PLAY_SERVICE_ACCOUNT'
    | 'GOOGLE_PLAY_PRIVATE_KEY'
    | 'GOOGLE_PLAY_PUSH_ACCOUNT'
    | 'GOOGLE_PLAY_PUSH_AUDIENCE'
  >,
  clock: Clock,
): GooglePlay | null {
  const {
    GOOGLE_PLAY_PACKAGE_NAME: packageName,
    GOOGLE_PLAY_SERVICE_ACCOUNT: serviceAccount,
    GOOGLE_PLAY_PRIVATE_KEY: privateKey,
    GOOGLE_PLAY_PUSH_ACCOUNT: pushAccount,
    GOOGLE_PLAY_PUSH_AUDIENCE: pushAudience,
  } = env
  if (!packageName || !serviceAccount || !privateKey || !pushAccount || !pushAudience) {
    return null
  }
  return new GooglePlay({
    clock,
    packageName,
    serviceAccount,
    privateKey,
    pushAccount,
    pushAudience,
  })
}
