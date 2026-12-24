import { useCallback, useEffect, useRef, useState } from 'react'

export type PollingFeed<T> = {
  /** `error` when no snapshot was ever loaded. */
  status: 'loading' | 'ready' | 'error'
  /** Kept while a later poll fails. */
  snapshot: T | null
  /** Whether the last poll failed. */
  isStale: boolean
  /**
   * Loads now and restarts the poll interval. Does nothing while the page is hidden: the feed loads
   * when it becomes visible again.
   */
  refresh: () => void
}

function isDocumentVisible(): boolean {
  return document.visibilityState !== 'hidden'
}

/**
 * Polls a snapshot while the page is visible. It loads at once and then every `pollMs`, or only
 * once when `pollMs` is `null`.
 *
 * `load` must be stable: a new function starts the feed over. The snapshot of the previous function
 * stays until the new one answers, so a caller whose data changes with `load` mounts the hook with
 * a key instead.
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
    /** A feed that does not poll loads once. */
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
