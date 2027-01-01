import { canOfferGoogleAccount, closeGoogleAccountOffer, offerGoogleAccount } from './phoneSignIn'

let isOver = false

/** After a sign-in, so that a player who signs out is not asked to sign in again at once. */
export function endGoogleAccountOffer(): void {
  isOver = true
}

/**
 * Offers the Google accounts of an Android phone, once each time the app starts. Answers how to take
 * the offer back: an account picked after that is ignored.
 */
export function startGoogleAccountOffer(onIdToken: (idToken: string) => void): () => void {
  if (isOver || !canOfferGoogleAccount()) {
    return () => undefined
  }
  isOver = true
  let isOpen = true
  offerGoogleAccount()
    .then((idToken) => {
      const isWanted = isOpen
      isOpen = false
      if (isWanted && idToken !== null) {
        onIdToken(idToken)
      }
    })
    // The player asked for nothing, and the button below tells of a failure.
    .catch((error: unknown) => {
      isOpen = false
      console.error('no Google account could be offered', error)
    })
  return () => {
    if (isOpen) {
      isOpen = false
      closeGoogleAccountOffer().catch(() => undefined)
    }
  }
}
