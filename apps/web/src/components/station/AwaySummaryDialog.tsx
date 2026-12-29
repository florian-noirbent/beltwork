import type { AwaySummary } from '@beltwork/contracts'
import { useEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { onPlayerReturn } from '../../api/playerPresence'
import { useCatalog } from '../../features/catalog/useCatalog'
import { fetchAwaySummary, markAwaySummarySeen } from '../../features/journal/api'
import { useStation } from '../../features/station/useStation'
import { formatDurationMs, formatUnits } from '../../pages/market/marketFormat'
import { Popup } from '../popup/Popup'
import { stationButtonClassName } from '../styles'
import { awaySummarySections, idleItems, isAwaySummaryEmpty } from './awaySummaryModel'

/** Before the second attempt of a failed read. */
export const AWAY_SUMMARY_RETRY_MS = 5_000

/**
 * The "While you were away" dialog of the shell, read when it mounts and when the player comes back
 * to the page. The player marks the summary seen by closing it, so one that a reload or another tab
 * took away shows again. After an absence without any event it lists what stands idle. A read that
 * fails is tried once more, since a computer that wakes up may not have its network yet.
 */
export function AwaySummaryDialog() {
  const catalog = useCatalog()
  const station = useStation()
  const [summary, setSummary] = useState<AwaySummary | null>(null)
  /** The `since` of the last summary closed here, which a read still under way must not reopen. */
  const closedSinceRef = useRef<string | null>(null)

  useEffect(() => {
    let isMounted = true
    let retryTimer: ReturnType<typeof setTimeout> | undefined
    const load = (canRetry: boolean) => {
      clearTimeout(retryTimer)
      fetchAwaySummary().then(
        (loaded) => {
          if (!isMounted || loaded === null || loaded.since === closedSinceRef.current) {
            return
          }
          setSummary(loaded)
        },
        () => {
          if (isMounted && canRetry) {
            retryTimer = setTimeout(() => load(false), AWAY_SUMMARY_RETRY_MS)
          }
        },
      )
    }
    if (document.visibilityState !== 'hidden') {
      load(true)
    }
    const stopListening = onPlayerReturn(() => load(true))
    return () => {
      isMounted = false
      clearTimeout(retryTimer)
      stopListening()
    }
  }, [])

  if (summary === null) {
    return null
  }

  const close = () => {
    closedSinceRef.current = summary.since
    markAwaySummarySeen(summary.since).catch(() => {
      // It still waits, and the next absence extends it.
      closedSinceRef.current = null
    })
    setSummary(null)
  }
  const awayMs = Date.parse(summary.until) - Date.parse(summary.since)
  const sections = awaySummarySections(summary, catalog)
  const isEmpty = isAwaySummaryEmpty(summary)
  const idle = isEmpty ? idleItems(station, catalog) : []

  return (
    <Popup title="While you were away" onClose={close}>
      <p className="text-sm text-slate-300">
        You were away for {formatDurationMs(awayMs)}.{' '}
        {isEmpty
          ? 'No trip, construction or batch finished.'
          : `Your station recorded ${formatUnits(summary.entry_count)} ${summary.entry_count === 1 ? 'journal entry' : 'journal entries'}.`}
      </p>

      {idle.length > 0 ? (
        <section aria-label="Waiting for your orders" className="grid gap-1">
          <h3 className="text-sm font-semibold text-sky-100">Waiting for your orders</h3>
          <ul className="grid gap-0.5 text-sm text-slate-200">
            {idle.map(({ text, link }) => (
              <li key={link.to}>
                {text}
                <Link to={link.to} onClick={close} className="ml-2 text-sky-200 underline">
                  {link.label}
                </Link>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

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
    </Popup>
  )
}
