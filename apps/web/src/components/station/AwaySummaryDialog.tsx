import type { AwaySummary } from '@beltwork/contracts'
import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { useCatalog } from '../../features/catalog/useCatalog'
import { fetchAwaySummary, markAwaySummarySeen } from '../../features/journal/api'
import { useDialogFocus } from '../../hooks/useDialogFocus'
import { formatDurationMs, formatUnits } from '../../pages/market/marketFormat'
import { stationButtonClassName, stationSectionTitleClassName } from '../../pages/styles'
import { awaySummarySections, isAwaySummaryEmpty } from './awaySummaryModel'

/**
 * The "While you were away" dialog of the shell (roadmap item `P8-02`). When it mounts, which is
 * once the shell has loaded the catalog, and when the tab becomes visible again, it loads the summary
 * that the API keeps waiting after an absence (`GET /v1/journal/away-summary`). When there is one, it marks it seen at once
 * (`POST /v1/journal/away-summary/seen`), so the summary is shown once per return, even if the page
 * is reloaded before the dialog is closed, and it shows the dialog unless the absence left no
 * trace. A failed request shows nothing: the journal page still lists every entry. It sits inside
 * `CatalogProvider`, for the names.
 *
 * The dialog is modal for the keyboard (`useDialogFocus`, roadmap item `P8-03`): it takes the focus
 * when it opens, Tab stays inside it, Escape closes it, and the focus then returns where it was.
 */
export function AwaySummaryDialog() {
  const catalog = useCatalog()
  const [summary, setSummary] = useState<AwaySummary | null>(null)
  const close = () => setSummary(null)
  const dialogFocusProps = useDialogFocus<HTMLElement>({ isOpen: summary !== null, onClose: close })

  useEffect(() => {
    let isMounted = true
    const load = () => {
      if (document.visibilityState === 'hidden') {
        return
      }
      fetchAwaySummary().then(
        (loaded) => {
          if (!isMounted || loaded === null) {
            return
          }
          markAwaySummarySeen(loaded.since).catch(() => undefined)
          if (!isAwaySummaryEmpty(loaded)) {
            setSummary(loaded)
          }
        },
        () => undefined,
      )
    }
    load()
    document.addEventListener('visibilitychange', load)
    return () => {
      isMounted = false
      document.removeEventListener('visibilitychange', load)
    }
  }, [])

  if (summary === null) {
    return null
  }

  const awayMs = Date.parse(summary.until) - Date.parse(summary.since)
  const sections = awaySummarySections(summary, catalog)

  return (
    <div className="fixed inset-0 z-[60] flex items-center justify-center bg-slate-950/70 p-4">
      <section
        role="dialog"
        aria-modal="true"
        aria-labelledby="away-summary-title"
        {...dialogFocusProps}
        className="grid max-h-full w-full max-w-lg gap-3 overflow-y-auto rounded-2xl outline-none border border-slate-300/18 bg-slate-900/95 p-5 shadow-2xl"
      >
        <header>
          <h2 id="away-summary-title" className={stationSectionTitleClassName}>
            While you were away
          </h2>
          <p className="text-sm text-slate-300">
            You were away for {formatDurationMs(awayMs)}. Your station recorded{' '}
            {formatUnits(summary.entry_count)}{' '}
            {summary.entry_count === 1 ? 'journal entry' : 'journal entries'}.
          </p>
        </header>

        {sections.map((section) => (
          <section key={section.title} aria-label={section.title} className="grid gap-1">
            <h3 className="text-sm font-semibold text-sky-100">{section.title}</h3>
            <ul className="grid gap-0.5 text-sm text-slate-200">
              {section.lines.map((line, index) => (
                <li key={index}>{line}</li>
              ))}
            </ul>
          </section>
        ))}

        <footer className="flex flex-wrap items-center justify-between gap-2">
          <Link to="/journal" onClick={close} className="text-sm text-sky-200 underline">
            Open the journal
          </Link>
          <button type="button" onClick={close} className={stationButtonClassName}>
            Close
          </button>
        </footer>
      </section>
    </div>
  )
}
