/** What the provider is asked to charge for one purchase. */
export type CheckoutOrder = {
  /** Repeating a request for the same purchase returns the same checkout. */
  readonly purchaseId: string
  /** The provider's price of the same id must be this amount, taxes included. */
  readonly productId: string
  /** `monthly` opens a subscription. */
  readonly billing: 'once' | 'monthly'
  readonly amountCents: number
  readonly currency: string
  readonly expiresAt: Date
}

export type OpenedCheckout = {
  readonly checkoutSessionId: string
  /** Opens the payment form in the player's browser. */
  readonly clientSecret: string
}

/**
 * - `processing`: the player is done, but the payment method takes its time;
 * - `expired` and `failed`: nothing was charged, and nothing will be.
 */
export type CheckoutStatus = 'open' | 'processing' | 'paid' | 'expired' | 'failed'

export type CheckoutState = {
  readonly checkoutSessionId: string
  readonly status: CheckoutStatus
  /** `null` until there is a payment, and for a subscription. */
  readonly paymentId: string | null
  /** `null` for a payment that is not repeated, and until the player is done. */
  readonly subscriptionId: string | null
}

/**
 * - `active`: it renews at the end of the period;
 * - `past_due`: the last period is not paid, and the provider still tries;
 * - `cancelled`: it does not renew, and may still run;
 * - `ended`: nothing will be charged any more.
 */
export type SubscriptionStatus = 'active' | 'past_due' | 'cancelled' | 'ended'

export type SubscriptionState = {
  readonly subscriptionId: string
  /** The `purchaseId` of the checkout or order that opened it, or `null` when the provider has none. */
  readonly purchaseId: string | null
  readonly customerId: string | null
  readonly status: SubscriptionStatus
  /**
   * The end of the last paid period, or of the subscription when that came first. `null` when the
   * period was fully refunded or none was paid.
   */
  readonly paidUntil: Date | null
  /** Of the last paid period. */
  readonly paymentId: string | null
}

export type PaymentEvent =
  | ({ readonly kind: 'checkout' } & CheckoutState)
  /** Something changed. Events come late and out of order, so the state is not part of them. */
  | { readonly kind: 'subscription'; readonly subscriptionId: string }
  /** The whole amount was given back. */
  | { readonly kind: 'refund'; readonly paymentId: string }

/** The request did not come from the provider, or is too old. */
export class InvalidPaymentEventError extends Error {}

/** Whoever charges a subscription: Stripe, Apple or Google. */
export interface SubscriptionProvider {
  /** Whether the game can stop the charges. With Apple only the buyer can. */
  readonly canStopCharges: boolean

  readSubscription(subscriptionId: string): Promise<SubscriptionState>

  /** The paid period stays. */
  stopRenewal(subscriptionId: string): Promise<void>

  /**
   * For good, unpaid periods included. Stripe ends it at once, and Google at the end of the paid
   * period. Nothing happens to one that has ended.
   */
  endSubscription(subscriptionId: string): Promise<void>
}

/** Stripe: it takes the money and holds every card and billing detail (ADR-0016). */
export interface PaymentProvider extends SubscriptionProvider {
  createCheckout(order: CheckoutOrder): Promise<OpenedCheckout>

  readCheckout(checkoutSessionId: string): Promise<CheckoutState>

  /** So that it can no longer be paid. The state says how one that was already done went. */
  closeCheckout(checkoutSessionId: string): Promise<CheckoutState>

  /**
   * Checks the signature, which covers the exact bytes of the body. `null` for an event that the
   * game does not use. Throws `InvalidPaymentEventError`.
   */
  readEvent(rawBody: Buffer, signature: string): PaymentEvent | null
}
