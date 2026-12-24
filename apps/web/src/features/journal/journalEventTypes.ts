import {
  JOURNAL_EVENT_TYPE_REGISTRY,
  JOURNAL_EVENT_TYPES,
  type JournalEventType,
} from '@beltwork/contracts'

/** For an entry whose event type the journal registry does not know. */
const UNKNOWN_JOURNAL_EVENT_TYPE_LABEL = 'Archive'

/** In the order of the journal registry. */
export const JOURNAL_EVENT_TYPE_OPTIONS: readonly {
  readonly value: JournalEventType
  readonly label: string
}[] = JOURNAL_EVENT_TYPES.map((value) => ({
  value,
  label: JOURNAL_EVENT_TYPE_REGISTRY[value].label,
}))

/** The API types `event_type` as a plain string, since its column is free text. */
export function isJournalEventType(eventType: string): eventType is JournalEventType {
  return Object.hasOwn(JOURNAL_EVENT_TYPE_REGISTRY, eventType)
}

export function journalEventTypeLabel(eventType: string): string {
  return isJournalEventType(eventType)
    ? JOURNAL_EVENT_TYPE_REGISTRY[eventType].label
    : UNKNOWN_JOURNAL_EVENT_TYPE_LABEL
}
