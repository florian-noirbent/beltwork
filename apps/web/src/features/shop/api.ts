import {
  apiRoutes,
  type ShopCheckoutResponse,
  type ShopDeal,
  type ShopResponse,
  type ShopVip,
} from '@beltwork/contracts'
import { callRoute } from '../../api/contractClient'
import type { ShopProduct } from './shopModels'

export function fetchShop(): Promise<ShopResponse> {
  return callRoute(apiRoutes.shop.getShop)
}

/** Starts the time limit of the deal the first time. */
export function markDealShown(dealId: string): Promise<ShopDeal> {
  return callRoute(apiRoutes.shop.showDeal, { params: { dealId } })
}

export function openCheckout(product: ShopProduct): Promise<ShopCheckoutResponse> {
  return product.kind === 'vip'
    ? callRoute(apiRoutes.shop.createVipCheckout)
    : callRoute(apiRoutes.shop.createCheckout, { params: { dealId: product.deal.id } })
}

export function cancelVipRenewal(): Promise<ShopVip> {
  return callRoute(apiRoutes.shop.cancelVip)
}
