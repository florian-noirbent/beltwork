import type { StreamEventData, StreamEventName } from '@beltwork/contracts'
import { useContext, useEffect, useEffectEvent } from 'react'
import { LiveUpdatesContext, type LiveUpdatesContextValue } from './liveUpdatesContext'

/** Without a `LiveUpdatesProvider` there is no stream, so the feeds poll. */
const WITHOUT_STREAM: LiveUpdatesContextValue = {
  status: 'unavailable',
  subscribe: () => () => {},
}

/**
 * A component works the same with or without the stream: outside a `LiveUpdatesProvider` it answers
 * `unavailable`.
 */
export function useLiveUpdates(): LiveUpdatesContextValue {
  return useContext(LiveUpdatesContext) ?? WITHOUT_STREAM
}

/** For as long as the component is mounted. The latest `onData` is called. */
export function useLiveUpdateEvent<Name extends StreamEventName>(
  name: Name,
  onData: (data: StreamEventData<Name>) => void,
): void {
  const { subscribe } = useLiveUpdates()
  const handleData = useEffectEvent(onData)

  useEffect(() => subscribe(name, (data) => handleData(data)), [name, subscribe])
}
