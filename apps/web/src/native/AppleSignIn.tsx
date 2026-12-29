import { useState, type ReactNode } from 'react'
import { FormMessage } from '../components/account/FormMessage'
import { useAccountRequest } from '../components/account/useAccountRequest'
import { requestErrorMessage } from '../api/requestErrorMessage'
import { useAuthSession } from '../features/auth/useAuthSession'
import { PhoneSignInButton } from './PhoneSignInButton'
import { canSignInWithApple } from './phoneSignIn'

const UNAVAILABLE = 'Sign in with Apple is currently unavailable. Please try again later.'

/** Apple's button of the login page, on an iPhone or iPad. */
export function AppleSignIn({ onSignIn }: { onSignIn: (idToken: string) => Promise<void> }) {
  const [error, setError] = useState<string | null>(null)
  if (!canSignInWithApple()) {
    return null
  }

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
      <PhoneSignInButton
        provider="apple"
        mode="login"
        onSuccess={signIn}
        onError={() => setError(UNAVAILABLE)}
      />
      <FormMessage message={error === null ? null : { kind: 'failed', text: error }} />
      {/* Nothing tells the game that a hidden email is the player's. */}
      <p className="m-0 text-center text-xs text-slate-400">
        Do you have a station already? Sign in to it as before, then add Apple on the account page.
      </p>
    </div>
  )
}

type LinkAppleProps = {
  /** Shown above the button, and left out with it where Apple's sign-in does not work. */
  heading: ReactNode
  onLinked: () => void
}

/** Links an Apple account to the current player, on an iPhone or iPad. */
export function LinkApple({ heading, onLinked }: LinkAppleProps) {
  const { linkCurrentAccountWithApple } = useAuthSession()
  const { run, error, setError } = useAccountRequest()
  if (!canSignInWithApple()) {
    return null
  }

  async function link(idToken: string) {
    if (await run(() => linkCurrentAccountWithApple(idToken))) {
      onLinked()
    }
  }

  return (
    <div className="grid gap-2">
      {heading}
      <PhoneSignInButton
        provider="apple"
        mode="link"
        onSuccess={link}
        onError={() => setError(UNAVAILABLE)}
      />
      <FormMessage message={error === null ? null : { kind: 'failed', text: error }} />
    </div>
  )
}
