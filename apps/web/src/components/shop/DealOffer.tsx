import type { ShopDeal } from '@beltwork/contracts'
import { dealImagePath } from '../../features/shop/shopModels'
import { useProductPrice } from '../../features/shop/useProductPrice'
import { isNativeApp } from '../../native/nativeApp'
import { useNowMs } from '../../hooks/useNowMs'
import { formatDuration } from '../formatDuration'
import { BuyButton } from './BuyButton'
import { DealContents } from './DealContents'
import { ProductPrice } from './ProductPrice'
import { SaleConditions } from './SaleConditions'
import { StoreImage } from './StoreImage'

const COUNTDOWN_TICK_MS = 1_000

type DealOfferProps = {
  deal: ShopDeal
  onBuy?: () => void
}

/** A deal without its name, which the title of the card or of the popup shows. */
export function DealOffer({ deal, onBuy }: DealOfferProps) {
  const nowMs = useNowMs(deal.ends_at !== null, COUNTDOWN_TICK_MS)
  const leftMs = deal.ends_at === null ? null : Date.parse(deal.ends_at) - nowMs
  const isOver = leftMs !== null && leftMs <= 0
  const price = useProductPrice({ kind: 'deal', deal })

  return (
    <div className="flex grow flex-col gap-3">
      <StoreImage src={dealImagePath(deal)} />
      <p className="m-0 text-sm text-slate-300">{deal.description}</p>
      <DealContents deal={deal} />
      <div className="mt-auto grid gap-2">
        <div>
          <ProductPrice price={price} />
          <p className="m-0 text-xs text-slate-300">
            {isNativeApp() ? 'One payment' : 'One payment, taxes included'}
          </p>
          {leftMs !== null && !isOver ? (
            <p className="m-0 text-xs text-amber-200">Ends in {formatDuration(leftMs / 1_000)}</p>
          ) : null}
        </div>
        {isOver ? (
          <p className="m-0 text-sm text-slate-300">This offer has ended.</p>
        ) : price === null ? null : (
          <BuyButton product={{ kind: 'deal', deal }} onBuy={onBuy}>
            Buy
          </BuyButton>
        )}
        {isOver ? null : <SaleConditions refunds="Not refundable once delivered." />}
      </div>
    </div>
  )
}
