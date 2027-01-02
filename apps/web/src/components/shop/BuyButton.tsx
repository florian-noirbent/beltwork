import { Trans } from '@lingui/react/macro'
import type { ReactNode } from 'react'
import { isSameProduct, type ShopProduct } from '../../features/shop/shopModels'
import { useShop } from '../../features/shop/useShop'
import { stationButtonClassName } from '../styles'

type BuyButtonProps = {
  product: ShopProduct
  /** Called with the start of the purchase. */
  onBuy?: () => void
  children: ReactNode
}

/** A paid product that is still on its way cannot be bought a second time. */
export function BuyButton({ product, onBuy, children }: BuyButtonProps) {
  const { buy, purchase } = useShop()

  if (purchase?.isPaid && !purchase.isDelivered && isSameProduct(purchase.product, product)) {
    return (
      <p role="status" className="m-0 text-sm text-emerald-200">
        <Trans>Payment received. Your purchase is on its way.</Trans>
      </p>
    )
  }
  return (
    <button
      type="button"
      className={stationButtonClassName}
      onClick={() => {
        onBuy?.()
        buy(product)
      }}
    >
      {children}
    </button>
  )
}
