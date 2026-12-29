import type { AppStore, StorePurchaseResponse } from '@beltwork/contracts'
import { and, eq, inArray, isNull, ne } from 'drizzle-orm'
import type {
  StoreNotification,
  StorePurchase,
  StorePurchaseRef,
} from '../application/ports/app-stores.js'
import { purchases, vipSubscriptions } from '../db/schema.js'
import { ApiError } from '../errors/api-error.js'
import type { AppServices } from '../types/api.js'
import { closeOtherOrders, needsAccount } from './checkout.service.js'
import { askAppStore } from './payment-provider.js'
import { applyPurchaseState } from './purchase.service.js'
import { refreshVipSubscription, stopOlderSubscriptions } from './vip-subscription.service.js'

type Purchase = typeof purchases.$inferSelect

type SyncedPurchase = StorePurchaseResponse & { readonly playerId: string | null }

const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i

/**
 * The app reports a purchase it made or restored. The answer tells it whether to finish the
 * transaction in the store.
 */
export async function submitStorePurchaseForPlayer(
  services: AppServices,
  playerId: string,
  request: { store: AppStore; store_product_id: string; transaction_id: string },
): Promise<StorePurchaseResponse> {
  const { vip } = services.catalog.config.shop
  const synced = await syncStorePurchase(
    services,
    request.store,
    {
      billing: request.store_product_id === vip.store_product_id ? 'monthly' : 'once',
      transactionId: request.transaction_id,
    },
    playerId,
  )
  if (synced === null) {
    throw new ApiError('purchase_not_recognized')
  }
  if (synced.playerId !== playerId) {
    throw new ApiError('purchase_of_another_player')
  }
  return { status: synced.status }
}

/** The store sends a notification again until it is answered, so each one may arrive several times. */
export async function applyStoreNotification(
  services: AppServices,
  store: AppStore,
  notification: StoreNotification,
): Promise<void> {
  const ref = await askAppStore(services, store, (provider) =>
    provider.readNotification(notification),
  )
  if (ref !== null) {
    await syncStorePurchase(services, store, ref, null)
  }
}

/**
 * Brings a purchase to the state that its store tells now, whoever asked: the app, a notification of
 * a payment, a renewal or a refund. `null` for one that the game does not know, which it never
 * confirms to the store.
 */
async function syncStorePurchase(
  services: AppServices,
  store: AppStore,
  ref: StorePurchaseRef,
  /** Who reports it, and may take over the subscription of a deleted account. */
  claimantId: string | null,
): Promise<SyncedPurchase | null> {
  const { state, returnsUnconfirmed } = await askAppStore(services, store, async (provider) => ({
    state: await provider.readPurchase(ref),
    returnsUnconfirmed: provider.returnsUnconfirmed,
  }))
  if (state === null || (state.isTest && !services.env.STORE_TEST_PURCHASES)) {
    services.logger.warn(
      { store, billing: ref.billing, isTest: state?.isTest ?? null },
      'store_purchase_ignored',
    )
    return null
  }
  const purchase = await findPurchase(services, store, state, claimantId)
  if (purchase === null) {
    services.logger.error(
      { store, storeProductId: state.storeProductId, status: state.status },
      'store_purchase_without_order',
    )
    return null
  }
  const { playerId } = purchase

  if (state.status === 'void') {
    await voidPurchase(services, purchase)
    return { status: 'refused', playerId }
  }
  if (playerId !== null && purchase.paidAt === null) {
    // So that the player cannot also pay in Stripe's form, which may still be open.
    await closeOtherOrders(services, playerId, purchase.productId, store)
  }
  if (state.status === 'pending') {
    await holdPurchase(services, purchase)
    return { status: 'pending', playerId }
  }
  if (returnsUnconfirmed && (await isWorthReturning(services, purchase, state))) {
    services.logger.error({ store, purchaseId: purchase.id }, 'store_purchase_left_to_refund')
    return { status: 'refused', playerId }
  }

  const { transactionId } = state
  const isSubscription = state.billing === 'monthly'
  if (isSubscription && state.previousTransactionId !== null) {
    await refreshPrevious(services, store, state.previousTransactionId)
  }
  await applyPurchaseState(services, purchase.id, {
    status: 'paid',
    paymentId: isSubscription ? null : transactionId,
    subscriptionId: isSubscription ? transactionId : null,
  })
  if (isSubscription && playerId === null && returnsUnconfirmed) {
    // Paid after the player deleted their account: nobody gets it.
    return { status: 'delivered', playerId }
  }
  await askAppStore(services, store, (provider) => provider.confirmDelivery(state))
  if (isSubscription) {
    await stopOlderSubscriptions(services, transactionId)
  }
  return { status: 'delivered', playerId }
}

/**
 * The game's purchase behind one of the store. The app gave its id to the store, so the store's own
 * answer names it. `null` when it names none: the purchase was not made through the game.
 */
async function findPurchase(
  services: AppServices,
  store: AppStore,
  state: StorePurchase,
  claimantId: string | null,
): Promise<Purchase | null> {
  const isTransaction = and(
    eq(purchases.store, store),
    eq(purchases.storeTransactionId, state.transactionId),
  )
  const ordered = await findOrdered(services, store, state)
  let found: Purchase | null
  let source: Purchase | null
  if (state.billing === 'once') {
    ;[found = null] = await services.db.select().from(purchases).where(isTransaction)
    source = ordered
    if (found === null && ordered !== null) {
      ;[found = null] = await services.db
        .update(purchases)
        .set({ storeTransactionId: state.transactionId, isTest: state.isTest })
        .where(and(eq(purchases.id, ordered.id), isNull(purchases.storeTransactionId)))
        .returning()
    }
  } else {
    const known = await findPurchaseOfSubscription(services, state.transactionId)
    const isFree =
      ordered !== null &&
      (ordered.id === known?.id || !(await hasSubscription(services, ordered.id)))
    found = isFree ? ordered : known
    source =
      ordered ??
      (state.previousTransactionId === null
        ? null
        : await findPurchaseOfSubscription(services, state.previousTransactionId))
    if (found !== null && found.isTest !== state.isTest) {
      await services.db
        .update(purchases)
        .set({ isTest: state.isTest })
        .where(eq(purchases.id, found.id))
    }
  }
  if (found === null && source !== null) {
    found = await copyPurchase(services, source, state)
  }
  return found === null ? null : claimPurchase(services, found, state, claimantId)
}

async function findOrdered(
  services: Pick<AppServices, 'db' | 'catalog'>,
  store: AppStore,
  { billing, orderToken, storeProductId }: StorePurchase,
): Promise<Purchase | null> {
  if (orderToken === null || !UUID.test(orderToken)) {
    return null
  }
  const { vip, deals } = services.catalog.config.shop
  const product = (billing === 'monthly' ? [vip] : deals).find(
    (candidate) => candidate.store_product_id === storeProductId,
  )
  if (product === undefined) {
    return null
  }
  const [purchase = null] = await services.db
    .select()
    .from(purchases)
    .where(
      and(
        eq(purchases.id, orderToken),
        eq(purchases.store, store),
        eq(purchases.productId, product.id),
      ),
    )
  return purchase
}

async function findPurchaseOfSubscription(
  services: Pick<AppServices, 'db'>,
  subscriptionId: string,
): Promise<Purchase | null> {
  const [row] = await services.db
    .select({ purchase: purchases })
    .from(vipSubscriptions)
    .innerJoin(purchases, eq(purchases.id, vipSubscriptions.purchaseId))
    .where(eq(vipSubscriptions.subscriptionId, subscriptionId))
  return row?.purchase ?? null
}

async function hasSubscription(
  services: Pick<AppServices, 'db'>,
  purchaseId: string,
): Promise<boolean> {
  const rows = await services.db
    .select({ id: vipSubscriptions.id })
    .from(vipSubscriptions)
    .where(eq(vipSubscriptions.purchaseId, purchaseId))
  return rows.length > 0
}

/**
 * A second payment for one order, such as a subscription that the player took up again in the pages of
 * Google Play. It starts as `failed`, since it was never open in the game, and becomes `paid`.
 */
async function copyPurchase(
  services: Pick<AppServices, 'db' | 'clock'>,
  source: Purchase,
  { transactionId, isTest }: StorePurchase,
): Promise<Purchase | null> {
  const { store, playerId, productId, productName, credits, resources } = source
  const now = services.clock.now()
  await services.db
    .insert(purchases)
    .values({
      store,
      playerId,
      productId,
      productName,
      credits,
      resources,
      amountCents: source.amountCents,
      currency: source.currency,
      status: 'failed',
      storeTransactionId: transactionId,
      isTest,
      createdAt: now,
      expiresAt: now,
    })
    .onConflictDoNothing()
  const [copy = null] = await services.db
    .select()
    .from(purchases)
    .where(and(eq(purchases.store, store), eq(purchases.storeTransactionId, transactionId)))
  return copy
}

/**
 * Apple goes on charging a subscription after the player deleted their account, so whoever still has
 * it on their phone may use it on their new account.
 */
async function claimPurchase(
  services: Pick<AppServices, 'db'>,
  purchase: Purchase,
  { billing }: StorePurchase,
  claimantId: string | null,
): Promise<Purchase> {
  if (
    purchase.playerId !== null ||
    claimantId === null ||
    billing !== 'monthly' ||
    (await needsAccount(services, claimantId))
  ) {
    return purchase
  }
  const [claimed = purchase] = await services.db
    .update(purchases)
    .set({ playerId: claimantId })
    .where(and(eq(purchases.id, purchase.id), isNull(purchases.playerId)))
    .returning()
  return claimed
}

/** The player keeps what was delivered, and cannot buy a refunded deal again. */
async function voidPurchase(services: AppServices, { id, paidAt }: Purchase): Promise<void> {
  await services.db
    .update(purchases)
    .set({ status: paidAt === null ? 'failed' : 'refunded' })
    .where(
      and(
        eq(purchases.id, id),
        paidAt === null
          ? inArray(purchases.status, ['open', 'processing'])
          : eq(purchases.status, 'paid'),
      ),
    )
  services.logger.info({ purchaseId: id, wasDelivered: paidAt !== null }, 'store_purchase_void')
}

/**
 * Also an order that a newer one had replaced: the buyer may pay it any day now, so it takes the place
 * of the newer one again.
 */
async function holdPurchase(
  services: Pick<AppServices, 'db'>,
  { id, playerId, productId }: Purchase,
): Promise<void> {
  await services.db.transaction(async (tx) => {
    if (playerId !== null) {
      await tx
        .update(purchases)
        .set({ status: 'failed' })
        .where(
          and(
            eq(purchases.playerId, playerId),
            eq(purchases.productId, productId),
            ne(purchases.id, id),
            ne(purchases.store, 'web'),
            eq(purchases.status, 'open'),
          ),
        )
      const [processing] = await tx
        .select({ id: purchases.id })
        .from(purchases)
        .where(
          and(
            eq(purchases.playerId, playerId),
            eq(purchases.productId, productId),
            ne(purchases.id, id),
            eq(purchases.status, 'processing'),
          ),
        )
      if (processing !== undefined) {
        // Another payment is already awaited. This one still counts once it is made.
        return
      }
    }
    await tx
      .update(purchases)
      .set({ status: 'processing' })
      .where(and(eq(purchases.id, id), inArray(purchases.status, ['open', 'failed'])))
  })
}

/**
 * Whether a paid deal that was not delivered yet is better left alone, for a store that then gives the
 * money back: the player already has the deal or is paying it elsewhere, or has deleted their account.
 */
async function isWorthReturning(
  services: Pick<AppServices, 'db'>,
  { id, playerId, productId, paidAt }: Purchase,
  { billing }: StorePurchase,
): Promise<boolean> {
  if (billing !== 'once' || paidAt !== null) {
    return false
  }
  if (playerId === null) {
    return true
  }
  const others = await services.db
    .select({ id: purchases.id })
    .from(purchases)
    .where(
      and(
        eq(purchases.playerId, playerId),
        eq(purchases.productId, productId),
        ne(purchases.id, id),
        inArray(purchases.status, ['processing', 'paid', 'refunded']),
      ),
    )
  return others.length > 0
}

async function refreshPrevious(
  services: AppServices,
  store: AppStore,
  subscriptionId: string,
): Promise<void> {
  if ((await findPurchaseOfSubscription(services, subscriptionId)) !== null) {
    await refreshVipSubscription(services, { store, subscriptionId })
  }
}
