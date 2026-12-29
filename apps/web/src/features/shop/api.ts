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
import type { ShopProduct } from './shopModels'

export function fetchShop(): Promise<ShopResponse> {
  return callRoute(apiRoutes.shop.getShop, { query: { store: 'web' } })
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
