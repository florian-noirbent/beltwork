import type { JournalImportance } from '@beltwork/contracts'
import { journalEventTypeLabel } from '../../features/journal/journalEventTypes'
import type { JournalEventRow } from '../../types/app'

export const journalPanelClassName =
  'rounded-2xl border border-slate-300/12 bg-slate-950/50 shadow-[inset_0_1px_0_rgba(255,255,255,0.03)]'

const importanceThemeByValue: Record<
  JournalImportance,
  {
    marker: string
    badge: string
    timestamp: string
  }
> = {
  info: {
    marker: 'bg-slate-200 shadow-[0_0_18px_rgba(226,232,240,0.22)]',
    badge: 'border-slate-200/20 bg-slate-200/10 text-slate-100',
    timestamp: 'text-slate-400',
  },
  important: {
    marker: 'bg-sky-400 shadow-[0_0_24px_rgba(56,189,248,0.35)]',
    badge: 'border-sky-300/30 bg-sky-400/12 text-sky-200',
    timestamp: 'text-sky-200/80',
  },
  warning: {
    marker: 'bg-amber-400 shadow-[0_0_24px_rgba(251,191,36,0.35)]',
    badge: 'border-amber-300/30 bg-amber-400/12 text-amber-200',
    timestamp: 'text-amber-200/80',
  },
}

function formatOccurredAtParts(occurredAt: string): { date: string; time: string } {
  const parsedAt = new Date(occurredAt)
  if (Number.isNaN(parsedAt.getTime())) {
    return { date: occurredAt, time: '' }
  }

  return {
    date: parsedAt.toLocaleDateString(undefined, {
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
    }),
    time: parsedAt.toLocaleTimeString(undefined, {
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    }),
  }
}

function JournalEventCard({ event }: { event: JournalEventRow }) {
  const theme = importanceThemeByValue[event.importance]
  const occurredAt = formatOccurredAtParts(event.occurredAt)
  const categoryLabel = journalEventTypeLabel(event.eventType)

  return (
    <li className={`${journalPanelClassName} px-4 py-4 sm:px-5 sm:py-5`}>
      <article className="flex items-start gap-4">
        <div className="flex shrink-0 flex-col items-center">
          <div aria-hidden="true" className={`h-16 w-1 rounded-full ${theme.marker} sm:h-20`} />
        </div>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <span
              className={`rounded-full border px-2.5 py-1 font-mono text-[11px] uppercase tracking-[0.18em] ${theme.badge}`}
            >
              {categoryLabel}
            </span>
            <span className="font-mono text-[11px] uppercase tracking-[0.18em] text-slate-400">
              Archived transmission
            </span>
          </div>
          <p className="mt-3 text-sm leading-6 text-slate-100 sm:text-[15px]">
            {event.description}
          </p>
          <div className="mt-3 flex items-center gap-2 sm:hidden">
            <span
              className={`font-mono text-[11px] uppercase tracking-[0.18em] ${theme.timestamp}`}
            >
              {occurredAt.date}
            </span>
            <span aria-hidden="true" className="text-slate-400">
              /
            </span>
            <span className="font-mono text-sm text-slate-200">{occurredAt.time}</span>
          </div>
        </div>
        <div
          role="group"
          aria-label="Journal timestamp"
          className="hidden w-32 shrink-0 border-l border-slate-300/10 pl-4 text-right sm:block"
        >
          <p className={`m-0 font-mono text-[11px] uppercase tracking-[0.18em] ${theme.timestamp}`}>
            {occurredAt.date}
          </p>
          <p className="mt-2 font-mono text-base text-slate-100">{occurredAt.time}</p>
        </div>
      </article>
    </li>
  )
}

export function JournalEventList({ events }: { events: JournalEventRow[] }) {
  return (
    <ul className="m-0 grid list-none gap-3 p-0" aria-label="Journal events list">
      {events.map((event) => (
        <JournalEventCard key={event.id} event={event} />
      ))}
    </ul>
  )
}

export function JournalSkeletonList() {
  return (
    <div className="grid gap-3" role="status" aria-label="Loading the journal">
      {Array.from({ length: 4 }, (_, index) => (
        <div key={`journal-skeleton-${index}`} className={`${journalPanelClassName} p-4 sm:p-5`}>
          <div className="flex gap-4">
            <div className="mt-1 h-14 w-1 rounded-full bg-slate-700/70" />
            <div className="min-w-0 flex-1">
              <div className="h-4 w-20 rounded-full bg-slate-700/60" />
              <div className="mt-3 h-4 w-11/12 rounded-full bg-slate-800/80" />
              <div className="mt-2 h-4 w-8/12 rounded-full bg-slate-800/60" />
            </div>
            <div className="hidden w-28 shrink-0 sm:block">
              <div className="ml-auto h-4 w-20 rounded-full bg-slate-700/60" />
              <div className="mt-2 ml-auto h-5 w-16 rounded-full bg-slate-800/70" />
            </div>
          </div>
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
            Retry load more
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
            {isLoadingMore ? 'Recovering older transmissions...' : 'Load more'}
          </button>
        </div>
      ) : (
        <p className="text-center font-mono text-[11px] uppercase tracking-[0.24em] text-slate-400">
          End of recovered log
        </p>
      )}
    </div>
  )
}
