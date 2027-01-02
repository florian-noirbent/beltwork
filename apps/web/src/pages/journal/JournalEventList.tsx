import { t } from '@lingui/core/macro'
import { Trans } from '@lingui/react/macro'
import type { JournalImportance } from '@beltwork/contracts'
import { journalEventTypeLabel } from '../../features/journal/journalEventTypes'
import type { JournalEventRow } from '../../types/app'
import { dateLocale } from '../../i18n/format'

export const journalPanelClassName =
  'rounded-2xl border border-slate-300/12 bg-slate-950/50 shadow-[inset_0_1px_0_rgba(255,255,255,0.03)]'

const importanceThemeByValue: Record<
  JournalImportance,
  {
    marker: string
    label: string
  }
> = {
  info: {
    marker: 'bg-slate-200 shadow-[0_0_18px_rgba(226,232,240,0.22)]',
    label: 'text-slate-100',
  },
  important: {
    marker: 'bg-sky-400 shadow-[0_0_24px_rgba(56,189,248,0.35)]',
    label: 'text-sky-200',
  },
  warning: {
    marker: 'bg-amber-400 shadow-[0_0_24px_rgba(251,191,36,0.35)]',
    label: 'text-amber-200',
  },
}

function formatOccurredAtParts(occurredAt: string): { date: string; time: string } {
  const parsedAt = new Date(occurredAt)
  if (Number.isNaN(parsedAt.getTime())) {
    return { date: occurredAt, time: '' }
  }

  return {
    date: parsedAt.toLocaleDateString(dateLocale(), {
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
    }),
    time: parsedAt.toLocaleTimeString(dateLocale(), {
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    }),
  }
}

/** One line on a wide screen; on a phone the description goes under the type and the time. */
const journalRowClassName =
  'relative flex flex-wrap items-baseline gap-x-4 gap-y-0.5 py-2 pr-3 pl-4 sm:flex-nowrap sm:pr-4'
const journalMarkerClassName = 'absolute inset-y-2 left-1.5 w-0.5 rounded-full'

function JournalEventItem({ event, isNew }: { event: JournalEventRow; isNew: boolean }) {
  const theme = importanceThemeByValue[event.importance]
  const occurredAt = formatOccurredAtParts(event.occurredAt)

  return (
    <li>
      <article className={`${journalRowClassName} ${isNew ? 'animate-entry-new' : ''}`}>
        <div aria-hidden="true" className={`${journalMarkerClassName} ${theme.marker}`} />
        <span
          className={`shrink-0 font-mono text-[11px] uppercase tracking-[0.12em] sm:w-36 ${theme.label}`}
        >
          {journalEventTypeLabel(event.eventType)}
        </span>
        <p className="order-last m-0 w-full min-w-0 text-sm leading-5 text-slate-100 sm:order-none sm:w-auto sm:flex-1">
          {event.description}
        </p>
        <div
          role="group"
          aria-label={t`Journal timestamp`}
          className="ml-auto flex shrink-0 gap-2 font-mono text-[11px] text-slate-400"
        >
          <span>{occurredAt.date}</span>
          <span className="text-slate-200">{occurredAt.time}</span>
        </div>
      </article>
    </li>
  )
}

const journalListClassName = `bw-stagger ${journalPanelClassName} m-0 list-none divide-y divide-slate-300/10 p-0`

type JournalEventListProps = {
  events: JournalEventRow[]
  /** Whether the player sees the entry for the first time. */
  isNew: (event: JournalEventRow) => boolean
}

export function JournalEventList({ events, isNew }: JournalEventListProps) {
  return (
    <ul className={journalListClassName} aria-label={t`Journal events list`}>
      {events.map((event) => (
        <JournalEventItem key={event.id} event={event} isNew={isNew(event)} />
      ))}
    </ul>
  )
}

export function JournalSkeletonList() {
  return (
    <div className={journalListClassName} role="status" aria-label={t`Loading the journal`}>
      {Array.from({ length: 8 }, (_, index) => (
        <div key={`journal-skeleton-${index}`} className={journalRowClassName}>
          <div className={`${journalMarkerClassName} bg-slate-700/70`} />
          <div className="h-5 w-24 rounded-full bg-slate-700/60 sm:w-36" />
          <div className="order-last h-5 w-full rounded-full bg-slate-800/80 sm:order-none sm:w-auto sm:flex-1" />
          <div className="ml-auto h-5 w-28 rounded-full bg-slate-800/70" />
        </div>
      ))}
    </div>
  )
}

export function JournalPaginationPanel({
  hasMore,
  isLoadingMore,
  loadMoreError,
  onLoadMore,
}: {
  hasMore: boolean
  isLoadingMore: boolean
  loadMoreError: string | null
  onLoadMore: () => void
}) {
  return (
    <div className="mt-5">
      {loadMoreError ? (
        <div
          role="alert"
          className={`${journalPanelClassName} mb-3 flex flex-wrap items-center justify-between gap-3 px-4 py-3`}
        >
          <p className="m-0 text-sm text-rose-200/90">{loadMoreError}</p>
          <button
            type="button"
            onClick={onLoadMore}
            className="rounded-full border border-rose-300/20 bg-rose-400/10 px-4 py-2 text-sm text-rose-100 transition hover:bg-rose-400/16"
          >
            <Trans>Retry load more</Trans>
          </button>
        </div>
      ) : null}
      {hasMore ? (
        <div className="flex justify-center">
          <button
            type="button"
            onClick={onLoadMore}
            disabled={isLoadingMore}
            className="rounded-full border border-slate-300/14 bg-slate-900/60 px-5 py-2.5 text-sm text-slate-100 transition hover:border-slate-300/24 hover:bg-slate-900/75"
          >
            {isLoadingMore ? t`Recovering older transmissions...` : t`Load more`}
          </button>
        </div>
      ) : (
        <p className="text-center font-mono text-[11px] uppercase tracking-[0.24em] text-slate-400">
          <Trans>End of recovered log</Trans>
        </p>
      )}
    </div>
  )
}
