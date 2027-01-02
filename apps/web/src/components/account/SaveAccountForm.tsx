import { t } from '@lingui/core/macro'
import { Trans } from '@lingui/react/macro'
import { type SubmitEvent, useId, useState } from 'react'
import { LinkApple } from '../../features/auth/appleSignIn'
import { useAuthSession } from '../../features/auth/useAuthSession'
import { stationButtonClassName, stationFieldClassName, stationLabelClassName } from '../styles'
import { FormMessage } from './FormMessage'
import { LinkGoogle } from './LinkGoogle'
import { NewPasswordFields } from './NewPasswordFields'
import { PASSWORDS_DIFFER } from './passwordMessages'
import { useAccountRequest } from './useAccountRequest'
import { useNewPassword } from './useNewPassword'

/** Turns a guest into an account: an email with a password typed twice, or a Google or Apple account. */
export function SaveAccountForm({ onSaved }: { onSaved: () => void }) {
  const { updateAccount } = useAuthSession()
  const { run, isSaving, error, setError } = useAccountRequest()
  const [email, setEmail] = useState('')
  const newPassword = useNewPassword()
  const emailId = useId()

  async function handleSubmit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!newPassword.isConfirmed) {
      setError(PASSWORDS_DIFFER)
      return
    }
    if (await run(() => updateAccount({ email, password: newPassword.password }))) {
      onSaved()
    }
  }

  return (
    <div className="grid gap-4">
      <form onSubmit={(event) => void handleSubmit(event)} className="grid gap-3">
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
        <NewPasswordFields
          label={t`Password`}
          confirmationLabel={t`Confirm password`}
          value={newPassword}
        />
        <FormMessage message={error === null ? null : { kind: 'failed', text: error }} />
        <button type="submit" disabled={isSaving} className={stationButtonClassName}>
          {isSaving ? t`Saving...` : t`Save my account`}
        </button>
      </form>
      <LinkApple
        heading={
          <p className={`m-0 ${stationLabelClassName}`}>
            <Trans>Or use your Apple account</Trans>
          </p>
        }
        onLinked={onSaved}
      />
      <LinkGoogle
        heading={
          <p className={`m-0 ${stationLabelClassName}`}>
            <Trans>Or use your Google account</Trans>
          </p>
        }
        onLinked={onSaved}
      />
    </div>
  )
}
