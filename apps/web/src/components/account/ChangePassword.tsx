import { t } from '@lingui/core/macro'
import { Trans } from '@lingui/react/macro'
import { type SubmitEvent, useId, useState } from 'react'
import { Link } from 'react-router-dom'
import { isEmailUnknown } from '../../features/auth/signInText'
import { useAuthSession } from '../../features/auth/useAuthSession'
import { FORGOT_PASSWORD_PATH } from '../../features/site/sitePaths'
import { Popup } from '../popup/Popup'
import {
  stationButtonClassName,
  stationFieldClassName,
  stationLabelClassName,
  stationSecondaryButtonClassName,
} from '../styles'
import { FormMessage } from './FormMessage'
import { NewPasswordFields } from './NewPasswordFields'
import { PasswordField } from './PasswordField'
import { PASSWORDS_DIFFER } from './passwordMessages'
import { useAccountRequest } from './useAccountRequest'
import { useNewPassword } from './useNewPassword'

/** Changes the password in a popup, or sets the first one of a player who only uses Google or Apple. */
export function ChangePassword() {
  const { profile } = useAuthSession()
  const [isOpen, setIsOpen] = useState(false)
  const [savedText, setSavedText] = useState<string | null>(null)

  return (
    <div className="grid gap-2">
      <button
        type="button"
        aria-haspopup="dialog"
        onClick={() => {
          setSavedText(null)
          setIsOpen(true)
        }}
        className={`${stationSecondaryButtonClassName} w-fit`}
      >
        {profile.hasPassword ? t`Change password` : t`Set a password`}
      </button>
      <FormMessage message={savedText === null ? null : { kind: 'saved', text: savedText }} />
      {isOpen ? (
        <ChangePasswordPopup
          onClose={() => setIsOpen(false)}
          onSaved={(text) => {
            setIsOpen(false)
            setSavedText(text)
          }}
        />
      ) : null}
    </div>
  )
}

type ChangePasswordPopupProps = { onClose: () => void; onSaved: (text: string) => void }

function ChangePasswordPopup({ onClose, onSaved }: ChangePasswordPopupProps) {
  const { profile, updateAccount } = useAuthSession()
  const { run, isSaving, error, setError } = useAccountRequest()
  // The profile changes before the popup closes.
  const [hadPassword] = useState(profile.hasPassword)
  const [currentPassword, setCurrentPassword] = useState('')
  const newPassword = useNewPassword()
  const [needsEmail] = useState(!profile.hasPassword && isEmailUnknown(profile.email))
  const [email, setEmail] = useState(profile.email)
  const emailId = useId()

  async function handleSubmit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!newPassword.isConfirmed) {
      setError(PASSWORDS_DIFFER)
      return
    }
    // The API takes the email and the password only together.
    const isSaved = await run(() =>
      updateAccount({
        email,
        password: newPassword.password,
        ...(hadPassword ? { current_password: currentPassword } : {}),
      }),
    )
    if (isSaved) {
      onSaved(
        hadPassword
          ? t`Your password is changed. Your other devices are signed out.`
          : t`Your password is set. Your other devices are signed out.`,
      )
    }
  }

  return (
    <Popup title={hadPassword ? t`Change your password` : t`Set a password`} onClose={onClose}>
      <form onSubmit={(event) => void handleSubmit(event)} className="grid gap-3">
        {needsEmail ? (
          <div className="grid gap-1.5">
            <label htmlFor={emailId} className={stationLabelClassName}>
              <Trans>Email</Trans>
            </label>
            <input
              id={emailId}
              type="email"
              autoComplete="email"
              required
              value={email}
              onChange={(event) => setEmail(event.target.value)}
              className={stationFieldClassName}
            />
          </div>
        ) : (
          // Tells a password manager which account the new password is for.
          <input type="email" autoComplete="username" readOnly hidden value={email} />
        )}
        {hadPassword ? (
          <>
            <PasswordField
              label={t`Current password`}
              autoComplete="current-password"
              value={currentPassword}
              onChange={setCurrentPassword}
            />
            <Link
              to={FORGOT_PASSWORD_PATH}
              className="justify-self-start text-sm text-sky-200 underline underline-offset-4 hover:text-sky-100"
            >
              <Trans>Forgot your password?</Trans>
            </Link>
          </>
        ) : (
          <p className="m-0 text-sm text-slate-200">
            <Trans>
              With a password you can also sign in with {needsEmail ? t`this email` : email}, on any
              device.
            </Trans>
          </p>
        )}
        <NewPasswordFields
          label={t`New password`}
          confirmationLabel={t`Confirm new password`}
          value={newPassword}
        />
        <FormMessage message={error === null ? null : { kind: 'failed', text: error }} />
        <footer className="flex flex-wrap justify-end gap-2">
          <button type="button" onClick={onClose} className={stationSecondaryButtonClassName}>
            <Trans>Cancel</Trans>
          </button>
          <button type="submit" disabled={isSaving} className={stationButtonClassName}>
            {isSaving ? t`Saving...` : t`Save new password`}
          </button>
        </footer>
      </form>
    </Popup>
  )
}
