import { t } from '@lingui/core/macro'
import { Trans } from '@lingui/react/macro'
import { useState } from 'react'
import { useLocation } from 'react-router-dom'
import { playerFlag } from '../../features/auth/playerFlag'
import { useAuthSession } from '../../features/auth/useAuthSession'
import { isGiftReady, STORE_PATH } from '../../features/shop/shopModels'
import { useShop } from '../../features/shop/useShop'
import { useIsPageVisible } from '../../hooks/useIsPageVisible'
import { Popup } from '../popup/Popup'
import { stationSecondaryButtonClassName } from '../styles'
import { DailyGiftOffer } from './DailyGiftOffer'

const introductionClosed = playerFlag('daily-gift-introduction')

/**
 * Introduces the daily gift when the player unlocks it, and lets them open the first one there. It
 * stays open to show what was in it. The store page shows the gift itself.
 */
export function DailyGiftPopup() {
  const { profile } = useAuthSession()
  const { shop } = useShop()
  const { pathname } = useLocation()
  const isPageVisible = useIsPageVisible()
  const [wasClosed, setWasClosed] = useState(() => introductionClosed.isSet(profile.id))
  const [isOpen, setIsOpen] = useState(false)
  const gift = shop?.daily_gift ?? null

  if (gift === null || wasClosed || pathname === STORE_PATH) {
    return null
  }
  if (!isOpen) {
    if (!gift.is_first || !isPageVisible) {
      return null
    }
    setIsOpen(true)
  }

  const close = () => {
    introductionClosed.set(profile.id)
    setWasClosed(true)
  }
  return (
    <Popup title={t`Daily gift unlocked`} onClose={close} widthClassName="max-w-sm">
      <p className="m-0 text-sm text-slate-200">
        <Trans>
          Your refinery is built, commander. From now on a free supply pod waits for you every day.
        </Trans>
      </p>
      <DailyGiftOffer gift={gift} />
      <footer className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-300/10 pt-3">
        <p className="m-0 text-xs text-slate-300">
          <Trans>You find it in the Store every day.</Trans>
        </p>
        <button type="button" onClick={close} className={stationSecondaryButtonClassName}>
          {isGiftReady(gift) ? t`Later` : t`Continue`}
        </button>
      </footer>
    </Popup>
  )
}
