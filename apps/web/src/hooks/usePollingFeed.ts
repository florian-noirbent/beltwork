import { useCallback, useEffect, useRef, useState } from 'react'

export type PollingFeed<T> = {
  /** `error` when no snapshot was ever loaded. */
  status: 'loading' | 'ready' | 'error'
  /** Kept while a later poll fails. */
  snapshot: T | null
  /** Whether the last poll failed. */
  isStale: boolean
  /** Whether the snapshot is one that an earlier mount left in the cache, until a load ends. */
  isFromCache: boolean
  /**
   * Loads now and restarts the poll interval. Does nothing while the page is hidden: the feed loads
   * when it becomes visible again.
   */
  refresh: () => void
}

/** Keeps the last snapshot while no component shows the feed. */
export type SnapshotCache<T> = {
  /** `null` before the first `write`. */
  read: () => T | null
  write: (snapshot: T) => void
}

export function createSnapshotCache<T>(): SnapshotCache<T> {
  let last: T | null = null
  return {
    read: () => last,
    write: (snapshot) => {
      last = snapshot
    },
  }
}

/**
 * `showPartial` shows a first part of the answer, unless a snapshot is on screen already. It goes
 * away when the rest of the answer fails.
 */
export type FeedLoad<T> = (showPartial: (partial: T) => void) => Promise<T>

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
 *
 * With a `cache`, which must be stable, the feed starts with the snapshot of its last mount and
 * replaces it with its first load.
 */
export function usePollingFeed<T>(
  load: FeedLoad<T>,
  pollMs: number | null,
  cache?: SnapshotCache<T>,
): PollingFeed<T> {
  const [snapshot, setSnapshot] = useState<T | null>(() => cache?.read() ?? null)
  const [isFromCache, setIsFromCache] = useState(snapshot !== null)
  const [status, setStatus] = useState<PollingFeed<T>['status']>(
    snapshot === null ? 'loading' : 'ready',
  )
  const [isStale, setIsStale] = useState(false)
  /** Counts the loads, so that an answer older than the last one started is dropped. */
  const loadSequenceRef = useRef(0)
  /** Whether the snapshot is a whole answer, and not a first part of one. */
  const isWholeRef = useRef(snapshot !== null)
  const [pollRevision, setPollRevision] = useState(0)

  const loadOnce = useCallback(async () => {
    const sequence = ++loadSequenceRef.current
    try {
      const next = await load((partial) => {
        if (sequence === loadSequenceRef.current) {
          setSnapshot((current) => current ?? partial)
          setStatus('ready')
        }
      })
      if (sequence !== loadSequenceRef.current) {
        return
      }
      cache?.write(next)
      isWholeRef.current = true
      setSnapshot(next)
      setIsFromCache(false)
      setStatus('ready')
      setIsStale(false)
    } catch {
      if (sequence !== loadSequenceRef.current) {
        return
      }
      setIsStale(true)
      setIsFromCache(false)
      if (!isWholeRef.current) {
        setSnapshot(null)
        setStatus('error')
      }
    }
  }, [load, cache])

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

  return { status, snapshot, isStale, isFromCache, refresh }
}
