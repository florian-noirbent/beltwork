import type { JournalDateRange, JournalImportance } from '@beltwork/contracts'
import type { JournalFilters } from '../../types/app'
import { journalEventTypeLabel } from './journalEventTypes'

type FilterOption<T extends string> = { readonly value: T; readonly label: string }

export const defaultJournalFilters: JournalFilters = {
  dateRange: 'all',
  importance: [],
  eventTypes: [],
}

export const JOURNAL_DATE_RANGE_OPTIONS: readonly FilterOption<JournalDateRange>[] = [
  { value: 'all', label: 'All' },
  { value: '24h', label: '24h' },
  { value: '7d', label: '7d' },
  { value: '30d', label: '30d' },
]

export const JOURNAL_IMPORTANCE_OPTIONS: readonly FilterOption<JournalImportance>[] = [
  { value: 'info', label: 'Info' },
  { value: 'important', label: 'Important' },
  { value: 'warning', label: 'Warning' },
]

function optionLabel<T extends string>(options: readonly FilterOption<T>[], value: T): string {
  return options.find((option) => option.value === value)?.label ?? value
}

export function hasActiveJournalFilters(filters: JournalFilters): boolean {
  return (
    filters.dateRange !== defaultJournalFilters.dateRange ||
    filters.importance.length > 0 ||
    filters.eventTypes.length > 0
  )
}

export function formatJournalFilterSummary(filters: JournalFilters): string {
  if (!hasActiveJournalFilters(filters)) {
    return 'All recorded transmissions'
  }

  return [
    filters.dateRange === defaultJournalFilters.dateRange
      ? ''
      : optionLabel(JOURNAL_DATE_RANGE_OPTIONS, filters.dateRange),
    filters.importance
      .map((importance) => optionLabel(JOURNAL_IMPORTANCE_OPTIONS, importance))
      .join(' + '),
    filters.eventTypes.map(journalEventTypeLabel).join(' + '),
  ]
    .filter((segment) => segment !== '')
    .join(', ')
}
