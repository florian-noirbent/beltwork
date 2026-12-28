import { useContext } from 'react'
import { usePollingFeed, type PollingFeed } from '../../hooks/usePollingFeed'
import { fetchMarketSnapshot } from './api'
import { MarketCacheContext } from './marketCacheContext'
import type { MarketSnapshot } from './marketModels'

export type MarketFeed = PollingFeed<MarketSnapshot>

/**
 * Loads when its page opens, and again only on `refresh`. It neither polls nor follows the live
 * update stream (ADR-0014): prices move slowly, and the server prices a trip again before the
 * player confirms it. Until the load ends it shows the snapshot of the last visit
 * (`MarketCacheProvider`), and without one the hubs as soon as they arrive.
 */
export function useMarketFeed(): MarketFeed {
  return usePollingFeed(fetchMarketSnapshot, null, useContext(MarketCacheContext) ?? undefined)
}
