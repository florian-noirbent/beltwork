import type { StreamEventName } from '@beltwork/contracts'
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
 * Calls `onEvent` for every event of the stream whose name is in `names`, for as long as the
 * component is mounted. `onEvent` may change between renders: the latest one is called.
 *
 * @param names The event names to follow. The subscription follows their joined value, so an
 *   array literal is fine.
 * @param onEvent Called with the event's name.
 */
export function useLiveUpdateEvents(
  names: readonly StreamEventName[],
  onEvent: (name: StreamEventName) => void,
): void {
  const { subscribe } = useLiveUpdates()
  const handleEvent = useEffectEvent(onEvent)
  const key = names.join(',')

  useEffect(() => {
    const unsubscribes = (key === '' ? [] : (key.split(',') as StreamEventName[])).map((name) =>
      subscribe(name, () => handleEvent(name)),
    )
    return () => {
      for (const unsubscribe of unsubscribes) {
        unsubscribe()
      }
    }
  }, [key, subscribe])
}
