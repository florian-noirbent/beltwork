/** What the provider is asked to charge for one purchase. */
export type CheckoutOrder = {
  /** Repeating a request for the same purchase returns the same checkout. */
  readonly purchaseId: string
  /** The provider's price of the same id must be this amount, taxes included. */
  readonly dealId: string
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
  /** `null` until there is a payment. */
  readonly paymentId: string | null
}

export type PaymentEvent =
  | ({ readonly kind: 'checkout' } & CheckoutState)
  /** The whole amount was given back. */
  | { readonly kind: 'refund'; readonly paymentId: string }

/** The request did not come from the provider, or is too old. */
export class InvalidPaymentEventError extends Error {}

/** The payment provider: it takes the money and holds every card and billing detail (ADR-0016). */
export interface PaymentProvider {
  createCheckout(order: CheckoutOrder): Promise<OpenedCheckout>

  readCheckout(checkoutSessionId: string): Promise<CheckoutState>

  /**
   * Checks the signature, which covers the exact bytes of the body. `null` for an event that the
   * game does not use. Throws `InvalidPaymentEventError`.
   */
  readEvent(rawBody: Buffer, signature: string): PaymentEvent | null
}
