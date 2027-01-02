import { t } from '@lingui/core/macro'
import { Trans } from '@lingui/react/macro'
import { PASSWORD_MAX_LENGTH, PASSWORD_MIN_LENGTH } from '@beltwork/contracts'
import { type SubmitEvent, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { apiErrorCodeOf } from '../api/errors'
import { requestErrorMessage } from '../api/requestErrorMessage'
import { SitePage } from '../components/site/SitePage'
import { siteButtonClassName, siteFieldClassName } from '../components/site/siteStyles'
import { stationLabelClassName } from '../components/styles'
import { useAuthSession } from '../features/auth/useAuthSession'
import { FORGOT_PASSWORD_PATH } from '../features/site/sitePaths'
import { useHashToken } from '../hooks/useHashToken'

/** Opened by the link of the reset email, `/reset-password#token=...`. */
export function ResetPasswordPage() {
  const token = useHashToken()

  return (
    <SitePage title={t`Choose a new password`}>
      {token === null ? <InvalidLink /> : <ResetForm key={token} token={token} />}
    </SitePage>
  )
}

function InvalidLink() {
  return (
    <div className="grid justify-items-start gap-5">
      <p role="alert" className="m-0 text-lg leading-relaxed text-slate-100">
        <Trans>This link is no longer valid. A link works once, for one hour.</Trans>
      </p>
      <Link to={FORGOT_PASSWORD_PATH} className={siteButtonClassName}>
        <Trans>Request a new link</Trans>
      </Link>
    </div>
  )
}

function ResetForm({ token }: { token: string }) {
  const { resetPassword } = useAuthSession()
  const navigate = useNavigate()
  const [password, setPassword] = useState('')
  const [status, setStatus] = useState<'writing' | 'sending' | 'invalid'>('writing')
  const [error, setError] = useState<string | null>(null)

  async function handleSubmit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault()
    if (status === 'sending') {
      return
    }
    setStatus('sending')
    setError(null)
    try {
      await resetPassword(token, password)
      navigate('/station', { replace: true })
    } catch (resetError) {
      const code = apiErrorCodeOf(resetError)
      if (code === 'invalid_reset_token' || code === 'player_not_found') {
        setStatus('invalid')
        return
      }
      setError(
        code === 'invalid_payload'
          ? t`The password needs ${PASSWORD_MIN_LENGTH} to ${PASSWORD_MAX_LENGTH} characters.`
          : requestErrorMessage(
              resetError,
              t`Your password could not be changed. Check your connection and try again.`,
            ),
      )
      setStatus('writing')
    }
  }

  if (status === 'invalid') {
    return <InvalidLink />
  }

  return (
    <form onSubmit={(event) => void handleSubmit(event)} className="grid gap-5">
      <div className="grid gap-1.5">
        <label htmlFor="reset-password" className={stationLabelClassName}>
          <Trans>New password</Trans>
        </label>
        <input
          id="reset-password"
          type="password"
          autoComplete="new-password"
          required
          minLength={PASSWORD_MIN_LENGTH}
          maxLength={PASSWORD_MAX_LENGTH}
          aria-describedby="reset-password-rule"
          value={password}
          onChange={(event) => setPassword(event.target.value)}
          className={siteFieldClassName}
        />
        <p id="reset-password-rule" className="m-0 text-sm text-slate-300">
          <Trans>
            {PASSWORD_MIN_LENGTH} to {PASSWORD_MAX_LENGTH} characters. Saving signs you out on your
            other devices.
          </Trans>
        </p>
      </div>
      {error === null ? null : (
        <p role="alert" className="m-0 text-rose-200">
          {error}
        </p>
      )}
      <button
        type="submit"
        disabled={status === 'sending'}
        className={`${siteButtonClassName} justify-self-start`}
      >
        {status === 'sending' ? t`Saving...` : t`Save and open my station`}
      </button>
    </form>
  )
}
