import {
  WITHDRAWAL_PRODUCTS,
  type WithdrawalProduct,
  type WithdrawalRequest,
  withdrawalRequestSchema,
} from '@beltwork/contracts'
import { type SubmitEvent, useEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { requestErrorMessage } from '../api/requestErrorMessage'
import { LoadingState } from '../components/feedback/StateMessages'
import { EmailUnavailable } from '../components/site/EmailUnavailable'
import { HoneypotField } from '../components/site/HoneypotField'
import { SentMessage } from '../components/site/SentMessage'
import { SitePage } from '../components/site/SitePage'
import {
  siteButtonClassName,
  siteFieldClassName,
  siteSecondaryButtonClassName,
} from '../components/site/siteStyles'
import { stationLabelClassName } from '../components/styles'
import { useAuthSession } from '../features/auth/useAuthSession'
import { requestWithdrawal } from '../features/site/api'
import { SALES_TERMS_PATH } from '../features/site/sitePaths'
import { useSite } from '../features/site/useSite'

const PRODUCT_LABELS: Record<WithdrawalProduct, string> = {
  starter_pack: 'Starter pack',
  vip: 'VIP subscription',
}

/**
 * The withdrawal function that EU law asks of an online store: a form, then a confirmation of its
 * own, then an acknowledgement by email.
 */
export function WithdrawalPage() {
  const { site, hasFailed } = useSite()

  return (
    <SitePage
      title="Withdraw from a purchase"
      intro={
        <>
          For a purchase that you may still withdraw from: VIP in its first 14 days, or a starter
          pack that was not delivered. The{' '}
          <Link to={`${SALES_TERMS_PATH}#withdrawal`}>terms of sale</Link> say who has this right.
        </>
      }
    >
      {site === null && !hasFailed ? (
        <LoadingState>Loading the form...</LoadingState>
      ) : site?.email_available === false ? (
        <EmailUnavailable what="This form" email={site.publisher.email} />
      ) : (
        <WithdrawalSteps />
      )}
    </SitePage>
  )
}

function WithdrawalSteps() {
  const { profile } = useAuthSession()
  const [name, setName] = useState('')
  const [email, setEmail] = useState(profile.email || profile.googleLinkedEmail)
  const [product, setProduct] = useState<WithdrawalProduct | null>(null)
  const [details, setDetails] = useState('')
  const [website, setWebsite] = useState('')
  const [error, setError] = useState<string | null>(null)
  /** What the buyer is asked to confirm. */
  const [request, setRequest] = useState<WithdrawalRequest | null>(null)
  const [confirmedAt, setConfirmedAt] = useState<Date | null>(null)

  function handleContinue(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault()
    // Checked here, so that the last step cannot fail on something typed in this one.
    const parsed = withdrawalRequestSchema.safeParse({
      name,
      email,
      product,
      details: details.trim() || undefined,
      website,
    })
    if (!parsed.success) {
      setError('Check your name, your email address and the product, then continue.')
      return
    }
    setError(null)
    setRequest(parsed.data)
  }

  if (request !== null && confirmedAt !== null) {
    return <Acknowledgement request={request} confirmedAt={confirmedAt} />
  }
  if (request !== null) {
    return (
      <Confirmation
        request={request}
        onBack={() => setRequest(null)}
        onConfirmed={() => setConfirmedAt(new Date())}
      />
    )
  }

  return (
    <form onSubmit={handleContinue} className="relative grid gap-5">
      <div className="grid gap-1.5">
        <label htmlFor="withdrawal-name" className={stationLabelClassName}>
          Your name
        </label>
        <input
          id="withdrawal-name"
          type="text"
          autoComplete="name"
          required
          maxLength={100}
          value={name}
          onChange={(event) => setName(event.target.value)}
          className={siteFieldClassName}
        />
      </div>

      <div className="grid gap-1.5">
        <label htmlFor="withdrawal-email" className={stationLabelClassName}>
          Email of the purchase
        </label>
        <input
          id="withdrawal-email"
          type="email"
          autoComplete="email"
          required
          maxLength={254}
          aria-describedby="withdrawal-email-hint"
          value={email}
          onChange={(event) => setEmail(event.target.value)}
          className={siteFieldClassName}
        />
        <p id="withdrawal-email-hint" className="m-0 text-sm text-slate-300">
          The one your receipt was sent to. We confirm your withdrawal there.
        </p>
      </div>

      <fieldset className="m-0 min-w-0 border-0 p-0">
        <legend className={`${stationLabelClassName} mb-1.5 p-0`}>What did you buy?</legend>
        <div className="grid gap-2 sm:grid-cols-2">
          {WITHDRAWAL_PRODUCTS.map((value) => (
            <label
              key={value}
              className="flex min-h-11 cursor-pointer items-center gap-3 rounded-lg border border-slate-400/25 bg-slate-950/70 px-3 transition-colors hover:border-slate-400/40 has-checked:border-sky-400/70"
            >
              <input
                type="radio"
                name="withdrawal-product"
                required
                checked={product === value}
                onChange={() => setProduct(value)}
                className="size-4 accent-sky-400"
              />
              {PRODUCT_LABELS[value]}
            </label>
          ))}
        </div>
      </fieldset>

      <div className="grid gap-1.5">
        <label htmlFor="withdrawal-details" className={stationLabelClassName}>
          Details that help us find it (optional)
        </label>
        <textarea
          id="withdrawal-details"
          rows={3}
          maxLength={1000}
          aria-describedby="withdrawal-details-hint"
          value={details}
          onChange={(event) => setDetails(event.target.value)}
          className={`${siteFieldClassName} resize-y`}
        />
        <p id="withdrawal-details-hint" className="m-0 text-sm text-slate-300">
          Such as the number of the receipt or your commander's name.
        </p>
      </div>

      <HoneypotField value={website} onChange={setWebsite} />

      {error === null ? null : (
        <p role="alert" className="m-0 text-rose-200">
          {error}
        </p>
      )}
      <button type="submit" className={`${siteButtonClassName} justify-self-start`}>
        Continue
      </button>
    </form>
  )
}

function RequestSummary({ request }: { request: WithdrawalRequest }) {
  const rows = [
    { label: 'Product', value: PRODUCT_LABELS[request.product] },
    { label: 'Name', value: request.name },
    { label: 'Email', value: request.email },
    ...(request.details ? [{ label: 'Details', value: request.details }] : []),
  ]
  return (
    <dl className="m-0 grid gap-3 rounded-xl border border-slate-300/14 bg-slate-900/60 p-5 sm:grid-cols-[auto_1fr] sm:gap-x-8">
      {rows.map(({ label, value }) => (
        <div key={label} className="grid gap-0.5 sm:contents">
          <dt className="text-sm text-slate-300">{label}</dt>
          <dd className="m-0 wrap-anywhere text-slate-50">{value}</dd>
        </div>
      ))}
    </dl>
  )
}

type ConfirmationProps = {
  request: WithdrawalRequest
  onBack: () => void
  onConfirmed: () => void
}

function Confirmation({ request, onBack, onConfirmed }: ConfirmationProps) {
  const [isSending, setIsSending] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const titleRef = useRef<HTMLHeadingElement>(null)

  // The button that opened this step is gone, and with it the place of the keyboard.
  useEffect(() => titleRef.current?.focus(), [])

  async function confirm() {
    setIsSending(true)
    setError(null)
    try {
      await requestWithdrawal(request)
      onConfirmed()
    } catch (requestError) {
      setError(
        requestErrorMessage(
          requestError,
          'Your withdrawal could not be sent. Check your connection and try again.',
        ),
      )
      setIsSending(false)
    }
  }

  return (
    <div className="grid gap-5">
      <h2
        ref={titleRef}
        tabIndex={-1}
        className="m-0 text-2xl font-medium text-slate-50 outline-none"
      >
        Check your request
      </h2>
      <p className="m-0 leading-relaxed text-slate-200">
        You are about to withdraw from this purchase:
      </p>
      <RequestSummary request={request} />
      {error === null ? null : (
        <p role="alert" className="m-0 text-rose-200">
          {error}
        </p>
      )}
      <div className="flex flex-wrap gap-3">
        <button
          type="button"
          disabled={isSending}
          onClick={() => void confirm()}
          className={siteButtonClassName}
        >
          {isSending ? 'Sending...' : 'Confirm withdrawal'}
        </button>
        <button
          type="button"
          disabled={isSending}
          onClick={onBack}
          className={siteSecondaryButtonClassName}
        >
          Change something
        </button>
      </div>
    </div>
  )
}

type AcknowledgementProps = {
  request: WithdrawalRequest
  confirmedAt: Date
}

function Acknowledgement({ request, confirmedAt }: AcknowledgementProps) {
  return (
    <div className="grid gap-5">
      <SentMessage>
        We received your withdrawal on{' '}
        <time dateTime={confirmedAt.toISOString()}>
          {confirmedAt.toLocaleString('en-GB', { dateStyle: 'long', timeStyle: 'short' })}
        </time>
        . An email that confirms it is on its way to{' '}
        <span className="wrap-anywhere text-slate-50">{request.email}</span>.
      </SentMessage>
      <RequestSummary request={request} />
    </div>
  )
}
