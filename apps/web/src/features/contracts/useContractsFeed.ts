import { useCallback } from 'react'
import { usePollingFeed, type PollingFeed } from '../../hooks/usePollingFeed'
import { fetchContractsSnapshot } from './api'
import type { ContractsSnapshot } from './contractModels'

type ContractsFeed = PollingFeed<ContractsSnapshot | null>

/**
 * It loads when its page or panel opens, and again only on `refresh`. Deliveries of other players
 * show at the next load, and the API checks the demand left at the review and at the commit.
 *
 * A caller that changes the week mounts the hook again (with the week as key), so the snapshot of
 * one week is never shown as another's.
 */
export function useContractsFeed(week: string | null): ContractsFeed {
  const load = useCallback(() => fetchContractsSnapshot(week), [week])
  return usePollingFeed(load, null)
}
