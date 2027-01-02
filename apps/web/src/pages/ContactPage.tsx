import { t } from '@lingui/core/macro'
import { Trans } from '@lingui/react/macro'
import {
  CONTACT_MESSAGE_MAX_LENGTH,
  CONTACT_TOPICS,
  type ContactTopic,
  type SitePublisher,
} from '@beltwork/contracts'
import { type SubmitEvent, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { apiErrorCodeOf } from '../api/errors'
import { requestErrorMessage } from '../api/requestErrorMessage'
import { LoadingState } from '../components/feedback/StateMessages'
import { EmailUnavailable } from '../components/site/EmailUnavailable'
import { HoneypotField } from '../components/site/HoneypotField'
import { SentMessage } from '../components/site/SentMessage'
import { SitePage } from '../components/site/SitePage'
import {
  siteButtonClassName,
  siteFieldClassName,
  siteLinkClassName,
  siteSecondaryButtonClassName,
} from '../components/site/siteStyles'
import { stationLabelClassName } from '../components/styles'
import { useAuthSession } from '../features/auth/useAuthSession'
import { sendContactMessage } from '../features/site/api'
import { useSite } from '../features/site/useSite'

const TOPIC_LABELS: Record<ContactTopic, string> = {
  question: t`A question about the game`,
  bug: t`Something does not work`,
  account: t`My account`,
  purchase: t`A purchase`,
  report: t`Report a player or a chat message`,
  privacy: t`Privacy and my data`,
  other: t`Something else`,
}

/** The counter shows once fewer characters are left. */
const COUNTER_FROM_LEFT = 400

function topicOf(value: string | null): ContactTopic {
  return CONTACT_TOPICS.find((topic) => topic === value) ?? 'question'
}

export function ContactPage() {
  const { site, hasFailed } = useSite()

  return (
    <SitePage
      title={t`Contact`}
      intro={t`A question, a bug, a player to report? Write to us and we answer by email.`}
    >
      {site === null && !hasFailed ? (
        <LoadingState>
          <Trans>Loading the form...</Trans>
        </LoadingState>
      ) : site?.email_available === false ? (
        <EmailUnavailable
          text={t`The contact form isn't available yet.`}
          email={site.publisher.email}
        />
      ) : (
        <ContactForm publisherEmail={site?.publisher.email ?? null} />
      )}
    </SitePage>
  )
}

function contactErrorMessage(error: unknown): string {
  return apiErrorCodeOf(error) === 'invalid_payload'
    ? t`Check your email address and your message, then send it again.`
    : requestErrorMessage(
        error,
        t`Your message could not be sent. Check your connection and try again.`,
      )
}

function ContactForm({ publisherEmail }: { publisherEmail: SitePublisher['email'] }) {
  const { profile } = useAuthSession()
  const [searchParams] = useSearchParams()
  const [topic, setTopic] = useState(() => topicOf(searchParams.get('topic')))
  const [name, setName] = useState('')
  const [email, setEmail] = useState(profile.email || profile.googleLinkedEmail)
  const [message, setMessage] = useState('')
  const [website, setWebsite] = useState('')
  const [status, setStatus] = useState<'writing' | 'sending' | 'sent'>('writing')
  const [error, setError] = useState<string | null>(null)
  const charactersLeft = CONTACT_MESSAGE_MAX_LENGTH - message.length

  async function handleSubmit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault()
    if (status === 'sending') {
      return
    }
    setStatus('sending')
    setError(null)
    try {
      await sendContactMessage({ topic, name: name.trim() || undefined, email, message, website })
      setStatus('sent')
    } catch (sendError) {
      // The form keeps what was typed.
      setError(contactErrorMessage(sendError))
      setStatus('writing')
    }
  }

  if (status === 'sent') {
    return (
      <div className="grid justify-items-start gap-5">
        <SentMessage>
          <Trans>
            Thank you, your message is sent. We answer at{' '}
            <span className="wrap-anywhere text-slate-50">{email}</span>.
          </Trans>
        </SentMessage>
        <button
          type="button"
          className={siteSecondaryButtonClassName}
          onClick={() => {
            setMessage('')
            setStatus('writing')
          }}
        >
          <Trans>Write another message</Trans>
        </button>
      </div>
    )
  }

  return (
    <form onSubmit={(event) => void handleSubmit(event)} className="relative grid gap-5">
      <div className="grid gap-1.5">
        <label htmlFor="contact-topic" className={stationLabelClassName}>
          <Trans>What is it about?</Trans>
        </label>
        <select
          id="contact-topic"
          value={topic}
          onChange={(event) => setTopic(topicOf(event.target.value))}
          className={siteFieldClassName}
        >
          {CONTACT_TOPICS.map((value) => (
            <option key={value} value={value}>
              {TOPIC_LABELS[value]}
            </option>
          ))}
        </select>
      </div>

      <div className="grid gap-1.5">
        <label htmlFor="contact-name" className={stationLabelClassName}>
          <Trans>Your name (optional)</Trans>
        </label>
        <input
          id="contact-name"
          type="text"
          autoComplete="name"
          maxLength={100}
          value={name}
          onChange={(event) => setName(event.target.value)}
          className={siteFieldClassName}
        />
      </div>

      <div className="grid gap-1.5">
        <label htmlFor="contact-email" className={stationLabelClassName}>
          <Trans>Your email</Trans>
        </label>
        <input
          id="contact-email"
          type="email"
          autoComplete="email"
          required
          maxLength={254}
          value={email}
          onChange={(event) => setEmail(event.target.value)}
          className={siteFieldClassName}
        />
      </div>

      <div className="grid gap-1.5">
        <label htmlFor="contact-message" className={stationLabelClassName}>
          <Trans>Your message</Trans>
        </label>
        <textarea
          id="contact-message"
          required
          rows={8}
          maxLength={CONTACT_MESSAGE_MAX_LENGTH}
          aria-describedby="contact-message-hint"
          value={message}
          onChange={(event) => setMessage(event.target.value)}
          className={`${siteFieldClassName} resize-y`}
        />
        <p id="contact-message-hint" className="m-0 min-h-5 text-sm text-slate-300">
          {charactersLeft <= COUNTER_FROM_LEFT
            ? t`${charactersLeft} characters left`
            : topic === 'report'
              ? t`Tell us the commander's name, what was said, and when.`
              : null}
        </p>
      </div>

      <HoneypotField value={website} onChange={setWebsite} />

      {error === null ? null : (
        <p role="alert" className="m-0 text-rose-200">
          {error}
          {publisherEmail === null ? null : (
            <>
              {' '}
              <Trans>
                You can also write to{' '}
                <a
                  href={`mailto:${publisherEmail}`}
                  className={`${siteLinkClassName} wrap-anywhere`}
                >
                  {publisherEmail}
                </a>
                .
              </Trans>
            </>
          )}
        </p>
      )}
      <button
        type="submit"
        disabled={status === 'sending'}
        className={`${siteButtonClassName} justify-self-start`}
      >
        {status === 'sending' ? t`Sending...` : t`Send`}
      </button>
    </form>
  )
}
