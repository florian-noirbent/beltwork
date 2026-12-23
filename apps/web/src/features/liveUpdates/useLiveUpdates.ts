import type { StreamEventData, StreamEventName } from '@beltwork/contracts'
import { useContext, useEffect, useEffectEvent } from 'react'
import { LiveUpdatesContext, type LiveUpdatesContextValue } from './liveUpdatesContext'

/** What a component reads without a `LiveUpdatesProvider`: no stream, so its feeds poll. */
const WITHOUT_STREAM: LiveUpdatesContextValue = {
  status: 'unavailable',
  subscribe: () => () => {},
}

/**
 * Reads the live update stream of the shell. Outside a `LiveUpdatesProvider` it answers
 * `unavailable`, and a subscription receives nothing: polling is the fallback (decision D12), so
 * a component works the same with or without the stream.
 *
 * @returns The stream's status and `subscribe`.
 */
export function useLiveUpdates(): LiveUpdatesContextValue {
  return useContext(LiveUpdatesContext) ?? WITHOUT_STREAM
}

/**
 * Calls `onData` with the data of every event `name` of the stream, for as long as the component is
 * mounted. `onData` may change between renders: the latest one is called.
 *
 * @param name The event name to follow.
 * @param onData Called with the event's data, parsed with its schema.
 */
export function useLiveUpdateEvent<Name extends StreamEventName>(
  name: Name,
  onData: (data: StreamEventData<Name>) => void,
): void {
  const { subscribe } = useLiveUpdates()
  const handleData = useEffectEvent(onData)

  useEffect(() => subscribe(name, (data) => handleData(data)), [name, subscribe])
}
