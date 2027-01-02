import { t } from '@lingui/core/macro'
import { Trans } from '@lingui/react/macro'
import { useRef, useState } from 'react'
import { useCatalog } from '../../features/catalog/useCatalog'
import { flyContents } from '../../features/effects/gainFlight'
import { productImagePath, productName, type ShopProduct } from '../../features/shop/shopModels'
import { useShop } from '../../features/shop/useShop'
import { useIsPageVisible } from '../../hooks/useIsPageVisible'
import { BigMoment } from '../effects/BigMoment'
import { stationButtonClassName } from '../styles'
import { DealContents } from './DealContents'
import { VipPerks } from './VipPerks'

/** The contents come once the title could be read. */
const CONTENTS_AFTER_MS = 650

/**
 * Celebrates a purchase that reached the player, whether they waited for it, closed the payment form
 * or paid long before. It waits until they look at the page.
 */
export function PurchaseCelebration() {
  const { deliveredProduct, closeDelivery } = useShop()
  const isPageVisible = useIsPageVisible()
  const [shownProduct, setShownProduct] = useState<ShopProduct | null>(null)

  if (deliveredProduct === null) {
    return null
  }
  if (shownProduct !== deliveredProduct) {
    if (!isPageVisible) {
      return null
    }
    setShownProduct(deliveredProduct)
  }
  return (
    <Celebration
      key={productName(deliveredProduct)}
      product={deliveredProduct}
      onClose={closeDelivery}
    />
  )
}

function Celebration({ product, onClose }: { product: ShopProduct; onClose: () => void }) {
  const { resources } = useCatalog()
  const contentsRef = useRef<HTMLUListElement>(null)

  // What was bought flies to the top bar when the scene closes.
  const close = () => {
    if (product.kind === 'deal' && contentsRef.current !== null) {
      flyContents(contentsRef.current, product.deal, resources.iconPath)
    }
    onClose()
  }
  const isVip = product.kind === 'vip'
  const name = productName(product)
  return (
    <BigMoment
      eyebrow={t`Thank you, commander`}
      title={isVip ? t`${name} is active` : t`${name} received`}
      moment={isVip ? 'vip.started' : 'purchase.delivered'}
      onClose={close}
      isPictureWide
      picture={
        <img
          src={productImagePath(product)}
          alt=""
          className="h-40 w-72 rounded-2xl border border-amber-300/60 object-cover shadow-[0_0_60px_rgb(242_182_94/0.45)]"
        />
      }
    >
      <p className="relative m-0 animate-rise-in text-sm text-slate-200 [animation-delay:300ms]">
        {isVip
          ? t`Thank you for supporting the game.`
          : t`It is in your station. Thank you for supporting the game.`}
      </p>
      <div className="relative min-w-60 rounded-2xl border border-amber-300/25 bg-slate-950/60 px-5 py-4 text-left">
        {isVip ? (
          <VipPerks vip={product.vip} revealAfterMs={CONTENTS_AFTER_MS} />
        ) : (
          <DealContents
            deal={product.deal}
            revealAfterMs={CONTENTS_AFTER_MS}
            countsUp
            listRef={contentsRef}
          />
        )}
      </div>
      <button
        type="button"
        onClick={close}
        className={`${stationButtonClassName} relative min-w-40`}
      >
        <Trans>Back to the game</Trans>
      </button>
    </BigMoment>
  )
}
