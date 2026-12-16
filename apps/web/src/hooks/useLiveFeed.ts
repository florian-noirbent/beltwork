import type { StreamEventName } from '@beltwork/contracts'
import { useLiveUpdateEvents, useLiveUpdates } from '../features/liveUpdates/useLiveUpdates'
import { usePollingFeed, type PollingFeed } from './usePollingFeed'

/**
 * A polled feed that the live update stream can replace (decision D12, ADR-0014): it is
 * `usePollingFeed` while the stream is not open, and while it is open it stops polling and loads
 * when one of `events` arrives instead.
 *
 * - The stream opens: the feed loads at once (a change made before the stream listened would
 *   otherwise be missed) and stops its interval.
 * - An event of `events` arrives: the feed loads at once (`refresh`).
 * - The stream closes or breaks, or there is none (`unavailable`): the feed loads at once and polls
 *   every `pollMs` again, the fallback.
 *
 * The page's visibility rules of `usePollingFeed` hold in every case. A `pollMs` of `null` never
 * polls, with or without the stream; the events of `events` still load it.
 *
 * @param load Loads one snapshot; stable, as for `usePollingFeed`.
 * @param pollMs Milliseconds between two polls without the stream, or `null` to load once.
 * @param events The stream events after which the snapshot may have changed.
 * @returns The feed.
 */
export function useLiveFeed<T>(
  load: () => Promise<T>,
  pollMs: number | null,
  events: readonly StreamEventName[],
): PollingFeed<T> {
  const { status } = useLiveUpdates()
  const feed = usePollingFeed(load, status === 'open' ? null : pollMs)
  useLiveUpdateEvents(events, feed.refresh)
  return feed
}
