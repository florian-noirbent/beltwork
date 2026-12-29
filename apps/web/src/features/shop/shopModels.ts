import type { DailyGift, ShopDeal, ShopResponse, ShopVip } from '@beltwork/contracts'

/** What the player buys, as it was offered: a bought deal leaves the store. */
export type ShopProduct = { kind: 'deal'; deal: ShopDeal } | { kind: 'vip'; vip: ShopVip }

export function productName(product: ShopProduct): string {
  return product.kind === 'vip' ? product.vip.name : product.deal.name
}

export function isSameProduct(a: ShopProduct, b: ShopProduct): boolean {
  return a.kind === 'deal' && b.kind === 'deal' ? a.deal.id === b.deal.id : a.kind === b.kind
}

/** Whether the store shows that a paid product has reached the player. */
export function isDelivered(product: ShopProduct, shop: ShopResponse): boolean {
  return product.kind === 'vip'
    ? shop.vip !== null && shop.vip.status !== 'none'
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

export const DAILY_GIFT_IMAGE_PATH = `${STORE_IMAGE_ROOT}/daily_gift.webp`

export const VIP_IMAGE_PATH = `${STORE_IMAGE_ROOT}/vip.webp`

/** `$3.00` */
export function formatPrice(cents: number, currency: string): string {
  const format = new Intl.NumberFormat('en-US', { style: 'currency', currency })
  return format.format(cents / 10 ** (format.resolvedOptions().maximumFractionDigits ?? 2))
}
