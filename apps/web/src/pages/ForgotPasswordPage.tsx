import { type SubmitEvent, useState } from 'react'
import { Link } from 'react-router-dom'
import { apiErrorCodeOf } from '../api/errors'
import { requestErrorMessage } from '../api/requestErrorMessage'
import { LoadingState } from '../components/feedback/StateMessages'
import { EmailUnavailable } from '../components/site/EmailUnavailable'
import { SentMessage } from '../components/site/SentMessage'
import { SitePage } from '../components/site/SitePage'
import {
  siteButtonClassName,
  siteFieldClassName,
  siteLinkClassName,
} from '../components/site/siteStyles'
import { stationLabelClassName } from '../components/styles'
import { requestPasswordReset } from '../features/auth/api'
import { useSite } from '../features/site/useSite'

export function ForgotPasswordPage() {
  const { site, hasFailed } = useSite()

  return (
    <SitePage
      title="Forgot your password?"
      intro="Enter the email of your account. We send you a link to choose a new password."
    >
      {site === null && !hasFailed ? (
        <LoadingState>Loading the form...</LoadingState>
      ) : site?.email_available === false ? (
        <EmailUnavailable what="The password reset" email={site.publisher.email} />
      ) : (
        <RequestForm />
      )}
      <p className="mt-8 mb-0 text-slate-300">
        Remember it?{' '}
        <Link to="/login" className={siteLinkClassName}>
          Log in
        </Link>
      </p>
    </SitePage>
  )
}

function RequestForm() {
  const [email, setEmail] = useState('')
  const [status, setStatus] = useState<'writing' | 'sending' | 'sent'>('writing')
  const [error, setError] = useState<string | null>(null)

  async function handleSubmit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault()
    if (status === 'sending') {
      return
    }
    setStatus('sending')
    setError(null)
    try {
      await requestPasswordReset(email)
      setStatus('sent')
    } catch (requestError) {
      setError(
        apiErrorCodeOf(requestError) === 'invalid_payload'
          ? 'Check the email address and try again.'
          : requestErrorMessage(
              requestError,
              'The link could not be requested. Check your connection and try again.',
            ),
      )
      setStatus('writing')
    }
  }

  if (status === 'sent') {
    // Never says whether the account exists, which would tell a stranger who plays.
    return (
      <SentMessage>
        If an account has this email, a link is on its way. It works for one hour.
      </SentMessage>
    )
  }

  return (
    <form onSubmit={(event) => void handleSubmit(event)} className="grid gap-5">
      <div className="grid gap-1.5">
        <label htmlFor="forgot-email" className={stationLabelClassName}>
          Email
        </label>
        <input
          id="forgot-email"
          type="email"
          autoComplete="email"
          required
          value={email}
          onChange={(event) => setEmail(event.target.value)}
          className={siteFieldClassName}
        />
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
        {status === 'sending' ? 'Sending...' : 'Send me a link'}
      </button>
    </form>
  )
}
