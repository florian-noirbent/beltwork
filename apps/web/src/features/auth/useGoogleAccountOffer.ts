import { useEffect, useEffectEvent } from 'react'
import { isNativeApp } from '../../native/nativeApp'

/**
 * Offers a signed-out player the Google accounts of their Android phone. Everywhere else it does
 * nothing. `isBusy` takes the offer back: the player signs in another way.
 */
export function useGoogleAccountOffer(isBusy: boolean, onIdToken: (idToken: string) => void): void {
  const pick = useEffectEvent(onIdToken)
  useEffect(() => {
    if (isBusy || !isNativeApp()) {
      return
    }
    let isWanted = true
    let takeBack: (() => void) | null = null
    void import('../../native/googleAccountOffer').then(({ startGoogleAccountOffer }) => {
      if (isWanted) {
        takeBack = startGoogleAccountOffer((idToken) => pick(idToken))
      }
    })
    return () => {
      isWanted = false
      takeBack?.()
    }
  }, [isBusy])
}

/** Ends the offer for this start of the app once the player is signed in. */
export function useGoogleAccountOfferEnd(hasSession: boolean): void {
  useEffect(() => {
    if (hasSession && isNativeApp()) {
      void import('../../native/googleAccountOffer').then(({ endGoogleAccountOffer }) =>
        endGoogleAccountOffer(),
      )
    }
  }, [hasSession])
}
