import type { ShopResponse } from '@beltwork/contracts'
import { useEffect, useRef, useState } from 'react'
import { isNativeApp } from '../../native/nativeApp'

export type StorePrices = Readonly<Record<string, string>>

/**
 * The prices that the store of a phone app asks, by product. `null` on the web and until the store has
 * answered. Each load of the shop asks again for a price that is missing.
 */
export function useStorePrices(shop: ShopResponse | null): StorePrices | null {
  const [prices, setPrices] = useState<StorePrices | null>(null)
  const pricesRef = useRef(prices)

  useEffect(() => {
    if (!isNativeApp() || shop === null || !shop.enabled || shop.vip === null) {
      return
    }
    const products = {
      subscriptionId: shop.vip.store_product_id,
      dealIds: shop.deals.map((deal) => deal.store_product_id),
    }
    const ids = [products.subscriptionId, ...products.dealIds]
    const known = pricesRef.current
    if (known !== null && ids.every((id) => id in known)) {
      return
    }
    let isCancelled = false
    import('../../native/appStore')
      .then(({ fetchStorePrices }) => fetchStorePrices(products))
      .then(
        (next) => {
          if (!isCancelled) {
            pricesRef.current = { ...pricesRef.current, ...next }
            setPrices(pricesRef.current)
          }
        },
        (error: unknown) => console.error('the prices could not be read', error),
      )
    return () => {
      isCancelled = true
    }
  }, [shop])

  return prices
}
