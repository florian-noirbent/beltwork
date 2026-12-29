import { isNativeApp } from '../../native/nativeApp'
import { formatPrice, storeProductId, type ShopProduct } from './shopModels'
import { useShop } from './useShop'

/** `null` in a phone app whose store has not told it: nothing is sold without its price. */
export function useProductPrice(product: ShopProduct): string | null {
  const { storePrices } = useShop()
  if (isNativeApp()) {
    return storePrices?.[storeProductId(product)] ?? null
  }
  const { price_cents, currency } = product.kind === 'vip' ? product.vip : product.deal
  return formatPrice(price_cents, currency)
}
