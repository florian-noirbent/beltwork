import { t } from '@lingui/core/macro'
import { Trans } from '@lingui/react/macro'
import { useSyncExternalStore } from 'react'
import { stationButtonClassName } from '../styles'

function subscribeToConnection(onChange: () => void): () => void {
  window.addEventListener('online', onChange)
  window.addEventListener('offline', onChange)
  return () => {
    window.removeEventListener('online', onChange)
    window.removeEventListener('offline', onChange)
  }
}

function isPhoneOnline(): boolean {
  return navigator.onLine
}

type GameUnreachableScreenProps = {
  onRetry: () => void
}

/**
 * The whole screen of a phone app whose first call got no answer. It tells a phone without a network
 * from a game server that is off, since only the first is the player's to fix. A phone that says it
 * is online may still have no way out (a hotel's Wi-Fi), so those words name both causes.
 */
export function GameUnreachableScreen({ onRetry }: GameUnreachableScreenProps) {
  const isOnline = useSyncExternalStore(subscribeToConnection, isPhoneOnline, () => true)

  return (
    <main className="grid h-dvh place-content-center justify-items-start gap-3 bg-slate-950 p-5 text-slate-100">
      <div role="alert" className="grid max-w-sm animate-notice-in justify-items-start gap-3">
        <h1 className="m-0 text-xl font-semibold">
          {isOnline ? t`Beltwork is offline` : t`No connection`}
        </h1>
        <p className="m-0 text-sm text-slate-300">
          {isOnline
            ? t`The game server is not answering. It may be down for maintenance, or your connection may not reach it. Your station is safe: try again in a few minutes.`
            : t`This phone is not connected to the internet. Your station is safe: connect, then try again.`}
        </p>
        <button type="button" className={stationButtonClassName} onClick={onRetry}>
          <Trans>Try again</Trans>
        </button>
      </div>
    </main>
  )
}
