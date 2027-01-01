import { useEffect } from 'react'
import { ProviderButton } from '../features/auth/ProviderButton'
import { askGoogleIdToken, canSignInWithGoogle } from './phoneSignIn'

type PhoneGoogleButtonProps = {
  mode: 'login' | 'link'
  onSuccess: (idToken: string) => void | Promise<void>
  onError: (message: string) => void
}

/** `GoogleSignInButton` in the phone apps, where Google refuses its web button. */
export function PhoneGoogleButton({ mode, onSuccess, onError }: PhoneGoogleButtonProps) {
  const isAvailable = canSignInWithGoogle()
  useEffect(() => {
    if (!isAvailable) {
      onError('missing_google_client_id')
    }
  }, [isAvailable, onError])

  return isAvailable ? (
    <ProviderButton
      provider="google"
      askIdToken={askGoogleIdToken}
      mode={mode}
      onSuccess={onSuccess}
      onError={() => onError('google_sign_in_failed')}
    />
  ) : null
}
