import { usePollingFeed, type PollingFeed } from '../../hooks/usePollingFeed'
import { fetchMarketSnapshot } from './api'
import type { MarketSnapshot } from './marketModels'

/**
 * Milliseconds between two polls of the market feed while the page is visible. A transport
 * setting of the client (decision D12), not a game rule: a hub price moves only when someone
 * trades, and the page shows every price as an estimate.
 */
export const MARKET_FEED_POLL_MS = 10_000

/** What the market feed holds. */
export type MarketFeed = PollingFeed<MarketSnapshot>

/**
 * The data of the market page: the hubs with the player's Trade Dock, the player's trips and the
 * wallet (`fetchMarketSnapshot`), polled with `usePollingFeed` while the page is visible.
 *
 * @param pollMs Milliseconds between two polls, `MARKET_FEED_POLL_MS` by default.
 * @returns The feed.
 */
export function useMarketFeed(pollMs: number = MARKET_FEED_POLL_MS): MarketFeed {
  return usePollingFeed(fetchMarketSnapshot, pollMs)
}
