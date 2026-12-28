import { createContext } from 'react'
import type { SnapshotCache } from '../../hooks/usePollingFeed'
import type { MarketSnapshot } from './marketModels'

/** `null` without a provider: every feed then starts empty. */
export const MarketCacheContext = createContext<SnapshotCache<MarketSnapshot> | null>(null)
