import type { AppStore } from '@beltwork/contracts'
import { Capacitor } from '@capacitor/core'
import {
  NativePurchases,
  PURCHASE_TYPE,
  type Product,
  type Transaction,
} from '@capgo/native-purchases'

/** The store that sells in this app (ADR-0019). Nothing here gives or confirms anything: the API does. */
export const appStore: AppStore = Capacitor.getPlatform() === 'ios' ? 'apple' : 'google'

export type AppStoreProducts = {
  readonly subscriptionId: string
  readonly dealIds: readonly string[]
}

/** A payment that the API is to check. */
export type AppStorePurchase = {
  readonly storeProductId: string
  readonly transactionId: string
  /** Apple shows it again at each start until the app finishes it. */
  readonly isUnfinished: boolean
}

function productIdOf(product: Product): string {
  // Google names a subscription's plan in `identifier`, and the product in `planIdentifier`.
  return product.planIdentifier || product.identifier
}

let lastRead: Promise<unknown> = Promise.resolve()

/** One at a time: on Android each read of the plugin closes the connection of the one before. */
function readInTurn<T>(read: () => Promise<T>): Promise<T> {
  const next = lastRead.then(read, read)
  lastRead = next
  return next
}

/** Rejects or leaves out what the store does not sell. */
async function readProducts(ids: readonly string[], productType: PURCHASE_TYPE) {
  if (ids.length === 0) {
    return []
  }
  const options = { productIdentifiers: [...ids], productType }
  return (await readInTurn(() => NativePurchases.getProducts(options))).products
}

/** The local price of each product by its id, without those that the store cannot tell. */
export async function fetchStorePrices({
  subscriptionId,
  dealIds,
}: AppStoreProducts): Promise<Record<string, string>> {
  const answers = await Promise.allSettled([
    readProducts([subscriptionId], PURCHASE_TYPE.SUBS),
    readProducts(dealIds, PURCHASE_TYPE.INAPP),
  ])
  const prices: Record<string, string> = {}
  for (const answer of answers) {
    if (answer.status === 'rejected') {
      console.error('the prices could not be read', answer.reason)
      continue
    }
    for (const product of answer.value) {
      // Of the first plan of a subscription, which `buyFromStore` buys.
      prices[productIdOf(product)] ??= product.priceString
    }
  }
  return prices
}

function toPurchase(
  { productIdentifier, transactionId }: Transaction,
  isUnfinished: boolean,
): AppStorePurchase {
  return { storeProductId: productIdentifier, transactionId, isUnfinished }
}

/** Google gives a code, and Apple's side of the plugin only a message. */
function isRefusal(error: unknown, code: string, message?: string): boolean {
  const refusal = error as { code?: unknown; message?: unknown } | null
  return refusal?.code === code || (message !== undefined && refusal?.message === message)
}

/**
 * Opens the payment sheet of the store. `pending` is a payment that somebody still has to make or to
 * approve, and `owned` one that this store account has made before. Rejects when the store could not
 * sell.
 */
export async function buyFromStore(
  storeProductId: string,
  isSubscription: boolean,
  orderToken: string,
): Promise<AppStorePurchase | 'cancelled' | 'pending' | 'owned'> {
  const productType = isSubscription ? PURCHASE_TYPE.SUBS : PURCHASE_TYPE.INAPP
  // Google sells a plan of a subscription.
  const [plan] =
    isSubscription && appStore === 'google' ? await readProducts([storeProductId], productType) : []
  // The payment closes the connection of a read that runs, whose answer then never comes. A read that
  // starts under the payment sheet leaves the connection alone.
  let read: Promise<unknown>
  do {
    read = lastRead
    await read.catch(() => undefined)
  } while (read !== lastRead)
  try {
    const transaction = await NativePurchases.purchaseProduct({
      productIdentifier: storeProductId,
      productType,
      planIdentifier: plan?.identifier,
      appAccountToken: orderToken,
      autoAcknowledgePurchases: false,
    })
    return toPurchase(transaction, true)
  } catch (error) {
    if (isRefusal(error, 'USER_CANCELED', 'User cancelled')) {
      return 'cancelled'
    }
    if (isRefusal(error, 'PURCHASE_PENDING', 'Transaction pending')) {
      return 'pending'
    }
    if (isRefusal(error, 'ITEM_ALREADY_OWNED')) {
      return 'owned'
    }
    throw error
  }
}

/** Everything the store account of the phone has paid and that is not used up. */
export async function readStorePurchases(): Promise<AppStorePurchase[]> {
  if (appStore === 'google') {
    return (await readInTurn(() => NativePurchases.getPurchases())).purchases.map((row) =>
      toPurchase(row, false),
    )
  }
  const [unfinished, current] = await Promise.all([
    NativePurchases.getUnfinishedTransactions(),
    NativePurchases.getPurchases({ onlyCurrentEntitlements: true }),
  ])
  const unfinishedIds = new Set(unfinished.transactions.map((row) => row.transactionId))
  return [
    ...unfinished.transactions.map((row) => toPurchase(row, true)),
    ...current.purchases
      .filter((row) => !unfinishedIds.has(row.transactionId))
      .map((row) => toPurchase(row, false)),
  ]
}

/** Asks Apple for the purchases of the account again, for which the buyer may have to sign in. */
export async function reloadStorePurchases(): Promise<void> {
  if (appStore === 'apple') {
    await NativePurchases.restorePurchases()
  }
}

/** Once the API has dealt with it. The API itself confirms a purchase to Google. */
export async function finishStorePurchase({ transactionId }: AppStorePurchase): Promise<void> {
  if (appStore === 'apple') {
    await NativePurchases.finishTransaction({ transactionId })
  }
}

/** Payments made outside the app, or approved later. Answers how to stop. */
export function watchStorePurchases(onPurchase: (purchase: AppStorePurchase) => void): () => void {
  const listener = NativePurchases.addListener('transactionUpdated', (transaction) =>
    onPurchase(toPurchase(transaction, true)),
  )
  return () => {
    void listener.then((handle) => handle.remove())
  }
}
