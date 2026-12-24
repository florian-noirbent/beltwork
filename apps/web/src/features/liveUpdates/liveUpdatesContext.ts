import type { StreamEventData, StreamEventName } from '@beltwork/contracts'
import { createContext } from 'react'

/**
 * The feeds poll in every state but `open`.
 *
 * - `unavailable`: the browser has no `EventSource`, or no `LiveUpdatesProvider` is mounted.
 * - `closed`: the page is hidden, or the provider waits before it tries again.
 * - `connecting`: the stream is opening, or the browser is opening it again.
 */
export type LiveUpdatesStatus = 'unavailable' | 'closed' | 'connecting' | 'open'

export type LiveUpdateListener<Name extends StreamEventName> = (data: StreamEventData<Name>) => void

export type LiveUpdatesContextValue = {
  status: LiveUpdatesStatus
  subscribe: <Name extends StreamEventName>(
    name: Name,
    listener: LiveUpdateListener<Name>,
  ) => () => void
}

export const LiveUpdatesContext = createContext<LiveUpdatesContextValue | null>(null)
