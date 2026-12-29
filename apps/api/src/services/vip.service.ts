import type { ShopCheckoutResponse, ShopVip } from '@beltwork/contracts'
import { and, eq } from 'drizzle-orm'
import type { Database, Tx } from '../db/client.js'
import { purchases } from '../db/schema.js'
import { ApiError } from '../errors/api-error.js'
import type { AppServices } from '../types/api.js'
import { needsAccount, openCheckout } from './checkout.service.js'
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
): Promise<ShopVip | null> {
  const vip = await readVip(services, playerId)
  return isShopOpen(services) || vip.status !== 'none' ? vip : null
}

/**
 * A subscription that no longer gives VIP, because its payment failed, ends when the player
 * subscribes again, so only the new one is charged.
 */
export async function createVipCheckoutForPlayer(
  services: AppServices,
  playerId: string,
  immediateDelivery: boolean,
): Promise<ShopCheckoutResponse> {
  if (!isShopOpen(services)) {
    throw new ApiError('deal_not_available')
  }
  if (await needsAccount(services, playerId)) {
    throw new ApiError('account_required')
  }
  await assertNotSubscribed(services, services.db, playerId)
  await endUnpaidSubscriptions(services, playerId)

  const { vip } = services.catalog.config.shop
  return openCheckout(services, {
    playerId,
    billing: 'monthly',
    product: {
      productId: vip.id,
      productName: vip.name,
      amountCents: vip.price_cents,
      currency: vip.currency,
      credits: 0,
      resources: [],
    },
    immediateDelivery,
    assertSellable: (tx) => assertNotSubscribed(services, tx, playerId),
  })
}

/** Also while the store is off. Without paid time left, the subscription ends at once. */
export async function cancelVipForPlayer(
  services: AppServices,
  playerId: string,
): Promise<ShopVip> {
  const subscription = await findRenewing(services, playerId)
  if (subscription !== undefined) {
    const { subscriptionId } = subscription
    await refreshVipSubscription(services, subscriptionId)
    const renewing = await findRenewing(services, playerId)
    if (renewing?.subscriptionId === subscriptionId) {
      const hasPaidTime = renewing.paidUntil !== null && renewing.paidUntil > services.clock.now()
      await askProvider(services, (payments) =>
        hasPaidTime
          ? payments.stopRenewal(subscriptionId)
          : payments.endSubscription(subscriptionId),
      )
      await refreshVipSubscription(services, subscriptionId)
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
  if (processing !== undefined || subscriptions.some((row) => givesVip(services, row))) {
    throw new ApiError('vip_already_active')
  }
}

async function endUnpaidSubscriptions(services: AppServices, playerId: string): Promise<void> {
  const findUnpaid = async () =>
    (await readVipSubscriptions(services.db, playerId)).filter(
      (row) => row.status !== 'ended' && !givesVip(services, row),
    )
  for (const { subscriptionId } of await findUnpaid()) {
    // Its payment may have succeeded since.
    await refreshVipSubscription(services, subscriptionId)
  }
  for (const { subscriptionId } of await findUnpaid()) {
    await askProvider(services, (payments) => payments.endSubscription(subscriptionId))
    await refreshVipSubscription(services, subscriptionId)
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
    name: vip.name,
    perks: [...vip.perks],
    price_cents: vip.price_cents,
    currency: vip.currency,
  }
  const subscriptions = await readVipSubscriptions(services.db, playerId)
  const subscription =
    subscriptions.find(isRenewing) ?? subscriptions.find((row) => givesVip(services, row))
  if (subscription === undefined) {
    return { ...product, status: 'none', paid_until: null }
  }
  return {
    ...product,
    status: vipStatus(subscription),
    paid_until: subscription.paidUntil?.toISOString() ?? null,
  }
}
