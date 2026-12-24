import { JOURNAL_EVENT_TYPE_OPTIONS } from '../../features/journal/journalEventTypes'
import {
  defaultJournalFilters,
  hasActiveJournalFilters,
  JOURNAL_DATE_RANGE_OPTIONS,
  JOURNAL_IMPORTANCE_OPTIONS,
} from '../../features/journal/journalFilters'
import type { JournalFilters } from '../../types/app'

function toggleSelection<T extends string>(values: T[], value: T): T[] {
  return values.includes(value) ? values.filter((entry) => entry !== value) : [...values, value]
}

function FilterChips<T extends string>({
  title,
  options,
  selected,
  onSelect,
}: {
  title: string
  options: readonly { readonly value: T; readonly label: string }[]
  selected: readonly T[]
  onSelect: (value: T) => void
}) {
  return (
    <div>
      <p className="m-0 font-mono text-[11px] uppercase tracking-[0.18em] text-slate-400">
        {title}
      </p>
      <div className="mt-2 flex flex-wrap gap-2">
        {options.map((option) => {
          const isActive = selected.includes(option.value)
          return (
            <button
              key={option.value}
              type="button"
              aria-pressed={isActive}
              onClick={() => {
                onSelect(option.value)
              }}
              className={`rounded-full border px-3 py-1.5 text-xs transition disabled:cursor-not-allowed disabled:opacity-60 ${
                isActive
                  ? 'border-sky-300/35 bg-sky-400/12 text-sky-100 shadow-[0_0_18px_rgba(56,189,248,0.18)]'
                  : 'border-slate-300/10 bg-slate-950/55 text-slate-400 hover:border-slate-300/14 hover:text-slate-200'
              }`}
            >
              {option.label}
            </button>
          )
        })}
      </div>
    </div>
  )
}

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
      className="mx-5 mt-5 rounded-2xl border border-slate-300/10 bg-slate-900/35 px-4 py-4 sm:mx-7"
    >
      <div className="space-y-4">
        <div className="flex items-center justify-between gap-3">
          <span className="font-mono text-[11px] uppercase tracking-[0.24em] text-slate-400">
            Filter Deck
          </span>
          <button
            type="button"
            onClick={() => {
              onChange(defaultJournalFilters)
            }}
            disabled={!hasActiveJournalFilters(filters)}
            className="rounded-full border border-slate-300/10 bg-slate-950/55 px-3 py-1 text-xs text-slate-300 transition hover:border-slate-300/14 hover:text-slate-50 disabled:opacity-40"
          >
            Clear filters
          </button>
        </div>
        <div className="grid gap-4 lg:grid-cols-3">
          <FilterChips
            title="Date range"
            options={JOURNAL_DATE_RANGE_OPTIONS}
            selected={[filters.dateRange]}
            onSelect={(dateRange) => {
              onChange({ ...filters, dateRange })
            }}
          />
          <FilterChips
            title="Importance"
            options={JOURNAL_IMPORTANCE_OPTIONS}
            selected={filters.importance}
            onSelect={(value) => {
              onChange({ ...filters, importance: toggleSelection(filters.importance, value) })
            }}
          />
          <FilterChips
            title="Type"
            options={JOURNAL_EVENT_TYPE_OPTIONS}
            selected={filters.eventTypes}
            onSelect={(value) => {
              onChange({ ...filters, eventTypes: toggleSelection(filters.eventTypes, value) })
            }}
          />
        </div>
      </div>
    </section>
  )
}
