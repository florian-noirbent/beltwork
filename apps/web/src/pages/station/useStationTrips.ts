import { useEffect, useState } from 'react'
import { fetchTrips } from '../../features/market/api'
import type { MarketTrip } from '../../features/market/marketModels'
import { hasBuiltTradeDock } from '../../features/station/tradeDock'
import { useStation } from '../../features/station/useStation'

const NO_TRIPS: MarketTrip[] = []

/**
 * The player's freighter trips, for the ships the station shows: loaded once the station has a
 * built Trade Dock, and again after every refresh of the station's snapshot. A failed load keeps
 * the last trips, because the ships are decoration.
 */
export function useStationTrips(): MarketTrip[] {
  const { buildings, snapshotRefreshRevision } = useStation()
  const canTrade = hasBuiltTradeDock(buildings)
  const [trips, setTrips] = useState(NO_TRIPS)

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

  return canTrade ? trips : NO_TRIPS
}
