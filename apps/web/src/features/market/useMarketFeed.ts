import type { StreamEventName } from '@beltwork/contracts'
import { useLiveFeed } from '../../hooks/useLiveFeed'
import type { PollingFeed } from '../../hooks/usePollingFeed'
import { fetchMarketSnapshot } from './api'
import type { MarketSnapshot } from './marketModels'

/**
 * Milliseconds between two polls of the market feed while the page is visible and the live update
 * stream is not open. A transport setting of the client (decision D12), not a game rule: a hub
 * price moves only when someone trades, and the page shows every price as an estimate.
 */
export const MARKET_FEED_POLL_MS = 10_000

/**
 * The stream events after which the market feed loads again: a hub's prices moved, or the
 * player's journal grew, which every change of a trip (a commit, an arrival, a return) does.
 */
export const MARKET_FEED_EVENTS: readonly StreamEventName[] = ['hub_prices', 'journal']

/** What the market feed holds. */
export type MarketFeed = PollingFeed<MarketSnapshot>

/**
 * The data of the market page: the hubs with the player's Trade Dock, the player's trips and the
 * wallet (`fetchMarketSnapshot`), through `useLiveFeed`: while the page is visible it is loaded
 * after each `MARKET_FEED_EVENTS` event of the live update stream, or polled every `pollMs` when
 * the stream is not open.
 *
 * @param pollMs Milliseconds between two polls, `MARKET_FEED_POLL_MS` by default.
 * @returns The feed.
 */
export function useMarketFeed(pollMs: number = MARKET_FEED_POLL_MS): MarketFeed {
  return useLiveFeed(fetchMarketSnapshot, pollMs, MARKET_FEED_EVENTS)
}
