import type { AppStore } from '@beltwork/contracts'
import type {
  AppStoreProvider,
  StoreNotification,
  StorePurchase,
  StorePurchaseRef,
} from '../application/ports/app-stores.js'
import { InvalidPaymentEventError, type SubscriptionState } from '../application/ports/payments.js'

/** Purchases in memory. A notification is the purchase's `StorePurchaseRef` as JSON. */
export class FakeAppStore implements AppStoreProvider {
  readonly canStopCharges: boolean
  readonly returnsUnconfirmed: boolean
  readonly purchases = new Map<string, StorePurchase>()
  readonly subscriptions = new Map<string, SubscriptionState>()
  readonly confirmed: string[] = []
  isDown = false

  constructor(store: AppStore) {
    this.canStopCharges = store === 'google'
    this.returnsUnconfirmed = store === 'google'
  }

  readPurchase({ transactionId }: StorePurchaseRef): Promise<StorePurchase | null> {
    return this.answer(() => this.purchases.get(transactionId) ?? null)
  }

  readSubscription(subscriptionId: string): Promise<SubscriptionState> {
    return this.answer(() => {
      const subscription = this.subscriptions.get(subscriptionId)
      if (subscription === undefined) {
        throw new Error('unknown')
      }
      return subscription
    })
  }

  confirmDelivery({ transactionId }: StorePurchase): Promise<void> {
    return this.answer(() => {
      this.confirmed.push(transactionId)
    })
  }

  stopRenewal(subscriptionId: string): Promise<void> {
    return this.answer(() => {
      const subscription = this.subscriptions.get(subscriptionId)
      if (!this.canStopCharges || subscription === undefined) {
        throw new Error('cannot be stopped')
      }
      this.subscriptions.set(subscriptionId, { ...subscription, status: 'cancelled' })
    })
  }

  endSubscription(subscriptionId: string): Promise<void> {
    return this.stopRenewal(subscriptionId)
  }

  readNotification({ payload }: StoreNotification): Promise<StorePurchaseRef | null> {
    return this.answer(() => {
      if (payload === 'forged') {
        throw new InvalidPaymentEventError('not signed')
      }
      return JSON.parse(payload) as StorePurchaseRef | null
    })
  }

  private async answer<T>(read: () => T): Promise<T> {
    await Promise.resolve()
    if (this.isDown) {
      throw new Error('the store is down')
    }
    return read()
  }
}
