import { useCallback, useState, type SubmitEvent } from 'react'
import { GoogleSignInButton } from '../features/auth/GoogleSignInButton'
import {
  stationButtonClassName as buttonClassName,
  stationSecondaryButtonClassName as secondaryButtonClassName,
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
    <section
      aria-label="Login page"
      className="mx-auto grid min-h-full w-full max-w-md content-center gap-6 py-8"
    >
      <header className="animate-rise-in text-center">
        <p
          aria-hidden="true"
          className="m-0 font-display text-5xl font-semibold tracking-[0.22em] text-slate-50 uppercase [text-shadow:0_0_40px_rgb(91_224_230/0.35)] md:text-6xl"
        >
          Beltwork
        </p>
        <h1 className="mt-3 text-base font-normal tracking-normal text-slate-300">
          Log in, or start a station in the belt in one click.
        </h1>
      </header>

      <div className="grid animate-rise-in gap-3 [animation-delay:80ms]">
        <button
          type="button"
          onClick={onStartNow}
          className={`${buttonClassName} w-full py-3 text-base`}
        >
          Start now
        </button>
        <p className="m-0 text-center text-xs text-slate-400">
          No account needed. Add an email or Google later to keep your station.
        </p>
      </div>

      <div
        aria-hidden="true"
        className="flex items-center gap-3 text-[11px] tracking-[0.2em] text-slate-400 uppercase"
      >
        <span className="h-px flex-1 bg-gradient-to-r from-transparent to-slate-500/50" />
        or sign in
        <span className="h-px flex-1 bg-gradient-to-l from-transparent to-slate-500/50" />
      </div>

      <div className={`${cardClassName} p-5 [animation-delay:160ms]`}>
        <form onSubmit={onSignIn} className="grid w-full gap-2">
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

          <button type="submit" className={`${secondaryButtonClassName} mt-2`}>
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
    </section>
  )
}
