import { apiRoutes } from '@beltwork/contracts'
import { callRoute } from '../../api/contractClient'
import type { JournalEventsPage, JournalFilters } from '../../types/app'
import { toJournalEventsPage } from './journalMapping'

/**
 * Joins the values of a list filter into the comma-separated form of the query string.
 *
 * @param values The selected values.
 * @returns The joined values, or `undefined` to leave the parameter out when none is selected.
 */
function serializeJournalCsvValues(values: readonly string[]): string | undefined {
  return values.length > 0 ? values.join(',') : undefined
}

/**
 * Loads one page of the player's journal, newest first. The response is parsed with the route
 * contract (see `api/contractClient.ts` for the errors this throws).
 *
 * @param filters The date range and list filters. `all` and empty lists send no parameter.
 * @param cursor The `nextCursor` of the previous page, if any.
 * @returns The page of journal rows.
 */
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
