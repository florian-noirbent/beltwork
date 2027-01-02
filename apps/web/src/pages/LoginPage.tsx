import { t } from '@lingui/core/macro'
import { Trans } from '@lingui/react/macro'
import { useCallback, useState, type SubmitEvent } from 'react'
import { Link } from 'react-router-dom'
import { apiErrorCodeOf } from '../api/errors'
import { requestErrorMessage } from '../api/requestErrorMessage'
import { LanguageSelector } from '../components/site/LanguageSelector'
import { StartConditions } from '../components/site/StartConditions'
import { AppleSignIn } from '../features/auth/appleSignIn'
import { GoogleSignInButton } from '../features/auth/GoogleSignInButton'
import { useGoogleAccountOffer } from '../features/auth/useGoogleAccountOffer'
import {
  stationButtonClassName as buttonClassName,
  stationSecondaryButtonClassName as secondaryButtonClassName,
  stationCardClassName as cardClassName,
  stationFieldClassName as fieldClassName,
  stationLabelClassName as labelClassName,
} from '../components/styles'
import { FORGOT_PASSWORD_PATH } from '../features/site/sitePaths'
import { useStartNow } from './landing/useStartNow'

/** Each rejects when the API refuses it. */
type LoginPageProps = {
  onSignIn: (event: SubmitEvent<HTMLFormElement>) => Promise<void>
  onStartNow: () => Promise<void>
  onGoogleSignIn: (idToken: string) => Promise<void>
  onAppleSignIn: (idToken: string) => Promise<void>
}

export function LoginPage({ onSignIn, onStartNow, onGoogleSignIn, onAppleSignIn }: LoginPageProps) {
  const [googleError, setGoogleError] = useState<string | null>(null)
  const [signInError, setSignInError] = useState<string | null>(null)
  const [isSigningIn, setIsSigningIn] = useState(false)
  const startNow = useStartNow(onStartNow)

  async function handleSignIn(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault()
    if (isSigningIn) {
      return
    }
    setIsSigningIn(true)
    setSignInError(null)
    try {
      await onSignIn(event)
    } catch (error) {
      const code = apiErrorCodeOf(error)
      setSignInError(
        code === 'invalid_credentials' || code === 'invalid_payload'
          ? t`The email or the password is not right.`
          : requestErrorMessage(
              error,
              t`You could not be signed in. Check your connection and try again.`,
            ),
      )
    } finally {
      setIsSigningIn(false)
    }
  }

  const handleGoogleSignIn = useCallback(
    async (idToken: string) => {
      setIsSigningIn(true)
      setGoogleError(null)
      try {
        await onGoogleSignIn(idToken)
      } catch (error) {
        setGoogleError(requestErrorMessage(error, t`Google sign-in failed. Please try again.`))
      } finally {
        setIsSigningIn(false)
      }
    },
    [onGoogleSignIn],
  )

  useGoogleAccountOffer(isSigningIn || startNow.isStarting, (idToken) => {
    void handleGoogleSignIn(idToken)
  })

  const handleGoogleError = useCallback((message: string) => {
    if (message === 'missing_google_client_id') {
      return
    }

    setGoogleError(t`Google sign-in is currently unavailable. Please try again.`)
  }, [])

  return (
    <section
      aria-label={t`Login page`}
      className="mx-auto grid min-h-full w-full max-w-md content-center gap-6 pt-12 pb-8"
    >
      <LanguageSelector className="absolute top-0 right-0" />
      <header className="animate-rise-in text-center">
        <p
          aria-hidden="true"
          className="m-0 font-display text-5xl font-semibold tracking-[0.22em] text-slate-50 uppercase [text-shadow:0_0_40px_rgb(91_224_230/0.35)] md:text-6xl"
        >
          Beltwork
        </p>
        <h1 className="mt-3 text-base font-normal tracking-normal text-slate-300">
          <Trans>Log in, or start a station in the belt in one click.</Trans>
        </h1>
      </header>

      <div className="grid animate-rise-in gap-3 [animation-delay:80ms]">
        <button
          type="button"
          onClick={startNow.start}
          disabled={startNow.isStarting || isSigningIn}
          className={`${buttonClassName} w-full py-3 text-base`}
        >
          {startNow.isStarting ? t`Starting...` : t`Start now`}
        </button>
        {startNow.error !== null ? (
          <p role="alert" className="m-0 text-center text-sm text-rose-300">
            {startNow.error}
          </p>
        ) : (
          <p className="m-0 text-center text-xs text-slate-400">
            <Trans>No account needed. Add an email later to keep your station.</Trans>
          </p>
        )}
        <StartConditions className="text-center" />
      </div>

      <div
        aria-hidden="true"
        className="flex items-center gap-3 text-[11px] tracking-[0.2em] text-slate-400 uppercase"
      >
        <span className="h-px flex-1 bg-gradient-to-r from-transparent to-slate-500/50" />
        <Trans>or sign in</Trans>
        <span className="h-px flex-1 bg-gradient-to-l from-transparent to-slate-500/50" />
      </div>

      <div className={`${cardClassName} p-5 [animation-delay:160ms]`}>
        <form onSubmit={(event) => void handleSignIn(event)} className="grid w-full gap-2">
          <label htmlFor="email" className={labelClassName}>
            <Trans>Email</Trans>
          </label>
          <input
            id="email"
            type="email"
            name="email"
            autoComplete="email"
            required
            className={fieldClassName}
          />

          <label htmlFor="password" className={labelClassName}>
            <Trans>Password</Trans>
          </label>
          <input
            id="password"
            type="password"
            name="password"
            autoComplete="current-password"
            required
            className={fieldClassName}
          />

          <Link
            to={FORGOT_PASSWORD_PATH}
            className="justify-self-end py-1 text-sm text-sky-200 underline underline-offset-4 hover:text-sky-100"
          >
            <Trans>Forgot your password?</Trans>
          </Link>

          {signInError !== null ? (
            <p role="alert" className="m-0 text-sm text-rose-300">
              {signInError}
            </p>
          ) : null}
          <button
            type="submit"
            disabled={isSigningIn}
            className={`${secondaryButtonClassName} mt-1`}
          >
            {isSigningIn ? t`Signing in...` : t`Sign in`}
          </button>

          <AppleSignIn onSignIn={onAppleSignIn} />
          <div className="mt-1 flex justify-center">
            <GoogleSignInButton
              mode="login"
              onSuccess={handleGoogleSignIn}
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
