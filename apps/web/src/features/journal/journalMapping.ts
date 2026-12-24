import type { JournalEventsResponse } from '@beltwork/contracts'
import type { JournalEventsPage } from '../../types/app'

export function toJournalEventsPage(payload: JournalEventsResponse): JournalEventsPage {
  return {
    events: payload.events.map((event) => ({
      id: event.id,
      eventType: event.event_type,
      importance: event.importance,
      description: event.description,
      occurredAt: event.occurred_at,
    })),
    nextCursor: payload.next_cursor,
  }
}
