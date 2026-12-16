import { useCallback } from 'react'
import { usePollingFeed, type PollingFeed } from '../../hooks/usePollingFeed'
import { fetchContractsSnapshot } from './api'
import type { ContractsSnapshot } from './contractModels'

/**
 * Milliseconds between two polls of the current week while the page is visible. A transport
 * setting of the client (decision D12), not a game rule: the progress of a contract changes when
 * any player commits a delivery, and the trip times move with the clock in the browser.
 */
export const CONTRACTS_FEED_POLL_MS = 10_000

/** What the contracts feed holds: the snapshot is `null` for a week the API does not have. */
export type ContractsFeed = PollingFeed<ContractsSnapshot | null>

/**
 * The data of the contracts page and of the trip to the cycler: a contract week with its
 * contracts and the names of their issuers (`fetchContractsSnapshot`), through `usePollingFeed`.
 * The current week is polled every `CONTRACTS_FEED_POLL_MS` while the page is visible; a past
 * week never changes, so it is loaded once. A caller that changes the week mounts the hook again
 * (with the week as key), so the snapshot of one week is never shown as another's.
 *
 * @param week A UTC date of a past week (`YYYY-MM-DD`), or `null` for the current week.
 * @param pollMs Milliseconds between two polls of the current week.
 * @returns The feed.
 */
export function useContractsFeed(
  week: string | null,
  pollMs: number = CONTRACTS_FEED_POLL_MS,
): ContractsFeed {
  const load = useCallback(() => fetchContractsSnapshot(week), [week])
  return usePollingFeed(load, week === null ? pollMs : null)
}
