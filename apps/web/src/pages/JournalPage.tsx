import { plural, t } from '@lingui/core/macro'
import { Trans } from '@lingui/react/macro'
import {
  formatJournalFilterSummary,
  hasActiveJournalFilters,
} from '../features/journal/journalFilters'
import { type JournalEventsStatus, useJournalEvents } from '../features/journal/useJournalEvents'
import { useSeenJournal } from '../features/journal/useSeenJournal'
import {
  JournalEventList,
  JournalPaginationPanel,
  journalPanelClassName,
  JournalSkeletonList,
} from './journal/JournalEventList'
import { JournalToolbar } from './journal/JournalToolbar'

const journalPageClassName =
  'relative rounded-[28px] border border-slate-300/14 bg-[linear-gradient(160deg,rgba(5,10,18,0.96),rgba(13,22,30,0.9))] shadow-[0_24px_80px_rgba(0,0,0,0.42)] backdrop-blur-md'

function formatWindowSummary(status: JournalEventsStatus, shownCount: number): string {
  switch (status) {
    case 'loading':
      return t`Loading entries...`
    case 'empty':
      return t`No entries to show`
    case 'error':
      return t`Entries unavailable`
    case 'ready':
      return t`${plural(shownCount, { one: 'Showing latest entry', other: 'Showing latest # entries' })}`
  }
}

function JournalHeader({
  windowSummary,
  filterSummary,
}: {
  windowSummary: string
  filterSummary: string
}) {
  return (
    <header className="relative overflow-hidden rounded-t-[28px] border-b border-slate-300/12 bg-[radial-gradient(circle_at_top_left,rgba(56,189,248,0.16),transparent_34%),radial-gradient(circle_at_top_right,rgba(245,158,11,0.12),transparent_28%)] px-5 py-5 sm:px-7">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0">
          <p className="m-0 font-mono text-[11px] uppercase tracking-[0.32em] text-slate-400">
            <Trans>Station Archive</Trans>
          </p>
          <h2 className="mt-2 text-2xl font-semibold tracking-[0.08em] text-slate-50 sm:text-3xl">
            <Trans>Journal</Trans>
          </h2>
          <p className="mt-2 max-w-2xl text-sm text-slate-300">
            <Trans>
              Recovered station activity log. Recent transmissions are preserved here for review.
            </Trans>
          </p>
          <p className="mt-3 font-mono text-[11px] uppercase tracking-[0.24em] text-slate-400">
            <Trans>Filtered archive: {filterSummary}</Trans>
          </p>
        </div>
        <div className="rounded-2xl border border-slate-300/12 bg-slate-950/45 px-4 py-3 text-right shadow-[inset_0_1px_0_rgba(255,255,255,0.04)]">
          <p className="m-0 font-mono text-[11px] uppercase tracking-[0.24em] text-slate-400">
            <Trans>Archive Window</Trans>
          </p>
          <p className="mt-2 text-sm text-slate-200">{windowSummary}</p>
        </div>
      </div>
    </header>
  )
}

function JournalStatePanel({
  title,
  description,
  toneClassName,
  role,
  actionLabel,
  onAction,
}: {
  title: string
  description: string
  toneClassName: string
  /** A failure is announced at once; an empty archive is not. */
  role?: 'alert'
  actionLabel?: string
  onAction?: () => void
}) {
  return (
    <section role={role} className={`${journalPanelClassName} px-5 py-6 text-center sm:px-6`}>
      <p className={`m-0 font-mono text-[11px] uppercase tracking-[0.28em] ${toneClassName}`}>
        <Trans>Archive Notice</Trans>
      </p>
      <h3 className="mt-3 text-xl text-slate-100">{title}</h3>
      <p className="mx-auto mt-2 max-w-xl text-sm text-slate-300">{description}</p>
      {actionLabel && onAction ? (
        <button
          type="button"
          onClick={onAction}
          className="mt-5 rounded-full border border-slate-200/15 bg-slate-100/6 px-4 py-2 text-sm text-slate-100 transition hover:bg-slate-100/12"
        >
          {actionLabel}
        </button>
      ) : null}
    </section>
  )
}

export function JournalPage() {
  const {
    filters,
    changeFilters,
    events,
    status,
    reload,
    hasMore,
    isLoadingMore,
    loadMoreError,
    loadMore,
  } = useJournalEvents()
  const isNew = useSeenJournal(events)
  const activeFilters = hasActiveJournalFilters(filters)

  return (
    <section aria-label={t`Journal page`} className={journalPageClassName}>
      <JournalHeader
        windowSummary={formatWindowSummary(status, events.length)}
        filterSummary={formatJournalFilterSummary(filters)}
      />
      <JournalToolbar filters={filters} onChange={changeFilters} />
      {/* At least as tall as the longest filter list, which the shell would cut off otherwise. */}
      <div className="min-h-76 px-5 py-5 sm:px-7 sm:py-6">
        {status === 'loading' ? <JournalSkeletonList /> : null}
        {status === 'empty' ? (
          <JournalStatePanel
            title={activeFilters ? t`No matching archived events` : t`No archived events yet`}
            description={
              activeFilters
                ? t`No completed transmissions match the current archive filters. Adjust the filter deck to widen the recovered log.`
                : t`Your station has not recorded any completed transmissions. Once upgrades finish or rigs report back, the archive will populate here.`
            }
            toneClassName="text-slate-400"
          />
        ) : null}
        {status === 'error' ? (
          <JournalStatePanel
            title={t`Archive link unavailable`}
            description={t`The station could not recover its recent transmissions. Try reloading the journal to re-establish the archive feed.`}
            toneClassName="text-rose-300/80"
            role="alert"
            actionLabel={t`Reload journal`}
            onAction={reload}
          />
        ) : null}
        {status === 'ready' ? (
          <>
            <JournalEventList events={events} isNew={isNew} />
            <JournalPaginationPanel
              hasMore={hasMore}
              isLoadingMore={isLoadingMore}
              loadMoreError={loadMoreError}
              onLoadMore={() => {
                void loadMore()
              }}
            />
          </>
        ) : null}
      </div>
    </section>
  )
}
