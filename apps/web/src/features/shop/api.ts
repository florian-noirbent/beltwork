import {
  apiRoutes,
  type DailyGift,
  type ShopCheckoutRequest,
  type ShopCheckoutResponse,
  type ShopDeal,
  type ShopResponse,
  type ShopVip,
} from '@beltwork/contracts'
import { callRoute } from '../../api/contractClient'
import { isNativeApp } from '../../native/nativeApp'
import type { ShopProduct } from './shopModels'

/**
 * The apps sell nothing yet: both stores refuse the payment form of the web. A player still gets the
 * daily gift there, and reaches the subscription they have.
 */
export async function fetchShop(): Promise<ShopResponse> {
  const shop = await callRoute(apiRoutes.shop.getShop, { query: { store: 'web' } })
  if (!isNativeApp()) {
    return shop
  }
  return { ...shop, enabled: false, deals: [], vip: shop.vip?.status === 'none' ? null : shop.vip }
}

export function claimDailyGift(): Promise<DailyGift> {
  return callRoute(apiRoutes.shop.claimGift)
}

/** Starts the time limit of the deal the first time. */
export function markDealShown(dealId: string): Promise<ShopDeal> {
  return callRoute(apiRoutes.shop.showDeal, { params: { dealId } })
}

/**
 * Opens a checkout, or answers the one that is still open. With `immediate_delivery`, it records that
 * the buyer has just asked for the delivery right away, in `DeliveryConsent`.
 */
export function openCheckout(
  product: ShopProduct,
  body: ShopCheckoutRequest = { immediate_delivery: false },
): Promise<ShopCheckoutResponse> {
  return product.kind === 'vip'
    ? callRoute(apiRoutes.shop.createVipCheckout, { body })
    : callRoute(apiRoutes.shop.createCheckout, { params: { dealId: product.deal.id }, body })
}

export function cancelVipRenewal(): Promise<ShopVip> {
  return callRoute(apiRoutes.shop.cancelVip)
}
