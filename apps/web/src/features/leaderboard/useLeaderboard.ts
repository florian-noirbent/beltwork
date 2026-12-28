import type { NetWorthLeaderboardResponse } from '@beltwork/contracts'
import { useCallback, useEffect, useRef, useState } from 'react'
import { fetchLeaderboard } from './api'

type LeaderboardState =
  | { readonly status: 'loading' }
  | { readonly status: 'error' }
  | { readonly status: 'ready'; readonly board: NetWorthLeaderboardResponse }

/**
 * It does not poll: a ranking of long-run wealth changes slowly. A response that arrives after a
 * newer request started is dropped. `stationId` asks for that station's row too.
 */
export function useLeaderboard(stationId: string | null): {
  state: LeaderboardState
  reload: () => void
} {
  const [state, setState] = useState<LeaderboardState>({ status: 'loading' })
  const requestRef = useRef(0)

  const load = useCallback(() => {
    requestRef.current += 1
    const request = requestRef.current
    fetchLeaderboard(stationId).then(
      (board) => {
        if (request === requestRef.current) {
          setState({ status: 'ready', board })
        }
      },
      () => {
        if (request === requestRef.current) {
          setState({ status: 'error' })
        }
      },
    )
  }, [stationId])

  useEffect(() => {
    load()
    return () => {
      requestRef.current += 1
    }
  }, [load])

  const reload = useCallback(() => {
    setState({ status: 'loading' })
    load()
  }, [load])

  return { state, reload }
}
