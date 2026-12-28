import { useEffect } from 'react'
import type { MarketTrip } from './marketModels'

/** So that the server's clock has passed the return too. */
const RETURN_MARGIN_MS = 1_000

/**
 * Calls `refresh` when the next freighter is home: the market does not poll, and a freighter that
 * came home is free for another trip. `refresh` must be stable.
 */
export function useRefreshOnReturn(trips: readonly MarketTrip[] | null, refresh: () => void): void {
  useEffect(() => {
    const nowMs = Date.now()
    const returnsAtMs = (trips ?? [])
      .filter((trip) => trip.phase !== 'completed' && trip.returnAtMs > nowMs)
      .map((trip) => trip.returnAtMs)
    if (returnsAtMs.length === 0) {
      return
    }
    const timer = setTimeout(refresh, Math.min(...returnsAtMs) - nowMs + RETURN_MARGIN_MS)
    return () => clearTimeout(timer)
  }, [trips, refresh])
}
