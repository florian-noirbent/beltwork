import { useCallback, useEffect, useState } from 'react'
import { fetchLeaderboardPage } from './api'
import type { LeaderboardRow } from './contractModels'

type ContractLeaderboardState = {
  /** `error` when a load failed. */
  status: 'loading' | 'ready' | 'error'
  rows: LeaderboardRow[]
  totalContributors: number
  hasMore: boolean
  isLoading: boolean
  loadMore: () => void
}

/**
 * While a contract is open, a player who delivers between two pages can move from one page to
 * another (`docs/route.md`, section 1.12).
 */
export function useContractLeaderboard(contractId: string): ContractLeaderboardState {
  const [rows, setRows] = useState<LeaderboardRow[]>([])
  const [totalContributors, setTotalContributors] = useState(0)
  const [status, setStatus] = useState<ContractLeaderboardState['status']>('loading')
  const [isLoading, setIsLoading] = useState(true)
  /** `undefined` before the first page, `null` after the last. */
  const [nextCursor, setNextCursor] = useState<string | null | undefined>(undefined)
  /** A change starts the load of its page. */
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
