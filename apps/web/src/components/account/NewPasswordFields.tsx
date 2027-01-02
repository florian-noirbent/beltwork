import { t } from '@lingui/core/macro'
import { PASSWORD_MAX_LENGTH, PASSWORD_MIN_LENGTH } from '@beltwork/contracts'
import { PasswordField } from './PasswordField'
import type { NewPassword } from './useNewPassword'

type NewPasswordFieldsProps = {
  /** `Password`, or `New password` beside the current one. */
  label: string
  /** Of the second field, such as `Confirm password`. */
  confirmationLabel: string
  value: NewPassword
}

export function NewPasswordFields({ label, confirmationLabel, value }: NewPasswordFieldsProps) {
  return (
    <>
      <PasswordField
        label={label}
        autoComplete="new-password"
        minLength={PASSWORD_MIN_LENGTH}
        maxLength={PASSWORD_MAX_LENGTH}
        hint={t`${PASSWORD_MIN_LENGTH} to ${PASSWORD_MAX_LENGTH} characters.`}
        value={value.password}
        onChange={value.setPassword}
      />
      <PasswordField
        label={confirmationLabel}
        autoComplete="new-password"
        value={value.confirmation}
        onChange={value.setConfirmation}
      />
    </>
  )
}
