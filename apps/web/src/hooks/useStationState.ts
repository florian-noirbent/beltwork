import { useCallback, useState } from 'react'
import type { StationSnapshot } from '../types/app'
import { useDueEventRefresh } from './useDueEventRefresh'
import { useMapSnapshot } from './useMapSnapshot'
import { useStationCommands } from './useStationCommands'
import { useStationSnapshot } from './useStationSnapshot'

/** What the station shows without a snapshot. A constant, so the lists keep their identity. */
const NO_STATION: Pick<
  StationSnapshot,
  | 'inventory'
  | 'buildings'
  | 'buildableBuildings'
  | 'miningRigCapacity'
  | 'docksMiningRateUnitsPerMin'
  | 'miningRig'
  | 'activeMiningOperations'
> = {
  inventory: [],
  buildings: [],
  buildableBuildings: [],
  miningRigCapacity: 0,
  docksMiningRateUnitsPerMin: null,
  miningRig: null,
  activeMiningOperations: [],
}

/** The station and map state of the app, shared through `StationProvider`. */
export function useStationState() {
  const { station, inventoryError, applyStationSnapshot, refreshStationSnapshot } =
    useStationSnapshot()
  const map = useMapSnapshot()
  const { refreshMapSnapshot } = map
  const [isShellRefreshPending, setIsShellRefreshPending] = useState(false)
  const [snapshotRefreshRevision, setSnapshotRefreshRevision] = useState(0)

  const markSnapshotsRefreshed = useCallback(() => {
    setSnapshotRefreshRevision((currentRevision) => currentRevision + 1)
  }, [])

  /**
   * The map is read after the station, not with it: only `GET /v1/station` settles the station, so
   * a map read at the same time could miss the scan area of a scanner upgrade that has just
   * finished.
   */
  const refreshSnapshots = useCallback(
    async ({ withMap }: { withMap: boolean }) => {
      await refreshStationSnapshot()
      if (withMap) {
        await refreshMapSnapshot()
      }
      markSnapshotsRefreshed()
    },
    [markSnapshotsRefreshed, refreshMapSnapshot, refreshStationSnapshot],
  )

  useDueEventRefresh(station, refreshSnapshots)

  const refreshShellData = useCallback(async () => {
    setIsShellRefreshPending(true)
    try {
      await refreshSnapshots({ withMap: true })
      return true
    } catch {
      return false
    } finally {
      setIsShellRefreshPending(false)
    }
  }, [refreshSnapshots])

  const applyCommandSnapshot = useCallback(
    (snapshot: StationSnapshot) => {
      applyStationSnapshot(snapshot)
      markSnapshotsRefreshed()
    },
    [applyStationSnapshot, markSnapshotsRefreshed],
  )
  const commands = useStationCommands(applyCommandSnapshot)

  const {
    inventory,
    buildings,
    buildableBuildings,
    miningRigCapacity,
    docksMiningRateUnitsPerMin,
    miningRig,
    activeMiningOperations,
  } = station ?? NO_STATION
  const playerStation: Pick<StationSnapshot, 'id' | 'x' | 'y' | 'tier'> | null = station

  return {
    inventory,
    buildings,
    buildableBuildings,
    miningRigCapacity,
    docksMiningRateUnitsPerMin,
    miningRig,
    activeMiningOperations,
    playerStation,
    stationStatus: station?.status ?? null,
    inventoryError,
    refreshStationSnapshot,
    ...map,
    ...commands,
    isShellRefreshPending,
    snapshotRefreshRevision,
    refreshShellData,
  }
}
