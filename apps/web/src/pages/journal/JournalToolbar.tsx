import { UiIcon } from '../../components/icons/UiIcon'
import { JOURNAL_EVENT_TYPE_OPTIONS } from '../../features/journal/journalEventTypes'
import {
  defaultJournalFilters,
  hasActiveJournalFilters,
  JOURNAL_DATE_RANGE_OPTIONS,
  JOURNAL_IMPORTANCE_OPTIONS,
} from '../../features/journal/journalFilters'
import type { JournalFilters } from '../../types/app'
import { FilterDropdown } from './FilterDropdown'

function toggleSelection<T extends string>(values: T[], value: T): T[] {
  return values.includes(value) ? values.filter((entry) => entry !== value) : [...values, value]
}

/** The filters and the button that clears them, on one line at every width. */
export function JournalToolbar({
  filters,
  onChange,
}: {
  filters: JournalFilters
  onChange: (filters: JournalFilters) => void
}) {
  return (
    <section
      aria-label="Journal toolbar"
      className="relative z-10 mx-3 mt-4 flex items-center gap-2 sm:mx-7"
    >
      <FilterDropdown
        title="Date"
        options={JOURNAL_DATE_RANGE_OPTIONS}
        selected={[filters.dateRange]}
        isMultiple={false}
        neutralValue={defaultJournalFilters.dateRange}
        align="left"
        onSelect={(dateRange) => {
          onChange({ ...filters, dateRange })
        }}
      />
      <FilterDropdown
        title="Importance"
        options={JOURNAL_IMPORTANCE_OPTIONS}
        selected={filters.importance}
        isMultiple
        align="left"
        onSelect={(value) => {
          onChange({ ...filters, importance: toggleSelection(filters.importance, value) })
        }}
      />
      <FilterDropdown
        title="Type"
        options={JOURNAL_EVENT_TYPE_OPTIONS}
        selected={filters.eventTypes}
        isMultiple
        align="right"
        onSelect={(value) => {
          onChange({ ...filters, eventTypes: toggleSelection(filters.eventTypes, value) })
        }}
      />
      <button
        type="button"
        aria-label="Clear filters"
        onClick={() => {
          onChange(defaultJournalFilters)
        }}
        disabled={!hasActiveJournalFilters(filters)}
        className="flex shrink-0 cursor-pointer items-center gap-1.5 rounded-lg border border-slate-300/15 bg-slate-950/55 px-2.5 py-2 text-xs text-slate-300 transition hover:text-slate-50 disabled:cursor-default disabled:opacity-40"
      >
        <UiIcon name="close" className="size-4 sm:size-3.5" />
        <span className="max-sm:hidden">Clear filters</span>
      </button>
    </section>
  )
}
