import { usePollingFeed, type PollingFeed } from '../../hooks/usePollingFeed'
import { fetchMarketSnapshot } from './api'
import type { MarketSnapshot } from './marketModels'

/** What the market feed holds. */
export type MarketFeed = PollingFeed<MarketSnapshot>

/**
 * The data of the market page: the hubs with the player's Trade Dock, the player's trips and the
 * wallet (`fetchMarketSnapshot`).
 *
 * It loads once when the page that uses it opens (or when the browser tab first becomes visible),
 * and again only when the page calls `refresh`: the market page does so when the player starts a
 * new trip, and every page does so on the retry of a failed load. It neither polls nor follows the
 * live update stream (ADR-0014): hub volumes are large, so a price moves slowly, and the review
 * of a trip prices it again on the server before the player confirms it.
 *
 * @returns The feed.
 */
export function useMarketFeed(): MarketFeed {
  return usePollingFeed(fetchMarketSnapshot, null)
}
