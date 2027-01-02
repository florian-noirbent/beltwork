import { t } from '@lingui/core/macro'
import { Trans } from '@lingui/react/macro'
import type { ShopDeal } from '@beltwork/contracts'
import { dealImagePath } from '../../features/shop/shopModels'
import { useProductPrice } from '../../features/shop/useProductPrice'
import { isNativeApp } from '../../native/nativeApp'
import { useNowMs } from '../../hooks/useNowMs'
import { formatDuration } from '../formatDuration'
import { BuyButton } from './BuyButton'
import { DealContents } from './DealContents'
import { perksRevealedAfterMs } from './perkStyles'
import { ProductPrice } from './ProductPrice'
import { SaleConditions } from './SaleConditions'
import { StoreImage } from './StoreImage'

const COUNTDOWN_TICK_MS = 1_000

type DealOfferProps = {
  deal: ShopDeal
  onBuy?: () => void
  /** Shows the picture, the contents and the price one after the other, for the popup of a new deal. */
  isRevealed?: boolean
}

const CONTENTS_AFTER_MS = 450

/** A deal without its name, which the title of the card or of the popup shows. */
export function DealOffer({ deal, onBuy, isRevealed = false }: DealOfferProps) {
  const nowMs = useNowMs(deal.ends_at !== null, COUNTDOWN_TICK_MS)
  const leftMs = deal.ends_at === null ? null : Date.parse(deal.ends_at) - nowMs
  const isOver = leftMs !== null && leftMs <= 0
  const lineCount = deal.resources.length + (deal.credits > 0 ? 1 : 0)
  const price = useProductPrice({ kind: 'deal', deal })

  return (
    <div className="flex grow flex-col gap-3">
      <div className={isRevealed ? 'bw-light-once relative overflow-hidden rounded-xl' : undefined}>
        <StoreImage src={dealImagePath(deal)} />
      </div>
      <p className="m-0 text-sm text-slate-300">{deal.description}</p>
      <DealContents deal={deal} revealAfterMs={isRevealed ? CONTENTS_AFTER_MS : null} />
      <div className="mt-auto grid gap-2">
        <div
          className={isRevealed ? 'w-fit origin-left animate-price-in' : undefined}
          style={
            isRevealed
              ? { animationDelay: `${perksRevealedAfterMs(CONTENTS_AFTER_MS, lineCount) + 80}ms` }
              : undefined
          }
        >
          <ProductPrice price={price} />
          <p className="m-0 text-xs text-slate-300">
            {isNativeApp() ? t`One payment` : t`One payment, taxes included`}
          </p>
          {leftMs !== null && !isOver ? (
            <p className="m-0 text-xs text-amber-200">
              <Trans>Ends in {formatDuration(leftMs / 1_000)}</Trans>
            </p>
          ) : null}
        </div>
        {isOver ? (
          <p className="m-0 text-sm text-slate-300">
            <Trans>This offer has ended.</Trans>
          </p>
        ) : price === null ? null : (
          <BuyButton product={{ kind: 'deal', deal }} onBuy={onBuy}>
            <Trans>Buy</Trans>
          </BuyButton>
        )}
        {isOver ? null : <SaleConditions refunds={t`Not refundable once delivered.`} />}
      </div>
    </div>
  )
}
