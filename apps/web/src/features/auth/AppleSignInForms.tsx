import { t } from '@lingui/core/macro'
import { Trans } from '@lingui/react/macro'
import { useState, type ComponentType, type ReactNode } from 'react'
import { FormMessage } from '../../components/account/FormMessage'
import { useAccountRequest } from '../../components/account/useAccountRequest'
import { requestErrorMessage } from '../../api/requestErrorMessage'
import type { SignInButtonProps } from './ProviderButton'
import { useAuthSession } from './useAuthSession'

const UNAVAILABLE = t`Sign in with Apple is currently unavailable. Please try again later.`

/** The button of the phone or of the website. */
type WithButton = { Button: ComponentType<SignInButtonProps> }

export type AppleSignInProps = { onSignIn: (idToken: string) => Promise<void> }

/** Apple's button on the login page. */
export function AppleSignInForm({ Button, onSignIn }: AppleSignInProps & WithButton) {
  const [error, setError] = useState<string | null>(null)

  async function signIn(idToken: string) {
    setError(null)
    try {
      await onSignIn(idToken)
    } catch (signInError) {
      setError(requestErrorMessage(signInError, UNAVAILABLE))
    }
  }

  return (
    <div className="mt-1 grid justify-items-center gap-2">
      <Button mode="login" onSuccess={signIn} onError={() => setError(UNAVAILABLE)} />
      <FormMessage message={error === null ? null : { kind: 'failed', text: error }} />
      {/* Nothing tells the game that a hidden email is the player's. */}
      <p className="m-0 text-center text-xs text-slate-400">
        <Trans>
          Do you have a station already? Sign in to it as before, then add Apple on the account
          page.
        </Trans>
      </p>
    </div>
  )
}

export type LinkAppleProps = {
  /** Shown above the button, and left out with it where Apple's sign-in does not work. */
  heading: ReactNode
  onLinked: () => void
}

/** Links an Apple account to the current player. */
export function LinkAppleForm({ Button, heading, onLinked }: LinkAppleProps & WithButton) {
  const { linkCurrentAccountWithApple } = useAuthSession()
  const { run, error, setError } = useAccountRequest()

  async function link(idToken: string) {
    if (await run(() => linkCurrentAccountWithApple(idToken))) {
      onLinked()
    }
  }

  return (
    <div className="grid gap-2">
      {heading}
      <Button mode="link" onSuccess={link} onError={() => setError(UNAVAILABLE)} />
      <FormMessage message={error === null ? null : { kind: 'failed', text: error }} />
    </div>
  )
}
