import { t } from '@lingui/core/macro'
import type { SitePublisher } from '@beltwork/contracts'
import { useSite } from '../../features/site/useSite'

type PublisherField = keyof SitePublisher

type PublisherValueProps = { field: PublisherField }

/** One detail of the publisher, from the settings of the server. */
export function PublisherValue({ field }: PublisherValueProps) {
  const { site, hasFailed } = useSite()
  const value = site?.publisher[field] ?? null
  if (value === null) {
    return (
      <span className="text-amber-200">
        {site === null && !hasFailed
          ? t`loading...`
          : hasFailed
            ? t`could not be loaded, please reload the page`
            : t`not published yet`}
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

/** A row of these is left out until its value is known, and when none is set. */
const OPTIONAL_FIELDS: ReadonlySet<PublisherField> = new Set(['phone', 'vat_number'])

type PublisherDetailsProps = {
  rows: readonly { label: string; field: PublisherField }[]
}

export function PublisherDetails({ rows }: PublisherDetailsProps) {
  const { site } = useSite()
  const shownRows = rows.filter(
    ({ field }) => !OPTIONAL_FIELDS.has(field) || (site?.publisher[field] ?? null) !== null,
  )
  return (
    <dl>
      {shownRows.map(({ label, field }) => (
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
