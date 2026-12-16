import { useCallback, useState, type SubmitEvent } from 'react'
import { GoogleSignInButton } from '../features/auth/GoogleSignInButton'
import {
  stationButtonClassName as buttonClassName,
  stationCardClassName as cardClassName,
  stationFieldClassName as fieldClassName,
  stationLabelClassName as labelClassName,
} from './styles'

/**
 * Input contract for the login page actions.
 */
type LoginPageProps = {
  onSignIn: (event: SubmitEvent<HTMLFormElement>) => void
  onStartNow: () => void
  onGoogleSignIn: (idToken: string) => void
}

/**
 * Renders the authentication entry screen.
 *
 * @param props Login event handlers for sign-in and guest start.
 * @returns Login page UI.
 */
export function LoginPage({ onSignIn, onStartNow, onGoogleSignIn }: LoginPageProps) {
  const [googleError, setGoogleError] = useState<string | null>(null)

  const handleGoogleError = useCallback((message: string) => {
    if (message === 'missing_google_client_id') {
      return
    }

    setGoogleError('Google sign-in is currently unavailable. Please try again.')
  }, [])

  return (
    <section aria-label="Login page" className="mx-auto w-full max-w-3xl pt-8 md:pt-16">
      <p className="mb-1 text-xs uppercase tracking-widest text-sky-200">Beltwork Relay</p>
      <h1 className="text-3xl tracking-tight md:text-4xl">Log in</h1>
      <p className="mt-2 text-slate-300">Start as a guest or sign in with your account.</p>

      <div className={`${cardClassName} mt-5 flex justify-center p-4`}>
        <form onSubmit={onSignIn} className="grid w-full max-w-xl gap-2">
          <label htmlFor="email" className={labelClassName}>
            Email
          </label>
          <input
            id="email"
            type="email"
            name="email"
            autoComplete="email"
            className={fieldClassName}
          />

          <label htmlFor="password" className={labelClassName}>
            Password
          </label>
          <input
            id="password"
            type="password"
            name="password"
            autoComplete="current-password"
            className={fieldClassName}
          />

          <button type="submit" className={buttonClassName}>
            Sign in
          </button>

          <div className="mt-1 flex justify-center">
            <GoogleSignInButton
              mode="login"
              onSuccess={onGoogleSignIn}
              onError={handleGoogleError}
            />
          </div>
          {googleError ? (
            <p role="alert" className="text-sm text-rose-300">
              {googleError}
            </p>
          ) : null}
        </form>
      </div>

      <button type="button" onClick={onStartNow} className={`${buttonClassName} mt-5 w-full`}>
        Start now
      </button>
    </section>
  )
}
