import { useState } from 'react'
import { useLocation } from 'react-router-dom'
import { playerFlag } from '../../features/auth/playerFlag'
import { useAuthSession } from '../../features/auth/useAuthSession'
import { useRunsObjectiveBlueprint } from '../../features/objectives/useRunsObjectiveBlueprint'
import { useShop } from '../../features/shop/useShop'
import { SaveAccountForm } from '../account/SaveAccountForm'
import { Popup } from '../popup/Popup'
import { stationButtonClassName, stationSecondaryButtonClassName } from '../styles'

const ACCOUNT_PATH = '/account'
const reminderClosed = playerFlag('save-account-reminder')

/**
 * Asks a guest to save their account, and saves it without leaving the page: once when they start to
 * refine metal, and each time they try to buy.
 */
export function SaveAccountPopup() {
  const { profile } = useAuthSession()
  const { isAccountRequired, dismissAccountRequirement } = useShop()
  const { pathname } = useLocation()
  const [wasClosed, setWasClosed] = useState(() => reminderClosed.isSet(profile.id))
  const [isSaved, setIsSaved] = useState(false)
  const canRemind = profile.authType === 'guest' && !wasClosed && pathname !== ACCOUNT_PATH
  const isReminderDue = useRunsObjectiveBlueprint(canRemind)

  if (!isAccountRequired && !isReminderDue && !isSaved) {
    return null
  }

  const close = () => {
    reminderClosed.set(profile.id)
    setWasClosed(true)
    setIsSaved(false)
    dismissAccountRequirement()
  }
  if (isSaved) {
    return (
      <Popup title="Your account is saved" onClose={close}>
        <p role="status" className="m-0 text-sm text-slate-200">
          You keep all your progress.{' '}
          {profile.email === ''
            ? 'Sign in the same way on your other devices.'
            : `Sign in with ${profile.email} to play on any device.`}
        </p>
        <footer className="flex justify-end">
          <button type="button" onClick={close} className={stationButtonClassName}>
            Continue
          </button>
        </footer>
      </Popup>
    )
  }
  return (
    // Google's button is a frame.
    <Popup title="Save your account" onClose={close} closeLabel="Close">
      <p className="m-0 text-sm text-slate-200">
        {isAccountRequired
          ? 'Save your account before you buy, so that you never lose what you pay for.'
          : 'Your refinery is running and your station is taking shape. Save your account so that you never lose it.'}
      </p>
      <p className="m-0 text-sm text-slate-300">
        You play as a guest, and only this browser knows your station. With an account you keep all
        your progress on any device.
      </p>
      <SaveAccountForm onSaved={() => setIsSaved(true)} />
      <footer className="flex justify-end">
        <button type="button" onClick={close} className={stationSecondaryButtonClassName}>
          Later
        </button>
      </footer>
    </Popup>
  )
}
