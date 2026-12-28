import type { SitePublisher } from '@beltwork/contracts'
import { useSite } from '../../features/site/useSite'

type PublisherField = keyof SitePublisher

type PublisherValueProps = { field: PublisherField }

/** One detail of the publisher, from the settings of the server, so that none is in the code. */
export function PublisherValue({ field }: PublisherValueProps) {
  const { site, hasFailed } = useSite()
  const value = site?.publisher[field] ?? null
  if (value === null) {
    return (
      <span className="text-amber-200">
        {site === null && !hasFailed
          ? 'loading...'
          : hasFailed
            ? 'could not be loaded, please reload the page'
            : 'not published yet'}
      </span>
    )
  }
  return field === 'email' ? (
    <a href={`mailto:${value}`} className="wrap-anywhere">
      {value}
    </a>
  ) : (
    <span className="wrap-anywhere">{value}</span>
  )
}

type PublisherDetailsProps = {
  rows: readonly { label: string; field: PublisherField }[]
}

export function PublisherDetails({ rows }: PublisherDetailsProps) {
  return (
    <dl>
      {rows.map(({ label, field }) => (
        <div key={field}>
          <dt>{label}</dt>
          <dd>
            <PublisherValue field={field} />
          </dd>
        </div>
      ))}
    </dl>
  )
}
