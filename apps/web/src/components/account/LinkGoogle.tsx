import { t } from '@lingui/core/macro'
import { type ReactNode, useCallback, useEffect, useRef, useState } from 'react'
import { GoogleSignInButton } from '../../features/auth/GoogleSignInButton'
import { useAuthSession } from '../../features/auth/useAuthSession'
import { FormMessage } from './FormMessage'
import { useAccountRequest } from './useAccountRequest'

type LinkGoogleProps = {
  /** Shown above the button, and left out with it in a build without Google sign-in. */
  heading: ReactNode
  onLinked: () => void
}

/** Google's button, which links a Google account to the current player. */
export function LinkGoogle({ heading, onLinked }: LinkGoogleProps) {
  const { linkCurrentAccountWithGoogle } = useAuthSession()
  const { run, error, setError } = useAccountRequest()
  const [isMissing, setIsMissing] = useState(false)

  const link = async (idToken: string) => {
    if (await run(() => linkCurrentAccountWithGoogle(idToken))) {
      onLinked()
    }
  }
  // Google draws its button again when a callback changes, so it gets the same ones each time.
  const linkRef = useRef(link)
  useEffect(() => {
    linkRef.current = link
  })
  const handleCredential = useCallback((idToken: string) => linkRef.current(idToken), [])
  const handleButtonError = useCallback(
    (reason: string) => {
      if (reason === 'missing_google_client_id') {
        setIsMissing(true)
      } else {
        setError(t`Google sign-in is currently unavailable. Please try again later.`)
      }
    },
    [setError],
  )

  if (isMissing) {
    return null
  }
  return (
    <div className="grid gap-2">
      {heading}
      <GoogleSignInButton mode="link" onSuccess={handleCredential} onError={handleButtonError} />
      <FormMessage message={error === null ? null : { kind: 'failed', text: error }} />
    </div>
  )
}
