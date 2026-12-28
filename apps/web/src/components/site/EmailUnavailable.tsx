import { siteLinkClassName } from './siteStyles'

type EmailUnavailableProps = {
  /** Such as "The contact form". */
  what: string
  /** Of the publisher. `null` when none is set. */
  email: string | null
}

/** In place of a form that needs the server to send an email, while it cannot. */
export function EmailUnavailable({ what, email }: EmailUnavailableProps) {
  return (
    <p className="m-0 rounded-xl border border-slate-300/14 bg-slate-900/60 p-5 leading-relaxed text-slate-200">
      {what} isn't available yet.
      {email === null ? (
        ' Please come back later.'
      ) : (
        <>
          {' '}
          Write to us at{' '}
          <a href={`mailto:${email}`} className={`${siteLinkClassName} wrap-anywhere`}>
            {email}
          </a>{' '}
          instead.
        </>
      )}
    </p>
  )
}
