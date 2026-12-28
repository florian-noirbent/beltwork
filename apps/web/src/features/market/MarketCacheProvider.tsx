import { type ReactNode, useState } from 'react'
import { createSnapshotCache } from '../../hooks/usePollingFeed'
import { MarketCacheContext } from './marketCacheContext'
import type { MarketSnapshot } from './marketModels'

/**
 * Keeps the last market snapshot between two visits of a page that shows it. It lives in the
 * authenticated shell, so it ends with the session and never shows one player's trips to another.
 */
export function MarketCacheProvider({ children }: { children: ReactNode }) {
  const [cache] = useState(createSnapshotCache<MarketSnapshot>)
  return <MarketCacheContext.Provider value={cache}>{children}</MarketCacheContext.Provider>
}
