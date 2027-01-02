import { t } from '@lingui/core/macro'
import { Trans } from '@lingui/react/macro'
import { useState } from 'react'
import { useShop } from '../../features/shop/useShop'
import { stationSecondaryButtonClassName } from '../styles'

const MESSAGES = {
  idle: null,
  busy: null,
  restored: t`Your purchases are restored.`,
  none: t`No purchase was found for this player in the store of your phone.`,
  failed: t`The purchases could not be restored. Please try again.`,
}

/** In a phone app: a purchase follows the player, and this brings back one that did not arrive. */
export function RestorePurchases() {
  const { restorePurchases } = useShop()
  const [status, setStatus] = useState<keyof typeof MESSAGES>('idle')

  const restore = () => {
    setStatus('busy')
    restorePurchases().then(
      (hasRestored) => setStatus(hasRestored ? 'restored' : 'none'),
      () => setStatus('failed'),
    )
  }
  return (
    <div className="flex flex-wrap items-center gap-3">
      <button
        type="button"
        onClick={restore}
        disabled={status === 'busy'}
        className={stationSecondaryButtonClassName}
      >
        <Trans>Restore purchases</Trans>
      </button>
      <p role="status" className="m-0 text-sm text-slate-300">
        {MESSAGES[status]}
      </p>
    </div>
  )
}
