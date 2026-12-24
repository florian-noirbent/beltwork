import { apiRoutes, type AwaySummary } from '@beltwork/contracts'
import { callRoute } from '../../api/contractClient'
import type { JournalEventsPage, JournalFilters } from '../../types/app'
import { toJournalEventsPage } from './journalMapping'

function serializeJournalCsvValues(values: readonly string[]): string | undefined {
  return values.length > 0 ? values.join(',') : undefined
}

/** Newest first. */
export async function fetchJournalEvents(
  filters: JournalFilters,
  cursor?: string | null,
): Promise<JournalEventsPage> {
  const payload = await callRoute(apiRoutes.journal.listEvents, {
    query: {
      date_range: filters.dateRange !== 'all' ? filters.dateRange : undefined,
      importance: serializeJournalCsvValues(filters.importance),
      event_type: serializeJournalCsvValues(filters.eventTypes),
      cursor: cursor || undefined,
    },
  })

  return toJournalEventsPage(payload)
}

/** `null` when none is waiting. */
export async function fetchAwaySummary(): Promise<AwaySummary | null> {
  const payload = await callRoute(apiRoutes.journal.awaySummary)
  return payload.summary
}

export async function markAwaySummarySeen(since: string): Promise<boolean> {
  const payload = await callRoute(apiRoutes.journal.awaySummarySeen, { body: { since } })
  return payload.cleared
}
