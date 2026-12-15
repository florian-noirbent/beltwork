import {
  JOURNAL_EVENT_TYPE_REGISTRY,
  JOURNAL_EVENT_TYPES,
  type JournalEventType,
} from '@beltwork/contracts'

/** Label of an entry whose event type the journal registry does not know. */
export const UNKNOWN_JOURNAL_EVENT_TYPE_LABEL = 'Archive'

/**
 * The `event_type` filter options of the journal page: every type of the journal registry, in its
 * order, with its label.
 */
export const JOURNAL_EVENT_TYPE_OPTIONS: readonly {
  readonly value: JournalEventType
  readonly label: string
}[] = JOURNAL_EVENT_TYPES.map((value) => ({
  value,
  label: JOURNAL_EVENT_TYPE_REGISTRY[value].label,
}))

/**
 * Whether a journal entry's event type is a type of the journal registry. The API types the
 * `event_type` of an entry as a plain string, since its column is free text.
 *
 * @param eventType Event type of a journal entry.
 * @returns `true` when the registry has the type.
 */
export function isJournalEventType(eventType: string): eventType is JournalEventType {
  return Object.hasOwn(JOURNAL_EVENT_TYPE_REGISTRY, eventType)
}

/**
 * The label of a journal entry's event type, from the journal registry: the badge of the entry on
 * the journal page and in the shell banners.
 *
 * @param eventType Event type of a journal entry.
 * @returns The registry's label, or `Archive` for a type the registry does not know.
 */
export function journalEventTypeLabel(eventType: string): string {
  return isJournalEventType(eventType)
    ? JOURNAL_EVENT_TYPE_REGISTRY[eventType].label
    : UNKNOWN_JOURNAL_EVENT_TYPE_LABEL
}
