import Stripe from 'stripe'
import {
  InvalidPaymentEventError,
  type CheckoutOrder,
  type CheckoutState,
  type CheckoutStatus,
  type OpenedCheckout,
  type PaymentEvent,
  type PaymentProvider,
} from '../application/ports/payments.js'
import type { Env } from '../env-schema.js'

/** The player waits for it. */
const REQUEST_TIMEOUT_MS = 10_000

const MAX_NETWORK_RETRIES = 2

type StripePaymentsOptions = {
  secretKey: string
  webhookSecret: string
  /** Stripe sells in its own name and handles the taxes ("Managed Payments"). */
  managedPayments: boolean
  /** For tests. */
  httpClient?: Stripe.HttpClient
}

/**
 * Payments in Stripe's form, embedded in the game. Only the purchase id goes to Stripe, never who the player is:
 * Stripe asks for the email address itself.
 */
export class StripePayments implements PaymentProvider {
  private readonly stripe: Stripe

  constructor(private readonly options: StripePaymentsOptions) {
    this.stripe = new Stripe(options.secretKey, {
      timeout: REQUEST_TIMEOUT_MS,
      maxNetworkRetries: MAX_NETWORK_RETRIES,
      telemetry: false,
      httpClient: options.httpClient,
    })
  }

  async createCheckout(order: CheckoutOrder): Promise<OpenedCheckout> {
    const session = await this.stripe.checkout.sessions.create(
      {
        mode: 'payment',
        ui_mode: 'embedded_page',
        // Leaves out the payment methods that send the player to another site.
        redirect_on_completion: 'never',
        managed_payments: { enabled: this.options.managedPayments },
        line_items: [{ quantity: 1, price: await this.findPriceId(order) }],
        client_reference_id: order.purchaseId,
        expires_at: Math.floor(order.expiresAt.getTime() / 1000),
      },
      { idempotencyKey: `checkout-${order.purchaseId}` },
    )
    if (session.client_secret === null) {
      throw new Error('Stripe opened a checkout without a form')
    }
    return { checkoutSessionId: session.id, clientSecret: session.client_secret }
  }

  async readCheckout(checkoutSessionId: string): Promise<CheckoutState> {
    return toCheckoutState(await this.stripe.checkout.sessions.retrieve(checkoutSessionId))
  }

  readEvent(rawBody: Buffer, signature: string): PaymentEvent | null {
    let event: Stripe.Event
    try {
      event = this.stripe.webhooks.constructEvent(rawBody, signature, this.options.webhookSecret)
    } catch (error) {
      throw new InvalidPaymentEventError('the event is not signed by Stripe', { cause: error })
    }
    switch (event.type) {
      case 'checkout.session.completed':
      case 'checkout.session.async_payment_succeeded':
      case 'checkout.session.expired':
        return { kind: 'checkout', ...toCheckoutState(event.data.object) }
      case 'checkout.session.async_payment_failed':
        return { kind: 'checkout', ...toCheckoutState(event.data.object), status: 'failed' }
      case 'charge.refunded': {
        const { payment_intent: payment, refunded } = event.data.object
        return refunded && payment !== null ? { kind: 'refund', paymentId: idOf(payment) } : null
      }
      default:
        return null
    }
  }

  /** The player saw the price of the config, so another one in Stripe sells nothing. */
  private async findPriceId(order: CheckoutOrder): Promise<string> {
    const { data } = await this.stripe.prices.list({ lookup_keys: [order.dealId], active: true })
    const price = data[0]
    if (price?.unit_amount !== order.amountCents || price.currency !== order.currency) {
      throw new Error(
        `the Stripe price of ${order.dealId} is missing or differs from shop.json: run stripe:products`,
      )
    }
    return price.id
  }
}

function idOf(reference: string | { id: string }): string {
  return typeof reference === 'string' ? reference : reference.id
}

function toCheckoutState(session: Stripe.Checkout.Session): CheckoutState {
  return {
    checkoutSessionId: session.id,
    status: checkoutStatus(session),
    paymentId: session.payment_intent === null ? null : idOf(session.payment_intent),
  }
}

function checkoutStatus(session: Stripe.Checkout.Session): CheckoutStatus {
  if (session.status !== 'complete') {
    return session.status === 'expired' ? 'expired' : 'open'
  }
  return session.payment_status === 'unpaid' ? 'processing' : 'paid'
}

/** `null` without the keys: the store cannot sell, and no payment event is accepted. */
export function createPaymentProvider(
  env: Pick<Env, 'STRIPE_SECRET_KEY' | 'STRIPE_WEBHOOK_SECRET' | 'STRIPE_MANAGED_PAYMENTS'>,
): PaymentProvider | null {
  if (env.STRIPE_SECRET_KEY === undefined || env.STRIPE_WEBHOOK_SECRET === undefined) {
    return null
  }
  return new StripePayments({
    secretKey: env.STRIPE_SECRET_KEY,
    webhookSecret: env.STRIPE_WEBHOOK_SECRET,
    managedPayments: env.STRIPE_MANAGED_PAYMENTS,
  })
}
