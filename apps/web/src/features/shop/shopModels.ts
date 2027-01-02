import { t } from '@lingui/core/macro'
import type {
  AppStore,
  DailyGift,
  ShopDeal,
  ShopResponse,
  ShopStore,
  ShopVip,
} from '@beltwork/contracts'
import { numberFormat } from '../../i18n/format'

/** What the player buys, as it was offered: a bought deal leaves the store. */
export type ShopProduct = { kind: 'deal'; deal: ShopDeal } | { kind: 'vip'; vip: ShopVip }

export function productName(product: ShopProduct): string {
  return product.kind === 'vip' ? product.vip.name : product.deal.name
}

export function storeProductId(product: ShopProduct): string {
  return product.kind === 'vip' ? product.vip.store_product_id : product.deal.store_product_id
}

export function isSameProduct(a: ShopProduct, b: ShopProduct): boolean {
  return a.kind === 'deal' && b.kind === 'deal' ? a.deal.id === b.deal.id : a.kind === b.kind
}

/** Whether the store shows that a paid product has reached the player. */
export function isDelivered(product: ShopProduct, shop: ShopResponse): boolean {
  return product.kind === 'vip'
    ? shop.vip?.status === 'active'
    : !shop.deals.some((deal) => deal.id === product.deal.id)
}

/** While nothing is sold, a player still reaches their daily gift and their subscription. */
export function isStoreShown(shop: ShopResponse | null): boolean {
  return shop !== null && (shop.enabled || shop.vip !== null || shop.daily_gift !== null)
}

/** Unlocked and not taken since the last reset. */
export function isGiftReady(gift: DailyGift | null | undefined): boolean {
  return gift != null && gift.received === null
}

export const STORE_PATH = '/store'

const STORE_IMAGE_ROOT = '/assets/store'

export function dealImagePath(deal: ShopDeal): string {
  return `${STORE_IMAGE_ROOT}/${deal.id}.webp`
}

export function productImagePath(product: ShopProduct): string {
  return product.kind === 'vip' ? VIP_IMAGE_PATH : dealImagePath(product.deal)
}

/** Paid for, also when it will not renew. */
export function hasVip(shop: ShopResponse | null): boolean {
  const status = shop?.vip?.status
  return status === 'active' || status === 'cancelled'
}

/** The same pod as in the open picture. */
export const CLOSED_GIFT_IMAGE_PATH = `${STORE_IMAGE_ROOT}/daily_gift_closed.webp`

export const DAILY_GIFT_IMAGE_PATH = `${STORE_IMAGE_ROOT}/daily_gift.webp`

export const VIP_IMAGE_PATH = `${STORE_IMAGE_ROOT}/vip.webp`

export function isAppStore(store: ShopStore | null): store is AppStore {
  return store === 'apple' || store === 'google'
}

export const APP_STORE_NAMES: Record<AppStore, string> = {
  apple: t`the App Store`,
  google: t`Google Play`,
}

/** Where a buyer sees and cancels their subscriptions. A phone opens them in the app of its store. */
export const STORE_SUBSCRIPTIONS_URLS: Record<AppStore, string> = {
  apple: 'https://apps.apple.com/account/subscriptions',
  google: 'https://play.google.com/store/account/subscriptions',
}

/** `$3.00` */
export function formatPrice(cents: number, currency: string): string {
  const format = numberFormat({ style: 'currency', currency })
  return format.format(cents / 10 ** (format.resolvedOptions().maximumFractionDigits ?? 2))
}
