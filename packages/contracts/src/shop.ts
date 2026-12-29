import { z } from 'zod'
import { countSchema, isoDateTimeSchema } from './common.js'
import {
  apiErrorSchema,
  invalidPayloadErrorSchema,
  rateLimitedErrorSchema,
  unauthorizedErrorSchema,
} from './errors.js'
import type { RouteContract } from './route.js'
import { resourceAmountSchema } from './station.js'

/**
 * Where a purchase is made: through Stripe on the web, or through the store of the phone app, which
 * alone may sell there (ADR-0019).
 */
export const shopStoreSchema = z.enum(['web', 'apple', 'google'])

export type ShopStore = z.infer<typeof shopStoreSchema>

export const appStoreSchema = shopStoreSchema.exclude(['web'])

export type AppStore = z.infer<typeof appStoreSchema>

const shopDealSchema = z.strictObject({
  id: z.string(),
  /** The product's id in Apple's and Google's stores, which tell the app its local price. */
  store_product_id: z.string(),
  name: z.string(),
  description: z.string(),
  /** On the web, taxes included. */
  price_cents: z.int().positive(),
  /** The ISO 4217 code in lower case. */
  currency: z.string(),
  credits: countSchema,
  resources: z.array(resourceAmountSchema),
  /** `null` until the player has seen the deal, which starts its time limit. */
  ends_at: isoDateTimeSchema.nullable(),
})

export type ShopDeal = z.infer<typeof shopDealSchema>

/**
 * - `none`: the player can subscribe;
 * - `active`: it renews at `paid_until`;
 * - `payment_failed`: the last payment failed, so the player has no VIP. They can cancel, or open a
 *   new checkout, which replaces it;
 * - `cancelled`: it runs until `paid_until` and does not renew.
 */
const vipStatusSchema = z.enum(['none', 'active', 'payment_failed', 'cancelled'])

const shopVipSchema = z.strictObject({
  name: z.string(),
  /** The subscription's id in Apple's and Google's stores. */
  store_product_id: z.string(),
  /** What it gives, one line each. */
  perks: z.array(z.string()),
  /** For a month on the web, taxes included. */
  price_cents: z.int().positive(),
  currency: z.string(),
  status: vipStatusSchema,
  /** Where the subscription was bought, and so where it is cancelled. `null` without one. */
  store: shopStoreSchema.nullable(),
  paid_until: isoDateTimeSchema.nullable(),
})

export type ShopVip = z.infer<typeof shopVipSchema>

const dailyGiftSchema = z.strictObject({
  /** What a gift is worth, in credits or in raw materials at their base value. */
  min_value_credits: z.int().positive(),
  max_value_credits: z.int().positive(),
  /** The next gift is ready for every player at this instant. */
  resets_at: isoDateTimeSchema,
  /** The player has never taken a gift, so the game introduces it. */
  is_first: z.boolean(),
  /** The gift the player took since the last reset, `null` while one waits for them. */
  received: z
    .strictObject({ credits: countSchema, resources: z.array(resourceAmountSchema) })
    .nullable(),
})

export type DailyGift = z.infer<typeof dailyGiftSchema>

export const shopResponseSchema = z.strictObject({
  /** `false` while the asked store sells nothing. Then it has no deals, but still the daily gift. */
  enabled: z.boolean(),
  /** Whether the player must save their account before they can buy. */
  account_required: z.boolean(),
  /** `null` until the player has unlocked it. It does not depend on `enabled`. */
  daily_gift: dailyGiftSchema.nullable(),
  /** What the player can buy now, in the order of `gameconfig/shop.json`. */
  deals: z.array(shopDealSchema),
  /** `null` while the store is off, unless the player still has a subscription. */
  vip: shopVipSchema.nullable(),
})

export type ShopResponse = z.infer<typeof shopResponseSchema>

export const shopCheckoutRequestSchema = z.object({
  /**
   * `true` once the buyer asked to get the purchase before the 14 days to withdraw are over, and
   * accepted what this does to that right (ADR-0016, section 8). The purchase keeps the time.
   */
  immediate_delivery: z.boolean(),
})

export type ShopCheckoutRequest = z.infer<typeof shopCheckoutRequestSchema>

export const shopCheckoutResponseSchema = z.strictObject({
  /** Opens Stripe's payment form inside the game. */
  client_secret: z.string().min(1),
})

export type ShopCheckoutResponse = z.infer<typeof shopCheckoutResponseSchema>

const shopQuerySchema = z.object({ store: shopStoreSchema.default('web') })

export const storeOrderRequestSchema = z.object({ store: appStoreSchema })

export const storeOrderResponseSchema = z.strictObject({
  /**
   * The app passes it to the store with the purchase, as Apple's `appAccountToken` or Google's
   * `obfuscatedAccountId`. It ties the purchase to the player without telling the store who they are.
   */
  order_token: z.uuid(),
  store_product_id: z.string(),
})

export type StoreOrderResponse = z.infer<typeof storeOrderResponseSchema>

export const storePurchaseRequestSchema = z.object({
  store: appStoreSchema,
  store_product_id: z.string().min(1).max(200),
  /** Apple's transaction id, or Google's purchase token. */
  transaction_id: z.string().regex(/^[\w.-]{1,1000}$/),
})

/**
 * - `delivered`: the player has it, now or since an earlier call. The app finishes the transaction;
 * - `pending`: the store waits for the payment, and tells the API once it is made;
 * - `refused`: nothing was given, since the store cancelled or refunded it, or it was bought twice.
 */
const storePurchaseStatusSchema = z.enum(['delivered', 'pending', 'refused'])

export const storePurchaseResponseSchema = z.strictObject({ status: storePurchaseStatusSchema })

export type StorePurchaseResponse = z.infer<typeof storePurchaseResponseSchema>

const dealParamsSchema = z.object({ dealId: z.string().min(1).max(100) })

/** The deal is unknown, locked, over or bought, or the store is off. */
const dealNotAvailableErrorSchema = apiErrorSchema(['deal_not_available'])

export const shopRoutes = {
  getShop: {
    method: 'GET',
    path: '/v1/shop',
    summary: 'Read the daily gift and what the current player can buy in a store.',
    query: shopQuerySchema,
    responses: {
      200: shopResponseSchema,
      400: invalidPayloadErrorSchema,
      401: unauthorizedErrorSchema,
    },
  },
  claimGift: {
    method: 'POST',
    path: '/v1/shop/gift/claim',
    summary: 'Take the daily gift. A repeated call answers the gift already taken.',
    rateLimit: 'write',
    responses: {
      200: dailyGiftSchema,
      401: unauthorizedErrorSchema,
      409: apiErrorSchema(['daily_gift_locked']),
      429: rateLimitedErrorSchema,
    },
  },
  showDeal: {
    method: 'POST',
    path: '/v1/shop/deals/:dealId/show',
    summary: 'Record that the player sees a deal. The first call starts its time limit.',
    rateLimit: 'write',
    params: dealParamsSchema,
    responses: {
      200: shopDealSchema,
      400: invalidPayloadErrorSchema,
      401: unauthorizedErrorSchema,
      409: dealNotAvailableErrorSchema,
      429: rateLimitedErrorSchema,
    },
  },
  createCheckout: {
    method: 'POST',
    path: '/v1/shop/deals/:dealId/checkout',
    summary: 'Open a checkout for a deal, or return the one that is still open.',
    rateLimit: 'write',
    params: dealParamsSchema,
    body: shopCheckoutRequestSchema,
    responses: {
      200: shopCheckoutResponseSchema,
      400: invalidPayloadErrorSchema,
      401: unauthorizedErrorSchema,
      409: apiErrorSchema(['deal_not_available', 'account_required']),
      429: rateLimitedErrorSchema,
      503: apiErrorSchema(['payments_unavailable']),
    },
  },
  createVipCheckout: {
    method: 'POST',
    path: '/v1/shop/vip/checkout',
    summary: 'Open a checkout for the monthly VIP subscription, or return the one still open.',
    rateLimit: 'write',
    body: shopCheckoutRequestSchema,
    responses: {
      200: shopCheckoutResponseSchema,
      400: invalidPayloadErrorSchema,
      401: unauthorizedErrorSchema,
      409: apiErrorSchema(['deal_not_available', 'account_required', 'vip_already_active']),
      429: rateLimitedErrorSchema,
      503: apiErrorSchema(['payments_unavailable']),
    },
  },
  cancelVip: {
    method: 'POST',
    path: '/v1/shop/vip/cancel',
    summary: 'Stop the renewal of the VIP subscription. The paid time stays.',
    rateLimit: 'write',
    responses: {
      200: shopVipSchema,
      401: unauthorizedErrorSchema,
      409: apiErrorSchema(['vip_not_active', 'vip_managed_by_store']),
      429: rateLimitedErrorSchema,
      503: apiErrorSchema(['payments_unavailable']),
    },
  },
  createStoreOrder: {
    method: 'POST',
    path: '/v1/shop/deals/:dealId/orders',
    summary: 'Order a deal that the phone app then buys in its store.',
    rateLimit: 'write',
    params: dealParamsSchema,
    body: storeOrderRequestSchema,
    responses: {
      200: storeOrderResponseSchema,
      400: invalidPayloadErrorSchema,
      401: unauthorizedErrorSchema,
      409: apiErrorSchema(['deal_not_available', 'account_required']),
      429: rateLimitedErrorSchema,
      503: apiErrorSchema(['payments_unavailable']),
    },
  },
  createVipStoreOrder: {
    method: 'POST',
    path: '/v1/shop/vip/orders',
    summary: 'Order the VIP subscription that the phone app then buys in its store.',
    rateLimit: 'write',
    body: storeOrderRequestSchema,
    responses: {
      200: storeOrderResponseSchema,
      400: invalidPayloadErrorSchema,
      401: unauthorizedErrorSchema,
      409: apiErrorSchema(['deal_not_available', 'account_required', 'vip_already_active']),
      429: rateLimitedErrorSchema,
      503: apiErrorSchema(['payments_unavailable']),
    },
  },
  submitStorePurchase: {
    method: 'POST',
    path: '/v1/shop/store-purchases',
    summary: 'Check a purchase of the phone app with its store and deliver it once.',
    rateLimit: 'write',
    body: storePurchaseRequestSchema,
    responses: {
      200: storePurchaseResponseSchema,
      400: invalidPayloadErrorSchema,
      401: unauthorizedErrorSchema,
      409: apiErrorSchema(['purchase_not_recognized', 'purchase_of_another_player']),
      429: rateLimitedErrorSchema,
      503: apiErrorSchema(['payments_unavailable']),
    },
  },
  appleWebhook: {
    method: 'POST',
    path: '/v1/shop/webhook/apple',
    summary: 'Receive the signed App Store Server Notifications of Apple (version 2).',
    rateLimit: 'write',
    body: z.object({ signedPayload: z.string().min(1) }),
    responses: {
      200: z.strictObject({ received: z.literal(true) }),
      400: z.union([invalidPayloadErrorSchema, apiErrorSchema(['invalid_webhook_signature'])]),
      429: rateLimitedErrorSchema,
      503: apiErrorSchema(['payments_unavailable']),
    },
  },
  googleWebhook: {
    method: 'POST',
    path: '/v1/shop/webhook/google',
    summary: 'Receive the real-time developer notifications of Google Play, pushed by Pub/Sub.',
    rateLimit: 'write',
    body: z.object({ message: z.object({ data: z.string() }) }),
    responses: {
      200: z.strictObject({ received: z.literal(true) }),
      400: z.union([invalidPayloadErrorSchema, apiErrorSchema(['invalid_webhook_signature'])]),
      429: rateLimitedErrorSchema,
      503: apiErrorSchema(['payments_unavailable']),
    },
  },
  /** The body is read raw, since its signature covers the bytes, so it has no schema here. */
  stripeWebhook: {
    method: 'POST',
    path: '/v1/shop/webhook/stripe',
    summary: 'Receive the signed payment events of Stripe.',
    rateLimit: 'write',
    responses: {
      200: z.strictObject({ received: z.literal(true) }),
      400: apiErrorSchema(['invalid_webhook_signature']),
      429: rateLimitedErrorSchema,
      503: apiErrorSchema(['payments_unavailable']),
    },
  },
} as const satisfies Record<string, RouteContract>
