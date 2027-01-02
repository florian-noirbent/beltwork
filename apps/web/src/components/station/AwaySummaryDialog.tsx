import { plural, t } from '@lingui/core/macro'
import { Trans } from '@lingui/react/macro'
import type { AwaySummary } from '@beltwork/contracts'
import { useEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { onPlayerReturn } from '../../api/playerPresence'
import { useCatalog } from '../../features/catalog/useCatalog'
import { fetchAwaySummary, markAwaySummarySeen } from '../../features/journal/api'
import { flyToGauge } from '../../features/effects/gainFlight'
import { announceMoment } from '../../features/effects/gameMoments'
import { useStation } from '../../features/station/useStation'
import { formatDurationMs, formatUnits } from '../../pages/market/marketFormat'
import { CountedAmount } from '../effects/CountedAmount'
import { Popup } from '../popup/Popup'
import { stationButtonClassName } from '../styles'
import { awaySummarySections, idleItems, isAwaySummaryEmpty } from './awaySummaryModel'

/** The lines come one after the other, and a long list does not keep the player waiting. */
function revealAtMs(lineIndex: number): number {
  return 250 + Math.min(lineIndex, 12) * 110
}

/** Lets what the lines brought fly to the top bar. */
function flyAwayGains(list: Element, iconPath: (resourceKey: string) => string): void {
  const gains = [...list.querySelectorAll<HTMLElement>('[data-gains]')].flatMap((line) => {
    const { left, top, height } = line.getBoundingClientRect()
    const from = { x: left + 24, y: top + height / 2 }
    return (line.dataset.gains ?? '')
      .split(' ')
      .filter(Boolean)
      .map((good) => ({ good, from }))
  })
  gains.slice(0, MAX_FLIGHTS).forEach(({ good, from }, index) => {
    const isCredits = good === 'credits'
    flyToGauge(isCredits ? 'credits' : 'storage', {
      from,
      imagePath: isCredits ? null : iconPath(good),
      count: isCredits ? 6 : 3,
      delayMs: index * 90,
    })
  })
  if (gains.some(({ good }) => good === 'credits')) {
    announceMoment('credits.gained')
  }
  if (gains.some(({ good }) => good !== 'credits')) {
    announceMoment('goods.gained')
  }
}

const MAX_FLIGHTS = 8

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
  /** Shows all lines at once, after a tap on them. */
  const [isRevealed, setIsRevealed] = useState(false)
  /**
   * Whether closing lets the gains fly. After an absence with the page open they flew already, when
   * the wallet and the storage were read again (`HudFeedback`).
   */
  const [hasFreshGains, setHasFreshGains] = useState(true)
  const listRef = useRef<HTMLDivElement>(null)
  /** The `since` of the last summary closed here, which a read still under way must not reopen. */
  const closedSinceRef = useRef<string | null>(null)

  useEffect(() => {
    let isMounted = true
    let retryTimer: ReturnType<typeof setTimeout> | undefined
    const load = ({ canRetry, isReturn }: { canRetry: boolean; isReturn: boolean }) => {
      clearTimeout(retryTimer)
      fetchAwaySummary().then(
        (loaded) => {
          if (!isMounted || loaded === null || loaded.since === closedSinceRef.current) {
            return
          }
          setHasFreshGains(!isReturn)
          setIsRevealed(false)
          setSummary(loaded)
        },
        () => {
          if (isMounted && canRetry) {
            retryTimer = setTimeout(
              () => load({ canRetry: false, isReturn }),
              AWAY_SUMMARY_RETRY_MS,
            )
          }
        },
      )
    }
    if (document.visibilityState !== 'hidden') {
      load({ canRetry: true, isReturn: false })
    }
    const stopListening = onPlayerReturn(() => load({ canRetry: true, isReturn: true }))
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
    if (hasFreshGains && listRef.current !== null) {
      flyAwayGains(listRef.current, catalog.resources.iconPath)
    }
    closedSinceRef.current = summary.since
    markAwaySummarySeen(summary.since).catch(() => {
      // It still waits, and the next absence extends it.
      closedSinceRef.current = null
    })
    setSummary(null)
  }
  const awayMs = Date.parse(summary.until) - Date.parse(summary.since)
  const sections = awaySummarySections(summary, catalog)
  const linesBefore = (sectionIndex: number) =>
    sections.slice(0, sectionIndex).reduce((sum, { lines }) => sum + lines.length, 0)
  const isEmpty = isAwaySummaryEmpty(summary)
  const idle = isEmpty ? idleItems(station, catalog) : []

  return (
    <Popup title={t`While you were away`} onClose={close}>
      <p className="text-sm text-slate-300">
        <Trans>You were away for {formatDurationMs(awayMs)}.</Trans>{' '}
        {isEmpty
          ? t`No trip, construction or batch finished.`
          : t`Your station recorded ${plural(summary.entry_count, { one: '# journal entry', other: '# journal entries' })}.`}
      </p>

      {idle.length > 0 ? (
        <section aria-label={t`Waiting for your orders`} className="grid gap-1">
          <h3 className="text-sm font-semibold text-sky-100">
            <Trans>Waiting for your orders</Trans>
          </h3>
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

      {sections.length === 0 ? null : (
        <div ref={listRef} className="grid gap-3" onPointerDown={() => setIsRevealed(true)}>
          {sections.map((section, index) => (
            <section
              key={section.title}
              aria-label={section.title}
              className={`grid gap-1 ${isRevealed ? '' : 'animate-rise-in'}`}
              style={{ animationDelay: `${revealAtMs(linesBefore(index))}ms` }}
            >
              <h3 className="text-sm font-semibold text-sky-100">{section.title}</h3>
              <ul className="grid gap-0.5 text-sm text-slate-200">
                {section.lines.map((line, lineIndex) => {
                  const delayMs = revealAtMs(linesBefore(index) + lineIndex)
                  return (
                    <li
                      key={lineIndex}
                      data-gains={line.gains.join(' ')}
                      className={isRevealed ? '' : 'animate-rise-in'}
                      style={{ animationDelay: `${delayMs}ms` }}
                    >
                      {line.amount === null ? (
                        line.text
                      ) : (
                        <>
                          <CountedAmount
                            amount={line.amount}
                            format={formatUnits}
                            countsAfterMs={isRevealed ? null : delayMs}
                          />
                          {line.text.slice(formatUnits(line.amount).length)}
                        </>
                      )}
                    </li>
                  )
                })}
              </ul>
            </section>
          ))}
        </div>
      )}

      <footer className="flex flex-wrap items-center justify-between gap-2">
        <Link to="/journal" onClick={close} className="text-sm text-sky-200 underline">
          <Trans>Open the journal</Trans>
        </Link>
        <button type="button" onClick={close} className={stationButtonClassName}>
          <Trans>Close</Trans>
        </button>
      </footer>
    </Popup>
  )
}
