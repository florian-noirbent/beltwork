import { useLiveUpdates } from '../features/liveUpdates/useLiveUpdates'
import { usePollingFeed, type PollingFeed } from './usePollingFeed'

/**
 * A polled feed that the live update stream replaces (decision D12, ADR-0014): it is
 * `usePollingFeed` while the stream is not open, and stops polling while it is open. The caller
 * follows the events of the stream itself (`useLiveUpdateEvent`): it applies their data, or calls
 * `refresh` when they only say that something changed.
 *
 * - The stream opens: the feed loads at once (a change made before the stream listened would
 *   otherwise be missed) and stops its interval.
 * - The stream closes or breaks, or there is none (`unavailable`): the feed loads at once and polls
 *   every `pollMs` again, the fallback.
 *
 * The page's visibility rules of `usePollingFeed` hold in every case.
 *
 * @param load Loads one snapshot; stable, as for `usePollingFeed`.
 * @param pollMs Milliseconds between two polls without the stream.
 * @returns The feed.
 */
export function useLiveFeed<T>(load: () => Promise<T>, pollMs: number): PollingFeed<T> {
  const { status } = useLiveUpdates()
  return usePollingFeed(load, status === 'open' ? null : pollMs)
}
