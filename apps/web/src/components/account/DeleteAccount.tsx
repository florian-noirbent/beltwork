import { type SubmitEvent, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { apiErrorCodeOf } from '../../api/errors'
import { requestErrorMessage } from '../../api/requestErrorMessage'
import { useAuthSession } from '../../features/auth/useAuthSession'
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
    <section aria-label="Delete account" className={stationSectionWrapperClassName}>
      <h2 className={stationSectionTitleClassName}>Delete account</h2>
      <p>
        You lose your station, your credits and your chat messages for good. An active VIP
        subscription ends at once, without a refund of the time left.
      </p>
      <button
        type="button"
        aria-haspopup="dialog"
        onClick={() => setIsConfirming(true)}
        className={`${openButtonClassName} w-fit`}
      >
        Delete account
      </button>
      {isConfirming ? <DeleteAccountPopup onClose={() => setIsConfirming(false)} /> : null}
    </section>
  )
}

function DeleteAccountPopup({ onClose }: { onClose: () => void }) {
  const { deleteAccount, profile } = useAuthSession()
  const navigate = useNavigate()
  const [asksPassword, setAsksPassword] = useState(profile.authType === 'local')
  const [password, setPassword] = useState('')
  const [isDeleting, setIsDeleting] = useState(false)
  const [error, setError] = useState<string | null>(null)

  function errorMessageOf(deleteError: unknown): string {
    switch (apiErrorCodeOf(deleteError)) {
      case 'invalid_credentials':
        return asksPassword ? 'This password is not right.' : 'Enter your password to go on.'
      case 'payments_unavailable':
        return 'Your VIP subscription could not be ended, so nothing was deleted. Try again later.'
      case 'unauthorized':
        return 'You are signed out. Log in and try again.'
      default:
        return requestErrorMessage(
          deleteError,
          'Your account could not be deleted. Check your connection and try again.',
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
      await deleteAccount(asksPassword ? password : undefined)
      navigate('/', { replace: true })
    } catch (deleteError) {
      setError(errorMessageOf(deleteError))
      // A Google player can have a password too, which the profile does not tell.
      if (apiErrorCodeOf(deleteError) === 'invalid_credentials') {
        setAsksPassword(true)
      }
      setIsDeleting(false)
    }
  }

  return (
    <Popup title="Delete your account?" onClose={onClose}>
      <form onSubmit={(event) => void handleSubmit(event)} className="grid gap-3">
        <p className="m-0 text-sm text-slate-200">
          {profile.displayName} and everything on the station will be gone. This cannot be undone.
        </p>
        {asksPassword ? (
          <div className="grid gap-1.5">
            <label htmlFor="delete-password" className={stationLabelClassName}>
              Your password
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
        {error === null ? null : (
          <p role="alert" className="m-0 text-sm text-rose-200">
            {error}
          </p>
        )}
        <footer className="flex flex-wrap justify-end gap-2">
          <button type="button" onClick={onClose} className={stationSecondaryButtonClassName}>
            Keep my account
          </button>
          <button type="submit" disabled={isDeleting} className={deleteButtonClassName}>
            {isDeleting ? 'Deleting...' : 'Delete for good'}
          </button>
        </footer>
      </form>
    </Popup>
  )
}
