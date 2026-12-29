import type { SubscriptionProvider } from './payments.js'

/** `once` is a consumable product in both stores: the game keeps who bought what (ADR-0019). */
export type StoreBilling = 'once' | 'monthly'

/** Names a purchase to the store. What the store then answers is the only truth about it. */
export type StorePurchaseRef = {
  readonly billing: StoreBilling
  /** Apple's transaction id or Google's purchase token. */
  readonly transactionId: string
}

export type StorePurchase = {
  readonly billing: StoreBilling
  /** Stays the same for every renewal of a subscription, where it is the subscription's id. */
  readonly transactionId: string
  readonly storeProductId: string
  /**
   * - `pending`: the buyer still has to pay, and may never do it;
   * - `paid`: also a subscription that has ended since;
   * - `void`: cancelled or refunded.
   */
  readonly status: 'pending' | 'paid' | 'void'
  /** The id of the game's purchase that the app gave to the store, unchecked. */
  readonly orderToken: string | null
  /** The subscription that this one replaces or takes up again. */
  readonly previousTransactionId: string | null
  /** Paid with the store's test money. */
  readonly isTest: boolean
}

/** The in-app purchases of Apple or Google. Both charge the buyer themselves. */
export interface AppStoreProvider extends SubscriptionProvider {
  /**
   * Whether the store gives the money back for a purchase that is never confirmed. Google does,
   * after three days. Apple does not, and has no refund that a server can ask for.
   */
  readonly returnsUnconfirmed: boolean

  /** `null` for a purchase that the store does not know. */
  readPurchase(ref: StorePurchaseRef): Promise<StorePurchase | null>

  /** Tells the store that the player has it. Repeating it changes nothing. */
  confirmDelivery(purchase: StorePurchase): Promise<void>

  /**
   * The purchase that a notification is about: its state is always read from the store. `null` for a
   * notification that the game does not use. Throws `InvalidPaymentEventError` for one that the store
   * did not send.
   */
  readNotification(notification: StoreNotification): Promise<StorePurchaseRef | null>
}

export type StoreNotification = {
  /** Apple's `signedPayload`, or the `data` of Google's Pub/Sub message. */
  readonly payload: string
  readonly authorization: string | undefined
}
