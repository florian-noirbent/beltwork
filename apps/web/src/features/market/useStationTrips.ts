import { useEffect, useState } from 'react'
import { fetchTrips } from './api'
import type { MarketTrip } from './marketModels'
import { hasBuiltTradeDock } from '../station/tradeDock'
import { useStation } from '../station/useStation'

/**
 * For the ships the station shows, and for the guide. `null` without a built Trade Dock and until the first load, when
 * it is not known which freighters are home. A failed reload keeps the last trips, because the ships
 * are decoration.
 */
export function useStationTrips(isEnabled = true): MarketTrip[] | null {
  const { buildings, snapshotRefreshRevision } = useStation()
  const canTrade = isEnabled && hasBuiltTradeDock(buildings)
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
