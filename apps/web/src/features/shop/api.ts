import {
  apiRoutes,
  type AppStore,
  type DailyGift,
  type ShopCheckoutRequest,
  type ShopCheckoutResponse,
  type ShopDeal,
  type ShopResponse,
  type ShopStore,
  type ShopVip,
  type StoreOrderResponse,
  type StorePurchaseResponse,
} from '@beltwork/contracts'
import { callRoute } from '../../api/contractClient'
import { gameText } from '../../i18n/gameText'
import type { AppStorePurchase } from '../../native/appStore'
import { isNativeApp } from '../../native/nativeApp'
import type { ShopProduct } from './shopModels'

/** A phone app sells through the store of the phone only (ADR-0019). */
async function readShopStore(): Promise<ShopStore> {
  return isNativeApp() ? (await import('../../native/appStore')).appStore : 'web'
}

export async function fetchShop(): Promise<ShopResponse> {
  const shop = await callRoute(apiRoutes.shop.getShop, { query: { store: await readShopStore() } })
  return {
    ...shop,
    deals: shop.deals.map(dealInPageLanguage),
    vip: shop.vip && vipInPageLanguage(shop.vip),
  }
}

function dealInPageLanguage(deal: ShopDeal): ShopDeal {
  return { ...deal, name: gameText(deal.name), description: gameText(deal.description) }
}

function vipInPageLanguage(vip: ShopVip): ShopVip {
  return { ...vip, name: gameText(vip.name), perks: vip.perks.map(gameText) }
}

export function claimDailyGift(): Promise<DailyGift> {
  return callRoute(apiRoutes.shop.claimGift)
}

/** Starts the time limit of the deal the first time. */
export async function markDealShown(dealId: string): Promise<ShopDeal> {
  return dealInPageLanguage(await callRoute(apiRoutes.shop.showDeal, { params: { dealId } }))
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

/** Before the player pays in the store of a phone app. */
export function openStoreOrder(product: ShopProduct, store: AppStore): Promise<StoreOrderResponse> {
  const body = { store }
  return product.kind === 'vip'
    ? callRoute(apiRoutes.shop.createVipStoreOrder, { body })
    : callRoute(apiRoutes.shop.createStoreOrder, { params: { dealId: product.deal.id }, body })
}

/** The API checks the purchase with the store and delivers it. */
export function submitStorePurchase(
  store: AppStore,
  { storeProductId, transactionId }: AppStorePurchase,
): Promise<StorePurchaseResponse> {
  return callRoute(apiRoutes.shop.submitStorePurchase, {
    body: { store, store_product_id: storeProductId, transaction_id: transactionId },
  })
}

export async function cancelVipRenewal(): Promise<ShopVip> {
  return vipInPageLanguage(await callRoute(apiRoutes.shop.cancelVip))
}
