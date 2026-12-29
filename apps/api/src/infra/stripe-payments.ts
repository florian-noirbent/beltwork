import Stripe from 'stripe'
import {
  InvalidPaymentEventError,
  type CheckoutOrder,
  type CheckoutState,
  type CheckoutStatus,
  type OpenedCheckout,
  type PaymentEvent,
  type PaymentProvider,
  type SubscriptionState,
  type SubscriptionStatus,
} from '../application/ports/payments.js'
import type { Env } from '../env-schema.js'

/** The player waits for it. */
const REQUEST_TIMEOUT_MS = 10_000

const MAX_NETWORK_RETRIES = 2

/** On a subscription, the purchase whose checkout opened it. */
const PURCHASE_METADATA_KEY = 'beltwork_purchase_id'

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
  readonly canStopCharges = true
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
        ...(order.billing === 'monthly'
          ? {
              mode: 'subscription',
              subscription_data: { metadata: { [PURCHASE_METADATA_KEY]: order.purchaseId } },
            }
          : { mode: 'payment' }),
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

  async closeCheckout(checkoutSessionId: string): Promise<CheckoutState> {
    const { sessions } = this.stripe.checkout
    const session = await sessions.retrieve(checkoutSessionId)
    // Stripe refuses to expire one that is not open.
    return toCheckoutState(
      session.status === 'open' ? await sessions.expire(checkoutSessionId) : session,
    )
  }

  /**
   * The period comes from the last paid invoice: that of the subscription itself moves on at the
   * renewal, before the charge. One that is cancelled at once, such as for a withdrawal with a refund
   * of the days left, gives no time after that.
   */
  async readSubscription(subscriptionId: string): Promise<SubscriptionState> {
    const subscription = await this.stripe.subscriptions.retrieve(subscriptionId)
    const { data } = await this.stripe.invoices.list({
      subscription: subscriptionId,
      status: 'paid',
      limit: 1,
    })
    const invoice = data.at(0)
    const payment = invoice === undefined ? null : await this.readInvoicePayment(invoice.id)
    return {
      subscriptionId,
      purchaseId: subscription.metadata[PURCHASE_METADATA_KEY] ?? null,
      customerId: idOf(subscription.customer),
      status: subscriptionStatus(subscription),
      paidUntil:
        invoice === undefined || payment?.isRefunded === true
          ? null
          : earliest(periodEnd(invoice), subscription.ended_at),
      paymentId: payment?.id ?? null,
    }
  }

  async stopRenewal(subscriptionId: string): Promise<void> {
    await this.stripe.subscriptions.update(subscriptionId, { cancel_at_period_end: true })
  }

  async endSubscription(subscriptionId: string): Promise<void> {
    try {
      await this.stripe.subscriptions.cancel(subscriptionId)
    } catch (error) {
      if (!(error instanceof Stripe.errors.StripeError) || error.code !== 'resource_missing') {
        throw error
      }
    }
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
      case 'customer.subscription.created':
      case 'customer.subscription.updated':
      case 'customer.subscription.deleted':
        return { kind: 'subscription', subscriptionId: event.data.object.id }
      case 'invoice.paid':
      case 'invoice.payment_failed': {
        const subscription = event.data.object.parent?.subscription_details?.subscription
        return subscription === undefined
          ? null
          : { kind: 'subscription', subscriptionId: idOf(subscription) }
      }
      case 'charge.refunded': {
        const { payment_intent: payment, refunded } = event.data.object
        return refunded && payment !== null ? { kind: 'refund', paymentId: idOf(payment) } : null
      }
      default:
        return null
    }
  }

  /** `null` for an invoice settled without a payment, such as a free one. */
  private async readInvoicePayment(
    invoiceId: string,
  ): Promise<{ id: string; isRefunded: boolean } | null> {
    const { data } = await this.stripe.invoicePayments.list({
      invoice: invoiceId,
      status: 'paid',
      limit: 1,
      expand: ['data.payment.payment_intent.latest_charge'],
    })
    const intent = data.at(0)?.payment.payment_intent
    if (intent === undefined || typeof intent === 'string') {
      return null
    }
    const { latest_charge: charge } = intent
    return {
      id: intent.id,
      isRefunded: charge !== null && typeof charge !== 'string' && charge.refunded,
    }
  }

  /** The player saw the price of the config, so another one in Stripe sells nothing. */
  private async findPriceId(order: CheckoutOrder): Promise<string> {
    const { data } = await this.stripe.prices.list({ lookup_keys: [order.productId], active: true })
    const price = data[0]
    if (price?.unit_amount !== order.amountCents || price.currency !== order.currency) {
      throw new Error(
        `the Stripe price of ${order.productId} is missing or differs from shop.json: run stripe:products`,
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
    subscriptionId: session.subscription === null ? null : idOf(session.subscription),
  }
}

function subscriptionStatus(subscription: Stripe.Subscription): SubscriptionStatus {
  switch (subscription.status) {
    case 'canceled':
    case 'incomplete_expired':
      return 'ended'
    case 'active':
    case 'trialing':
      return subscription.cancel_at_period_end || subscription.cancel_at !== null
        ? 'cancelled'
        : 'active'
    default:
      return 'past_due'
  }
}

function periodEnd(invoice: Stripe.Invoice): Date {
  return new Date(Math.max(...invoice.lines.data.map((line) => line.period.end)) * 1000)
}

function earliest(periodEnd: Date, endedAt: number | null): Date {
  return endedAt === null ? periodEnd : new Date(Math.min(periodEnd.getTime(), endedAt * 1000))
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
