import type { JournalEventsResponse } from '@beltwork/contracts'
import type { JournalEventsPage } from '../../types/app'
import { journalText } from './journalText'

export function toJournalEventsPage(payload: JournalEventsResponse): JournalEventsPage {
  return {
    events: payload.events.map((event) => ({
      id: event.id,
      eventType: event.event_type,
      importance: event.importance,
      description: journalText(event),
      metadata: event.metadata,
      occurredAt: event.occurred_at,
    })),
    nextCursor: payload.next_cursor,
  }
}
