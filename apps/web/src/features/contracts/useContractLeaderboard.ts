import { useCallback, useEffect, useState } from 'react'
import { fetchLeaderboardPage } from './api'
import type { LeaderboardRow } from './contractModels'

/** The full participation leaderboard of one contract, a page at a time. */
export type ContractLeaderboardState = {
  /** `loading` until the first page, `error` when a load failed, `ready` otherwise. */
  status: 'loading' | 'ready' | 'error'
  /** The rows loaded so far, in the board's order. */
  rows: LeaderboardRow[]
  totalContributors: number
  /** Whether a next page exists. */
  hasMore: boolean
  /** Whether a page is being loaded. */
  isLoading: boolean
  /** Loads the next page; after a failed load, loads the failed page again. */
  loadMore: () => void
}

/**
 * Pages through a contract's board (`GET /v1/contracts/:contractId/leaderboard`). It loads the first
 * page when it mounts and the next one on `loadMore`, and drops the answer of a load that the
 * component outlived. While a contract is open, a player who delivers between two pages can move
 * from one page to another (`docs/route.md`, section 1.12).
 *
 * @param contractId The contract.
 * @returns The board.
 */
export function useContractLeaderboard(contractId: string): ContractLeaderboardState {
  const [rows, setRows] = useState<LeaderboardRow[]>([])
  const [totalContributors, setTotalContributors] = useState(0)
  const [status, setStatus] = useState<ContractLeaderboardState['status']>('loading')
  const [isLoading, setIsLoading] = useState(true)
  /** The cursor of the next page; `undefined` before the first page, `null` after the last. */
  const [nextCursor, setNextCursor] = useState<string | null | undefined>(undefined)
  /** The cursor whose page is wanted: a change starts its load. */
  const [requestedCursor, setRequestedCursor] = useState<string | null>(null)
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    let isCancelled = false
    fetchLeaderboardPage(contractId, requestedCursor).then(
      (page) => {
        if (isCancelled) {
          return
        }
        setRows((current) => (requestedCursor === null ? page.rows : [...current, ...page.rows]))
        setTotalContributors(page.totalContributors)
        setNextCursor(page.nextCursor)
        setStatus('ready')
        setIsLoading(false)
      },
      () => {
        if (isCancelled) {
          return
        }
        setStatus('error')
        setIsLoading(false)
      },
    )
    return () => {
      isCancelled = true
    }
  }, [contractId, requestedCursor, attempt])

  const loadMore = useCallback(() => {
    if (isLoading) {
      return
    }
    setIsLoading(true)
    if (status === 'error') {
      setStatus(rows.length === 0 ? 'loading' : 'ready')
      setAttempt((value) => value + 1)
      return
    }
    if (typeof nextCursor === 'string') {
      setRequestedCursor(nextCursor)
    } else {
      setIsLoading(false)
    }
  }, [isLoading, nextCursor, rows.length, status])

  return {
    status,
    rows,
    totalContributors,
    hasMore: typeof nextCursor === 'string',
    isLoading,
    loadMore,
  }
}
