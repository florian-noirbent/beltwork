import { useCallback } from 'react'
import { usePollingFeed, type PollingFeed } from '../../hooks/usePollingFeed'
import { fetchContractsSnapshot } from './api'
import type { ContractsSnapshot } from './contractModels'

/** What the contracts feed holds: the snapshot is `null` for a week the API does not have. */
export type ContractsFeed = PollingFeed<ContractsSnapshot | null>

/**
 * The data of the contracts page, of the cycler's panel on the map and of the trip to the cycler: a
 * contract week with its contracts and the names of their issuers (`fetchContractsSnapshot`),
 * through `usePollingFeed`.
 *
 * It loads when its page or panel opens, and again only on `refresh`, like the market
 * (`useMarketFeed`): the trip to the cycler refreshes it after the player's own delivery and when
 * they start a new one. Deliveries of other players show at the next load. The trip times move with
 * the clock in the browser, and the API checks the demand left of a contract at the review and at
 * the commit of a delivery. A caller that changes the week mounts the hook again (with the week as
 * key), so the snapshot of one week is never shown as another's.
 *
 * @param week A UTC date of a past week (`YYYY-MM-DD`), or `null` for the current week.
 * @returns The feed.
 */
export function useContractsFeed(week: string | null): ContractsFeed {
  const load = useCallback(() => fetchContractsSnapshot(week), [week])
  return usePollingFeed(load, null)
}
