import { useCallback, useEffect, useRef, useState } from 'react'

/** What a polled feed holds. */
export type PollingFeed<T> = {
  /** `loading` until the first answer, then `ready`, or `error` when no snapshot was ever loaded. */
  status: 'loading' | 'ready' | 'error'
  /** The last snapshot loaded, kept while a later poll fails. */
  snapshot: T | null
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
 * Polls a snapshot while the page is visible (decision D12: polling behind one hook, so the
 * transport can change). It loads at once and then every `pollMs`, or only once when `pollMs` is
 * `null`, for data that does not change. While the page is hidden it sends no request; when it
 * becomes visible again it loads at once and polls again, unless `pollMs` is `null` and the one
 * load was already started. A failed poll keeps the last snapshot and marks it stale; the next
 * poll tries again. An answer older than the last load started is dropped.
 *
 * `load` must be stable (wrapped in `useCallback` or defined at module level): a new function
 * starts the feed over, with a load at once. The snapshot of the previous function stays until the
 * new one answers, so a caller whose data changes with `load` mounts the hook with a key instead.
 *
 * @param load Loads one snapshot.
 * @param pollMs Milliseconds between two polls, or `null` to load once (and again on `refresh`).
 * @returns The feed.
 */
export function usePollingFeed<T>(load: () => Promise<T>, pollMs: number | null): PollingFeed<T> {
  const [snapshot, setSnapshot] = useState<T | null>(null)
  const [status, setStatus] = useState<PollingFeed<T>['status']>('loading')
  const [isStale, setIsStale] = useState(false)
  /** Counts the loads, so that an answer older than the last one started is dropped. */
  const loadSequenceRef = useRef(0)
  const [pollRevision, setPollRevision] = useState(0)

  const loadOnce = useCallback(async () => {
    const sequence = ++loadSequenceRef.current
    try {
      const next = await load()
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
  }, [load])

  useEffect(() => {
    let timer: ReturnType<typeof setInterval> | null = null
    /** Whether this run of the effect started a load: a feed that does not poll loads once. */
    let hasLoaded = false

    const stop = () => {
      if (timer !== null) {
        clearInterval(timer)
        timer = null
      }
    }
    const start = () => {
      stop()
      hasLoaded = true
      void loadOnce()
      if (pollMs !== null) {
        timer = setInterval(() => {
          void loadOnce()
        }, pollMs)
      }
    }
    const handleVisibilityChange = () => {
      if (!isDocumentVisible()) {
        stop()
      } else if (pollMs !== null || !hasLoaded) {
        start()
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
  }, [loadOnce, pollMs, pollRevision])

  const refresh = useCallback(() => {
    // Restarting the effect loads at once and starts a new interval from now.
    setPollRevision((revision) => revision + 1)
  }, [])

  return { status, snapshot, isStale, refresh }
}
