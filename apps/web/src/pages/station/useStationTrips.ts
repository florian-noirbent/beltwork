import { useEffect, useState } from 'react'
import { fetchTrips } from '../../features/market/api'
import type { MarketTrip } from '../../features/market/marketModels'
import { hasBuiltTradeDock } from '../../features/station/tradeDock'
import { useStation } from '../../features/station/useStation'

/**
 * For the ships the station shows. `null` without a built Trade Dock and until the first load, when
 * it is not known which freighters are home. A failed reload keeps the last trips, because the ships
 * are decoration.
 */
export function useStationTrips(): MarketTrip[] | null {
  const { buildings, snapshotRefreshRevision } = useStation()
  const canTrade = hasBuiltTradeDock(buildings)
  const [trips, setTrips] = useState<MarketTrip[] | null>(null)

  useEffect(() => {
    if (!canTrade) {
      return
    }
    let isCurrent = true
    fetchTrips().then(
      (loaded) => {
        if (isCurrent) {
          setTrips(loaded)
        }
      },
      () => {},
    )
    return () => {
      isCurrent = false
    }
  }, [canTrade, snapshotRefreshRevision])

  return canTrade ? trips : null
}
