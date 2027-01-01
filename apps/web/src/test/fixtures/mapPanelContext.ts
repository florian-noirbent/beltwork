import { vi } from 'vitest'
import { toMarketHubs, type MarketSnapshot } from '../../features/market/marketModels'
import type { MarketFeed } from '../../features/market/useMarketFeed'
import type { MapPanelContext } from '../../types/app'
import { buildHubsResponse } from './marketResponses'

/**
 * The two hubs and the Trade Dock of `buildHubsResponse`, and no trip.
 */
export function buildMarketSnapshot(overrides: Partial<MarketSnapshot> = {}): MarketSnapshot {
  return {
    ...toMarketHubs(buildHubsResponse()),
    trips: [],
    ...overrides,
  }
}

/** It has loaded a snapshot, with a `refresh` spy. */
export function buildMarketFeed(overrides: Partial<MarketFeed> = {}): MarketFeed {
  return {
    status: 'ready',
    snapshot: buildMarketSnapshot(),
    isStale: false,
    isFromCache: false,
    refresh: vi.fn(),
    ...overrides,
  }
}

/** With spies and a loaded market feed. */
export function buildMapPanelContext(overrides: Partial<MapPanelContext> = {}): MapPanelContext {
  return { onClose: vi.fn(), market: buildMarketFeed(), onHelpSent: vi.fn(), ...overrides }
}
