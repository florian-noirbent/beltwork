import {
  InvalidPaymentEventError,
  type CheckoutOrder,
  type CheckoutState,
  type OpenedCheckout,
  type PaymentEvent,
  type PaymentProvider,
  type SubscriptionState,
} from '../application/ports/payments.js'

export const FAKE_SIGNATURE = 'signed'

/** Payments in memory. An event is its own JSON, signed with `FAKE_SIGNATURE`. */
export class FakePayments implements PaymentProvider {
  readonly canStopCharges = true
  readonly orders: CheckoutOrder[] = []
  /** What `readCheckout` answers. A checkout that is not listed is open. */
  readonly checkouts = new Map<string, CheckoutState>()
  readonly subscriptions = new Map<string, SubscriptionState>()
  isDown = false

  createCheckout(order: CheckoutOrder): Promise<OpenedCheckout> {
    if (this.isDown) {
      return Promise.reject(new Error('the provider is down'))
    }
    this.orders.push(order)
    const checkoutSessionId = `cs_${order.purchaseId}`
    return Promise.resolve({ checkoutSessionId, clientSecret: `${checkoutSessionId}_secret` })
  }

  readCheckout(checkoutSessionId: string): Promise<CheckoutState> {
    if (this.isDown) {
      return Promise.reject(new Error('the provider is down'))
    }
    return Promise.resolve(
      this.checkouts.get(checkoutSessionId) ?? {
        checkoutSessionId,
        status: 'open',
        paymentId: null,
        subscriptionId: null,
      },
    )
  }

  async closeCheckout(checkoutSessionId: string): Promise<CheckoutState> {
    const checkout = await this.readCheckout(checkoutSessionId)
    if (checkout.status === 'open') {
      this.checkouts.set(checkoutSessionId, { ...checkout, status: 'expired' })
    }
    return this.readCheckout(checkoutSessionId)
  }

  async readSubscription(subscriptionId: string): Promise<SubscriptionState> {
    await Promise.resolve()
    const subscription = this.subscriptions.get(subscriptionId)
    if (this.isDown || subscription === undefined) {
      throw new Error('the provider is down')
    }
    return subscription
  }

  stopRenewal(subscriptionId: string): Promise<void> {
    return this.change(subscriptionId, 'cancelled')
  }

  endSubscription(subscriptionId: string): Promise<void> {
    return this.change(subscriptionId, 'ended')
  }

  private async change(subscriptionId: string, status: SubscriptionState['status']): Promise<void> {
    const subscription = await this.readSubscription(subscriptionId)
    this.subscriptions.set(subscriptionId, { ...subscription, status })
  }

  readEvent(rawBody: Buffer, signature: string): PaymentEvent | null {
    if (signature !== FAKE_SIGNATURE) {
      throw new InvalidPaymentEventError('not signed')
    }
    return JSON.parse(rawBody.toString('utf8')) as PaymentEvent | null
  }
}
