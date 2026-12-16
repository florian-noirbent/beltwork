import type { AwaySummary } from '@beltwork/contracts'

/**
 * A "While you were away" summary of an absence that left no trace, for tests to fill.
 *
 * @param overrides Fields that replace the defaults.
 * @returns The summary.
 */
export function buildEmptyAwaySummary(overrides: Partial<AwaySummary> = {}): AwaySummary {
  return {
    since: '2026-12-20T22:00:00.000Z',
    until: '2026-12-21T08:00:00.000Z',
    entry_count: 0,
    resources_mined: [],
    buildings_completed: [],
    factory_batches: [],
    hub_trips: { arrivals: 0, proceeds_credits: 0, goods_received: [] },
    deliveries: { meetings: 0, reward_credits: 0, goods_delivered: [] },
    warnings: { count: 0, latest: [] },
    contracts: [],
    ...overrides,
  }
}
