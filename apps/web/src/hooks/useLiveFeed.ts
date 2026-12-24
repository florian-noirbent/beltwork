import { useLiveUpdates } from '../features/liveUpdates/useLiveUpdates'
import { usePollingFeed, type PollingFeed } from './usePollingFeed'

/**
 * `usePollingFeed` while the live update stream is not open, and no polling while it is (ADR-0014).
 * The feed loads at once when the stream opens, since a change made before would otherwise be
 * missed, and when it closes. The caller follows the events of the stream itself.
 */
export function useLiveFeed<T>(load: () => Promise<T>, pollMs: number): PollingFeed<T> {
  const { status } = useLiveUpdates()
  return usePollingFeed(load, status === 'open' ? null : pollMs)
}
