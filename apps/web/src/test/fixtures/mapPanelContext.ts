import { vi } from 'vitest'
import { toMarketHubs, type MarketSnapshot } from '../../features/market/marketModels'
import type { MarketFeed } from '../../features/market/useMarketFeed'
import type { MapPanelContext } from '../../types/app'
import { buildHubsResponse } from './marketResponses'

/**
 * A market snapshot built from the API fixtures: the two hubs and the Trade Dock of
 * `buildHubsResponse`, no trip and a wallet of 5,000 credits.
 *
 * @param overrides Fields that replace the defaults.
 * @returns The snapshot.
 */
export function buildMarketSnapshot(overrides: Partial<MarketSnapshot> = {}): MarketSnapshot {
  return {
    ...toMarketHubs(buildHubsResponse()),
    trips: [],
    wallet: { balanceCredits: 5_000, inTransitCredits: 0 },
    ...overrides,
  }
}

/**
 * A market feed that has loaded a snapshot (`buildMarketSnapshot`), with a `refresh` spy.
 *
 * @param overrides Fields that replace the defaults.
 * @returns The feed.
 */
export function buildMarketFeed(overrides: Partial<MarketFeed> = {}): MarketFeed {
  return {
    status: 'ready',
    snapshot: buildMarketSnapshot(),
    isStale: false,
    refresh: vi.fn(),
    ...overrides,
  }
}

/**
 * The context of a map panel, with an `onClose` spy and a loaded market feed.
 *
 * @param overrides Fields that replace the defaults.
 * @returns The context.
 */
export function buildMapPanelContext(overrides: Partial<MapPanelContext> = {}): MapPanelContext {
  return { onClose: vi.fn(), market: buildMarketFeed(), ...overrides }
}
