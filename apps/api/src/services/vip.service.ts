import type {
  Language,
  AppStore,
  ShopCheckoutResponse,
  ShopStore,
  ShopVip,
  StoreOrderResponse,
} from '@beltwork/contracts'
import { and, eq } from 'drizzle-orm'
import type { Database, Tx } from '../db/client.js'
import { purchases } from '../db/schema.js'
import { ApiError } from '../errors/api-error.js'
import type { AppServices } from '../types/api.js'
import { needsAccount, openCheckout, openStoreOrder } from './checkout.service.js'
import { askProvider, isShopOpen } from './payment-provider.js'
import {
  readVipSubscriptions,
  refreshVipSubscription,
  vipEnd,
  type VipSubscription,
} from './vip-subscription.service.js'

/** `null` when the store is off and the player has no subscription. It reads only what is stored. */
export async function readShopVip(
  services: AppServices,
  playerId: string,
  store: ShopStore,
): Promise<ShopVip | null> {
  const vip = await readVip(services, playerId)
  return isShopOpen(services, store) || vip.status !== 'none' ? vip : null
}

/**
 * A subscription that no longer gives VIP, because its payment failed, ends when the player
 * subscribes again, so only the new one is charged.
 */
export async function createVipCheckoutForPlayer(
  services: AppServices,
  playerId: string,
  immediateDelivery: boolean,
  language: Language,
): Promise<ShopCheckoutResponse> {
  return openCheckout(services, {
    ...(await prepareVipPurchase(services, playerId, 'web')),
    billing: 'monthly',
    immediateDelivery,
    language,
  })
}

export async function createVipStoreOrderForPlayer(
  services: AppServices,
  playerId: string,
  store: AppStore,
): Promise<StoreOrderResponse> {
  const request = await prepareVipPurchase(services, playerId, store)
  return {
    order_token: await openStoreOrder(services, {
      ...request,
      store,
      immediateDelivery: false,
      language: null,
    }),
    store_product_id: services.catalog.config.shop.vip.store_product_id,
  }
}

async function prepareVipPurchase(services: AppServices, playerId: string, store: ShopStore) {
  if (!isShopOpen(services, store)) {
    throw new ApiError('deal_not_available')
  }
  if (await needsAccount(services, playerId)) {
    throw new ApiError('account_required')
  }
  await refreshLapsedSubscriptions(services, playerId)
  await assertNotSubscribed(services, services.db, playerId)
  await endUnpaidSubscriptions(services, playerId)

  const { vip } = services.catalog.config.shop
  return {
    playerId,
    product: {
      productId: vip.id,
      productName: vip.name,
      amountCents: vip.price_cents,
      currency: vip.currency,
      credits: 0,
      resources: [],
    },
    assertSellable: (tx: Tx) => assertNotSubscribed(services, tx, playerId),
  }
}

/** Also while the store is off. Without paid time left, the subscription ends at once. */
export async function cancelVipForPlayer(
  services: AppServices,
  playerId: string,
): Promise<ShopVip> {
  const subscription = await findRenewing(services, playerId)
  if (subscription !== undefined) {
    if (subscription.store !== 'web') {
      throw new ApiError('vip_managed_by_store')
    }
    const { subscriptionId } = subscription
    await refreshVipSubscription(services, subscription)
    const renewing = await findRenewing(services, playerId)
    if (renewing?.subscriptionId === subscriptionId) {
      const hasPaidTime = renewing.paidUntil !== null && renewing.paidUntil > services.clock.now()
      await askProvider(services, (payments) =>
        hasPaidTime
          ? payments.stopRenewal(subscriptionId)
          : payments.endSubscription(subscriptionId),
      )
      await refreshVipSubscription(services, subscription)
    }
  }
  const vip = await readVip(services, playerId)
  if (vip.status === 'none' && subscription === undefined) {
    throw new ApiError('vip_not_active')
  }
  return vip
}

function isRenewing({ status }: VipSubscription): boolean {
  return status === 'active' || status === 'past_due'
}

async function findRenewing(
  services: Pick<AppServices, 'db'>,
  playerId: string,
): Promise<VipSubscription | undefined> {
  return (await readVipSubscriptions(services.db, playerId)).find(isRenewing)
}

function givesVip(services: AppServices, subscription: VipSubscription): boolean {
  const end = vipEnd(services, subscription)
  return end !== null && end > services.clock.now().getTime()
}

/**
 * Apple or Google still tries to charge it, and the player pays it there. Another subscription could
 * then be charged next to it.
 */
function isUnpaidInAppStore({ status, store }: VipSubscription): boolean {
  return status === 'past_due' && store !== 'web'
}

async function assertNotSubscribed(
  services: AppServices,
  db: Database | Tx,
  playerId: string,
): Promise<void> {
  const subscriptions = await readVipSubscriptions(db, playerId)
  const [processing] = await db
    .select({ id: purchases.id })
    .from(purchases)
    .where(
      and(
        eq(purchases.playerId, playerId),
        eq(purchases.productId, services.catalog.config.shop.vip.id),
        eq(purchases.status, 'processing'),
      ),
    )
  if (
    processing !== undefined ||
    subscriptions.some((row) => givesVip(services, row) || isUnpaidInAppStore(row))
  ) {
    throw new ApiError('vip_already_active')
  }
}

async function findLapsed(services: AppServices, playerId: string): Promise<VipSubscription[]> {
  return (await readVipSubscriptions(services.db, playerId)).filter(
    (row) => row.status !== 'ended' && !givesVip(services, row),
  )
}

/** Its payment may have succeeded since, or its end may have come without an event. */
async function refreshLapsedSubscriptions(services: AppServices, playerId: string): Promise<void> {
  for (const subscription of await findLapsed(services, playerId)) {
    await refreshVipSubscription(services, subscription)
  }
}

async function endUnpaidSubscriptions(services: AppServices, playerId: string): Promise<void> {
  for (const subscription of await findLapsed(services, playerId)) {
    if (subscription.store === 'web') {
      await askProvider(services, (payments) =>
        payments.endSubscription(subscription.subscriptionId),
      )
      await refreshVipSubscription(services, subscription)
    }
  }
}

function vipStatus({ status }: VipSubscription): ShopVip['status'] {
  switch (status) {
    case 'active':
      return 'active'
    case 'past_due':
      return 'payment_failed'
    default:
      return 'cancelled'
  }
}

async function readVip(services: AppServices, playerId: string): Promise<ShopVip> {
  const { vip } = services.catalog.config.shop
  const product = {
    store_product_id: vip.store_product_id,
    name: vip.name,
    perks: [...vip.perks],
    price_cents: vip.price_cents,
    currency: vip.currency,
  }
  const subscriptions = await readVipSubscriptions(services.db, playerId)
  const subscription =
    subscriptions.find(isRenewing) ?? subscriptions.find((row) => givesVip(services, row))
  if (subscription === undefined) {
    return { ...product, status: 'none', store: null, paid_until: null }
  }
  return {
    ...product,
    status: vipStatus(subscription),
    store: subscription.store,
    paid_until: subscription.paidUntil?.toISOString() ?? null,
  }
}
