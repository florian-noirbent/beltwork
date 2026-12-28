import { useState } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import {
  rememberSaveAccountReminder,
  wasSaveAccountReminderClosed,
} from '../../features/auth/saveAccountReminder'
import { useAuthSession } from '../../features/auth/useAuthSession'
import { useRunsObjectiveBlueprint } from '../../features/objectives/useRunsObjectiveBlueprint'
import { useShop } from '../../features/shop/useShop'
import { Popup } from '../popup/Popup'
import { stationButtonClassName, stationSecondaryButtonClassName } from '../styles'

const ACCOUNT_PATH = '/account'

/**
 * Asks a guest to save their account: once when they start to refine metal, and each time they try
 * to buy.
 */
export function SaveAccountPopup() {
  const { profile } = useAuthSession()
  const { isAccountRequired, dismissAccountRequirement } = useShop()
  const { pathname } = useLocation()
  const navigate = useNavigate()
  const [wasClosed, setWasClosed] = useState(() => wasSaveAccountReminderClosed(profile.id))
  const canRemind = profile.authType === 'guest' && !wasClosed && pathname !== ACCOUNT_PATH
  const isReminderDue = useRunsObjectiveBlueprint(canRemind)

  if (!isAccountRequired && !isReminderDue) {
    return null
  }

  const close = () => {
    rememberSaveAccountReminder(profile.id)
    setWasClosed(true)
    dismissAccountRequirement()
  }
  return (
    <Popup title="Save your account" onClose={close}>
      <p className="m-0 text-sm text-slate-200">
        {isAccountRequired
          ? 'Save your account before you buy, so that you never lose what you pay for.'
          : 'Your refinery is running and your station is taking shape. Save your account so that you never lose it.'}
      </p>
      <p className="m-0 text-sm text-slate-300">
        You play as a guest, and only this browser knows your station. Add an email and a password,
        or link a Google account, and you keep all your progress on any device.
      </p>
      <footer className="flex flex-wrap justify-end gap-2">
        <button type="button" onClick={close} className={stationSecondaryButtonClassName}>
          Later
        </button>
        <button
          type="button"
          onClick={() => {
            close()
            navigate(ACCOUNT_PATH)
          }}
          className={stationButtonClassName}
        >
          Save my account
        </button>
      </footer>
    </Popup>
  )
}
