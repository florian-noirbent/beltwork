import { useCallback, useEffect, useRef, useState } from 'react'
import { fetchMarketSnapshot } from './api'
import type { MarketSnapshot } from './marketModels'

/**
 * Milliseconds between two polls of the market feed while the page is visible. A transport
 * setting of the client (decision D12), not a game rule: a hub price moves only when someone
 * trades, and the page shows every price as an estimate.
 */
export const MARKET_FEED_POLL_MS = 10_000

/** What the market feed holds. */
export type MarketFeed = {
  /** `loading` until the first answer, then `ready`, or `error` when no snapshot was ever loaded. */
  status: 'loading' | 'ready' | 'error'
  /** The last snapshot loaded, kept while a later poll fails. */
  snapshot: MarketSnapshot | null
  /** Whether the last poll failed. A failed poll keeps the last snapshot on screen. */
  isStale: boolean
  /**
   * Loads a snapshot now, for example after a commit, and restarts the poll interval from now.
   * It does nothing while the page is hidden: the feed loads when it becomes visible again.
   */
  refresh: () => void
}

/**
 * Whether the page is visible, from the Page Visibility API.
 *
 * @returns `true` unless the document is hidden.
 */
function isDocumentVisible(): boolean {
  return document.visibilityState !== 'hidden'
}

/**
 * The data of the market page: the hubs with the player's Trade Dock, the player's trips and the
 * wallet (`fetchMarketSnapshot`). It loads them at once and then every `pollMs` while the page is
 * visible (decision D12: polling behind this hook, so the transport can change). While the page is
 * hidden it sends no request; when it becomes visible again it loads at once and polls again. A
 * failed poll keeps the last snapshot and marks it stale; the next poll tries again.
 *
 * @param pollMs Milliseconds between two polls, `MARKET_FEED_POLL_MS` by default.
 * @returns The feed.
 */
export function useMarketFeed(pollMs: number = MARKET_FEED_POLL_MS): MarketFeed {
  const [snapshot, setSnapshot] = useState<MarketSnapshot | null>(null)
  const [status, setStatus] = useState<MarketFeed['status']>('loading')
  const [isStale, setIsStale] = useState(false)
  /** Counts the loads, so that an answer older than the last one started is dropped. */
  const loadSequenceRef = useRef(0)
  const [pollRevision, setPollRevision] = useState(0)

  const load = useCallback(async () => {
    const sequence = ++loadSequenceRef.current
    try {
      const next = await fetchMarketSnapshot()
      if (sequence !== loadSequenceRef.current) {
        return
      }
      setSnapshot(next)
      setStatus('ready')
      setIsStale(false)
    } catch {
      if (sequence !== loadSequenceRef.current) {
        return
      }
      setIsStale(true)
      setStatus((current) => (current === 'ready' ? 'ready' : 'error'))
    }
  }, [])

  useEffect(() => {
    let timer: ReturnType<typeof setInterval> | null = null

    const stop = () => {
      if (timer !== null) {
        clearInterval(timer)
        timer = null
      }
    }
    const start = () => {
      stop()
      void load()
      timer = setInterval(() => {
        void load()
      }, pollMs)
    }
    const handleVisibilityChange = () => {
      if (isDocumentVisible()) {
        start()
      } else {
        stop()
      }
    }

    if (isDocumentVisible()) {
      start()
    }
    document.addEventListener('visibilitychange', handleVisibilityChange)
    return () => {
      stop()
      document.removeEventListener('visibilitychange', handleVisibilityChange)
      // Drop the answer of a load still in flight.
      loadSequenceRef.current += 1
    }
  }, [load, pollMs, pollRevision])

  const refresh = useCallback(() => {
    // Restarting the effect loads at once and starts a new interval from now.
    setPollRevision((revision) => revision + 1)
  }, [])

  return { status, snapshot, isStale, refresh }
}
