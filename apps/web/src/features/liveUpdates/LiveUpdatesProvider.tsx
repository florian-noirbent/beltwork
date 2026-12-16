import { STREAM_EVENT_NAMES, streamEventSchemas, type StreamEventName } from '@beltwork/contracts'
import { type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  LiveUpdatesContext,
  type LiveUpdateListener,
  type LiveUpdatesContextValue,
  type LiveUpdatesStatus,
} from './liveUpdatesContext'
import { liveUpdatesRetryDelayMs, liveUpdatesUrl } from './liveUpdatesTransport'

/**
 * Whether the page is visible, from the Page Visibility API.
 *
 * @returns `true` unless the document is hidden.
 */
function isDocumentVisible(): boolean {
  return document.visibilityState !== 'hidden'
}

type LiveUpdatesProviderProps = {
  children: ReactNode
}

/** Every listener of one event name. */
type Listeners = Map<StreamEventName, Set<LiveUpdateListener<StreamEventName>>>

/**
 * Holds the live update stream of the authenticated shell (roadmap item `P8-10`, ADR-0014): one
 * `EventSource` on `GET /v1/stream`, sent with the session cookie, while the page is visible.
 *
 * - It opens the stream when it mounts and whenever the page becomes visible, and closes it while
 *   the page is hidden, as the polling feeds send nothing then.
 * - When the stream breaks after it was open, the browser opens it again by itself after the
 *   `retry:` delay of the API; the status is `connecting` meanwhile. When the API refuses it, or
 *   the browser gives it up, the provider closes it and opens a new one after
 *   `LIVE_UPDATES_RETRY_DELAYS_MS`.
 * - Each event is parsed with its schema of `streamEventSchemas` and handed to the listeners of
 *   its name (`subscribe`). An event that does not parse is written to the console and dropped.
 *
 * The feeds read `status` to decide whether to poll: every state but `open` keeps the polling of
 * decision D12, so the stream only ever replaces polls, never the data's own route.
 */
export function LiveUpdatesProvider({ children }: LiveUpdatesProviderProps) {
  const [status, setStatus] = useState<LiveUpdatesStatus>(() =>
    typeof EventSource === 'undefined' ? 'unavailable' : 'closed',
  )
  const listenersRef = useRef<Listeners>(new Map())

  const subscribe = useCallback(
    <Name extends StreamEventName>(name: Name, listener: LiveUpdateListener<Name>) => {
      const listeners = listenersRef.current
      const ofName = listeners.get(name) ?? new Set()
      listeners.set(name, ofName)
      // Each listener only ever receives the data of its own name.
      const stored = listener as LiveUpdateListener<StreamEventName>
      ofName.add(stored)
      return () => {
        ofName.delete(stored)
      }
    },
    [],
  )

  useEffect(() => {
    if (typeof EventSource === 'undefined') {
      return
    }

    let source: EventSource | null = null
    let retryTimer: ReturnType<typeof setTimeout> | null = null
    let failures = 0

    const dispatch = (name: StreamEventName, rawData: unknown) => {
      let data: unknown
      try {
        data = JSON.parse(String(rawData))
      } catch {
        data = undefined
      }
      const parsed = streamEventSchemas[name].safeParse(data)
      if (!parsed.success) {
        console.error(`live update ${name} does not match its contract`, rawData)
        return
      }
      for (const listener of listenersRef.current.get(name) ?? []) {
        listener(parsed.data)
      }
    }

    const close = () => {
      source?.close()
      source = null
    }
    const cancelRetry = () => {
      if (retryTimer !== null) {
        clearTimeout(retryTimer)
        retryTimer = null
      }
    }

    const connect = () => {
      if (source !== null || retryTimer !== null || !isDocumentVisible()) {
        return
      }
      const opened = new EventSource(liveUpdatesUrl(), { withCredentials: true })
      source = opened
      setStatus('connecting')
      opened.addEventListener('open', () => {
        failures = 0
        setStatus('open')
      })
      opened.addEventListener('error', () => {
        if (opened.readyState !== EventSource.CLOSED) {
          // The browser opens it again after the `retry:` delay.
          setStatus('connecting')
          return
        }
        close()
        setStatus('closed')
        const delay = liveUpdatesRetryDelayMs(failures)
        failures += 1
        retryTimer = setTimeout(() => {
          retryTimer = null
          connect()
        }, delay)
      })
      for (const name of STREAM_EVENT_NAMES) {
        opened.addEventListener(name, (event) => dispatch(name, event.data))
      }
    }

    const handleVisibilityChange = () => {
      if (isDocumentVisible()) {
        connect()
        return
      }
      cancelRetry()
      close()
      setStatus('closed')
    }

    connect()
    document.addEventListener('visibilitychange', handleVisibilityChange)
    return () => {
      document.removeEventListener('visibilitychange', handleVisibilityChange)
      cancelRetry()
      close()
    }
  }, [])

  const value = useMemo<LiveUpdatesContextValue>(() => ({ status, subscribe }), [status, subscribe])

  return <LiveUpdatesContext.Provider value={value}>{children}</LiveUpdatesContext.Provider>
}
