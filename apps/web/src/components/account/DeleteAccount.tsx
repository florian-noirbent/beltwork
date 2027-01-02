import { t } from '@lingui/core/macro'
import { Trans } from '@lingui/react/macro'
import { type SubmitEvent, useContext, useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { apiErrorCodeOf } from '../../api/errors'
import { requestErrorMessage } from '../../api/requestErrorMessage'
import { useAuthSession } from '../../features/auth/useAuthSession'
import {
  askAppleCredentialOnWeb,
  canSignInWithAppleOnWeb,
  loadAppleAuth,
} from '../../features/auth/webAppleSignIn'
import { isNativeApp } from '../../native/nativeApp'
import { ShopContext } from '../../features/shop/shopContext'
import { STORE_SUBSCRIPTIONS_URLS } from '../../features/shop/shopModels'
import { Popup } from '../popup/Popup'
import {
  stationFieldClassName,
  stationLabelClassName,
  stationSecondaryButtonClassName,
  stationSectionTitleClassName,
  stationSectionWrapperClassName,
} from '../styles'

const deleteButtonClassName =
  'cursor-pointer rounded-lg border border-rose-300/40 bg-rose-900/70 px-3 py-2 text-sm font-medium text-rose-100 transition duration-200 ease-out hover:border-rose-300/60 hover:bg-rose-800/80 disabled:cursor-not-allowed disabled:opacity-50'

const openButtonClassName = `${stationSecondaryButtonClassName} hover:border-rose-300/40 hover:text-rose-200`

/** The section of the account page that deletes the player for good, a guest included. */
export function DeleteAccount() {
  const [isConfirming, setIsConfirming] = useState(false)

  return (
    <section aria-label={t`Delete account`} className={stationSectionWrapperClassName}>
      <h2 className={stationSectionTitleClassName}>
        <Trans>Delete account</Trans>
      </h2>
      <p>
        <Trans>
          You lose your station, your credits and your chat messages for good. An active VIP
          subscription ends at once, without a refund of the time left.
        </Trans>
      </p>
      <button
        type="button"
        aria-haspopup="dialog"
        onClick={() => setIsConfirming(true)}
        className={`${openButtonClassName} w-fit`}
      >
        <Trans>Delete account</Trans>
      </button>
      {isConfirming ? <DeleteAccountPopup onClose={() => setIsConfirming(false)} /> : null}
    </section>
  )
}

const APPLE_NOT_CONFIRMED = t`Apple did not confirm, so nothing was deleted. Delete again to go on without it.`

/** `null` where the player cannot sign in with Apple. */
async function findAppleAsk() {
  if (!isNativeApp()) {
    return canSignInWithAppleOnWeb() ? askAppleCredentialOnWeb : null
  }
  const { askAppleCredential, canSignInWithApple } = await import('../../native/phoneSignIn')
  return canSignInWithApple() ? askAppleCredential : null
}

/** `undefined` where nobody can ask Apple. */
async function askAppleCode(): Promise<string | 'refused' | undefined> {
  const ask = await findAppleAsk()
  if (ask === null) {
    return undefined
  }
  try {
    return (await ask())?.authorizationCode || 'refused'
  } catch {
    return 'refused'
  }
}

/** Apple lets nobody but the buyer end a subscription (ADR-0019). */
function AppleSubscriptionWarning() {
  const vip = useContext(ShopContext)?.shop?.vip
  if (vip?.store !== 'apple' || (vip.status !== 'active' && vip.status !== 'payment_failed')) {
    return null
  }
  return (
    <p className="m-0 text-sm text-amber-200">
      <Trans>
        You bought {vip.name} in the App Store, which goes on charging you.{' '}
        <a
          href={STORE_SUBSCRIPTIONS_URLS.apple}
          target="_blank"
          rel="noreferrer"
          className="underline underline-offset-2"
        >
          Cancel it there
        </a>{' '}
        first.
      </Trans>
    </p>
  )
}

function DeleteAccountPopup({ onClose }: { onClose: () => void }) {
  const { deleteAccount, profile } = useAuthSession()
  const navigate = useNavigate()
  const [password, setPassword] = useState('')
  const [isDeleting, setIsDeleting] = useState(false)
  const [error, setError] = useState<string | null>(null)
  /** After Apple did not confirm once, the account can go without it. */
  const [skipsApple, setSkipsApple] = useState(false)

  useEffect(() => {
    if (profile.appleLinked && canSignInWithAppleOnWeb()) {
      // A failure shows when the player deletes.
      loadAppleAuth().catch(() => undefined)
    }
  }, [profile.appleLinked])

  function errorMessageOf(deleteError: unknown): string {
    switch (apiErrorCodeOf(deleteError)) {
      case 'invalid_credentials':
        return t`This password is not right.`
      case 'invalid_apple_token':
        return APPLE_NOT_CONFIRMED
      case 'payments_unavailable':
        return t`Your VIP subscription could not be ended, so nothing was deleted. Try again later.`
      case 'unauthorized':
        return t`You are signed out. Log in and try again.`
      default:
        return requestErrorMessage(
          deleteError,
          t`Your account could not be deleted. Check your connection and try again.`,
        )
    }
  }

  async function handleSubmit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault()
    if (isDeleting) {
      return
    }
    setIsDeleting(true)
    setError(null)
    try {
      let code: string | undefined
      if (profile.appleLinked && !skipsApple) {
        const answer = await askAppleCode()
        if (answer === 'refused') {
          setSkipsApple(true)
          setError(APPLE_NOT_CONFIRMED)
          setIsDeleting(false)
          return
        }
        code = answer
      }
      await deleteAccount({
        ...(profile.hasPassword ? { password } : {}),
        ...(code === undefined ? {} : { apple_authorization_code: code }),
      })
      navigate('/', { replace: true })
    } catch (deleteError) {
      if (apiErrorCodeOf(deleteError) === 'invalid_apple_token') {
        setSkipsApple(true)
      }
      setError(errorMessageOf(deleteError))
      setIsDeleting(false)
    }
  }

  return (
    <Popup title={t`Delete your account?`} onClose={onClose}>
      <form onSubmit={(event) => void handleSubmit(event)} className="grid gap-3">
        <p className="m-0 text-sm text-slate-200">
          <Trans>
            {profile.displayName} and everything on the station will be gone. This cannot be undone.
          </Trans>
        </p>
        <AppleSubscriptionWarning />
        {profile.hasPassword ? (
          <div className="grid gap-1.5">
            <label htmlFor="delete-password" className={stationLabelClassName}>
              <Trans>Your password</Trans>
            </label>
            <input
              id="delete-password"
              type="password"
              autoComplete="current-password"
              required
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              className={stationFieldClassName}
            />
          </div>
        ) : null}
        {profile.appleLinked ? (
          <p className="m-0 text-sm text-slate-300">
            <Trans>
              To also end the access of Beltwork to your Apple account, confirm when Apple asks, or
              remove Beltwork in the settings of your Apple account, under Sign in with Apple.
            </Trans>
          </p>
        ) : null}
        {error === null ? null : (
          <p role="alert" className="m-0 text-sm text-rose-200">
            {error}
          </p>
        )}
        <footer className="flex flex-wrap justify-end gap-2">
          <button type="button" onClick={onClose} className={stationSecondaryButtonClassName}>
            <Trans>Keep my account</Trans>
          </button>
          <button type="submit" disabled={isDeleting} className={deleteButtonClassName}>
            {isDeleting ? t`Deleting...` : t`Delete for good`}
          </button>
        </footer>
      </form>
    </Popup>
  )
}
