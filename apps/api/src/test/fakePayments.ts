import {
  InvalidPaymentEventError,
  type CheckoutOrder,
  type CheckoutState,
  type OpenedCheckout,
  type PaymentEvent,
  type PaymentProvider,
} from '../application/ports/payments.js'

export const FAKE_SIGNATURE = 'signed'

/** Payments in memory. An event is its own JSON, signed with `FAKE_SIGNATURE`. */
export class FakePayments implements PaymentProvider {
  readonly orders: CheckoutOrder[] = []
  /** What `readCheckout` answers. A checkout that is not listed is open. */
  readonly checkouts = new Map<string, CheckoutState>()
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
      },
    )
  }

  readEvent(rawBody: Buffer, signature: string): PaymentEvent | null {
    if (signature !== FAKE_SIGNATURE) {
      throw new InvalidPaymentEventError('not signed')
    }
    return JSON.parse(rawBody.toString('utf8')) as PaymentEvent | null
  }
}
