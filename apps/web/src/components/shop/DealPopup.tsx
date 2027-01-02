import { t } from '@lingui/core/macro'
import { Trans } from '@lingui/react/macro'
import type { ShopDeal } from '@beltwork/contracts'
import { useEffect, useState } from 'react'
import { useLocation } from 'react-router-dom'
import { STORE_PATH } from '../../features/shop/shopModels'
import { useShop } from '../../features/shop/useShop'
import { useIsPageVisible } from '../../hooks/useIsPageVisible'
import { Popup } from '../popup/Popup'
import { stationSecondaryButtonClassName } from '../styles'
import { DealOffer } from './DealOffer'

/**
 * Shows each new deal once. Seeing it starts its time limit, so it waits for the player to look at
 * the page. The store page shows the deals itself.
 */
export function DealPopup() {
  const { shop } = useShop()
  const { pathname } = useLocation()
  const isPageVisible = useIsPageVisible()
  const [openDealId, setOpenDealId] = useState<string | null>(null)
  const [closedDealIds, setClosedDealIds] = useState<readonly string[]>([])

  if (shop === null || pathname === STORE_PATH) {
    return null
  }
  const isNew = (deal: ShopDeal) => deal.ends_at === null && !closedDealIds.includes(deal.id)
  const deal =
    shop.deals.find(({ id }) => id === openDealId) ??
    (isPageVisible ? shop.deals.find(isNew) : undefined)
  if (deal === undefined) {
    return null
  }

  const close = () => {
    setClosedDealIds((ids) => [...ids, deal.id])
    setOpenDealId(null)
  }
  return (
    <Popup
      key={deal.id}
      title={t`New deal: ${deal.name}`}
      onClose={close}
      widthClassName="max-w-sm"
    >
      <SeenDeal deal={deal} onSeen={setOpenDealId} onClose={close} />
    </Popup>
  )
}

type SeenDealProps = {
  deal: ShopDeal
  onSeen: (dealId: string) => void
  onClose: () => void
}

/** Mounted once the popup is on screen. */
function SeenDeal({ deal, onSeen, onClose }: SeenDealProps) {
  const { showDeal } = useShop()

  useEffect(() => {
    onSeen(deal.id)
    showDeal(deal.id)
  }, [deal.id, onSeen, showDeal])

  return (
    <>
      <DealOffer deal={deal} onBuy={onClose} isRevealed />
      <footer className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-300/10 pt-3">
        <p className="m-0 text-xs text-slate-300">
          <Trans>You find it in the Store until it ends.</Trans>
        </p>
        <button type="button" onClick={onClose} className={stationSecondaryButtonClassName}>
          <Trans>Not now</Trans>
        </button>
      </footer>
    </>
  )
}
