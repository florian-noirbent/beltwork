import type { StreamEventData, StreamEventName } from '@beltwork/contracts'
import { createContext } from 'react'

/**
 * The state of the live update stream (`GET /v1/stream`, ADR-0014):
 *
 * - `unavailable`: the browser has no `EventSource`, or no `LiveUpdatesProvider` is mounted. The
 *   feeds poll.
 * - `closed`: no stream is open: the page is hidden, or the API refused or lost the stream and the
 *   provider waits before it tries again. The feeds poll.
 * - `connecting`: the stream is opening, or the browser is opening it again after it broke. The
 *   feeds poll until it is open.
 * - `open`: the stream delivers its events. The feeds stop polling and load when an event says that
 *   their data changed.
 */
export type LiveUpdatesStatus = 'unavailable' | 'closed' | 'connecting' | 'open'

/** Called with the data of an event, parsed with its schema. */
export type LiveUpdateListener<Name extends StreamEventName> = (data: StreamEventData<Name>) => void

/** What `LiveUpdatesProvider` shares, read with `useLiveUpdates`. */
export type LiveUpdatesContextValue = {
  status: LiveUpdatesStatus
  /**
   * Calls `listener` for every event `name` of the stream.
   *
   * @returns Removes the listener.
   */
  subscribe: <Name extends StreamEventName>(
    name: Name,
    listener: LiveUpdateListener<Name>,
  ) => () => void
}

export const LiveUpdatesContext = createContext<LiveUpdatesContextValue | null>(null)
