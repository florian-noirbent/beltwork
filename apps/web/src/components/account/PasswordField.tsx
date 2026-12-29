import { useId } from 'react'
import { stationFieldClassName, stationLabelClassName } from '../styles'

type PasswordFieldProps = {
  label: string
  value: string
  onChange: (value: string) => void
  autoComplete: 'current-password' | 'new-password'
  /** Only for a new password: one saved before the rule may be shorter. */
  minLength?: number
  maxLength?: number
  hint?: string
}

/** A required password with its label. */
export function PasswordField({ label, value, onChange, hint, ...input }: PasswordFieldProps) {
  const id = useId()
  const hintId = `${id}-hint`
  return (
    <div className="grid gap-1.5">
      <label htmlFor={id} className={stationLabelClassName}>
        {label}
      </label>
      <input
        {...input}
        id={id}
        type="password"
        required
        aria-describedby={hint === undefined ? undefined : hintId}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        className={stationFieldClassName}
      />
      {hint === undefined ? null : (
        <p id={hintId} className="m-0 text-xs text-slate-300">
          {hint}
        </p>
      )}
    </div>
  )
}
