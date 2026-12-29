import { STREAM_EVENT_NAMES, streamEventSchemas, type StreamEventName } from '@beltwork/contracts'
import { type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { parseFromApi } from '../../api/parseFromApi'
import {
  LiveUpdatesContext,
  type LiveUpdateListener,
  type LiveUpdatesContextValue,
  type LiveUpdatesStatus,
} from './liveUpdatesContext'
import { canStream, openLiveUpdates, STREAM_CLOSED, type EventStream } from './eventStream'
import { liveUpdatesRetryDelayMs } from './liveUpdatesTransport'

function isDocumentVisible(): boolean {
  return document.visibilityState !== 'hidden'
}

type LiveUpdatesProviderProps = {
  children: ReactNode
}

type Listeners = Map<StreamEventName, Set<LiveUpdateListener<StreamEventName>>>

/**
 * Holds the live update stream of the authenticated shell (ADR-0014): one stream while the
 * page is visible.
 *
 * When a stream breaks after it was open, the browser opens it again by itself. When the API
 * refuses it or the browser gives it up, the provider opens a new one after
 * `LIVE_UPDATES_RETRY_DELAYS_MS`. An event that does not parse is written to the console and
 * dropped.
 *
 * The feeds poll in every status but `open`.
 */
export function LiveUpdatesProvider({ children }: LiveUpdatesProviderProps) {
  const [status, setStatus] = useState<LiveUpdatesStatus>(() =>
    canStream() ? 'closed' : 'unavailable',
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
    if (!canStream()) {
      return
    }

    let source: EventStream | null = null
    let retryTimer: ReturnType<typeof setTimeout> | null = null
    let failures = 0

    const dispatch = (name: StreamEventName, rawData: unknown) => {
      let data: unknown
      try {
        data = JSON.parse(String(rawData))
      } catch {
        data = undefined
      }
      const parsed = parseFromApi(streamEventSchemas[name], data)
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
      const opened = openLiveUpdates()
      source = opened
      setStatus('connecting')
      opened.addEventListener('open', () => {
        failures = 0
        setStatus('open')
      })
      opened.addEventListener('error', () => {
        if (opened.readyState !== STREAM_CLOSED) {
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
        opened.addEventListener(name, (event) => {
          dispatch(name, (event as MessageEvent<unknown>).data)
        })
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
