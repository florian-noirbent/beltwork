import { useCallback, useEffect, useState } from 'react'
import { fetchStationSnapshot } from '../features/station/api'
import type { StationSnapshot } from '../types/app'

/** The last station snapshot, loaded on mount; `null` before the first one or if that load fails. */
export function useStationSnapshot() {
  const [station, setStation] = useState<StationSnapshot | null>(null)
  const [inventoryError, setInventoryError] = useState<string | null>(null)

  const applyStationSnapshot = useCallback((snapshot: StationSnapshot) => {
    setStation(snapshot)
    setInventoryError(null)
  }, [])

  const refreshStationSnapshot = useCallback(async () => {
    applyStationSnapshot(await fetchStationSnapshot())
  }, [applyStationSnapshot])

  useEffect(() => {
    let isMounted = true

    async function loadStationSnapshot() {
      try {
        const snapshot = await fetchStationSnapshot()
        if (isMounted) {
          applyStationSnapshot(snapshot)
        }
      } catch {
        if (isMounted) {
          setStation(null)
          setInventoryError('unavailable')
        }
      }
    }

    void loadStationSnapshot()

    return () => {
      isMounted = false
    }
  }, [applyStationSnapshot])

  return { station, inventoryError, applyStationSnapshot, refreshStationSnapshot }
}
