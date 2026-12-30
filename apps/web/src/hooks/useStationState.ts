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
  | 'freighterCapacity'
  | 'drift'
  | 'activeMiningOperations'
  | 'constructionQueue'
  | 'miningQueue'
> = {
  inventory: [],
  buildings: [],
  buildableBuildings: [],
  miningRigCapacity: 0,
  docksMiningRateUnitsPerMin: null,
  miningRig: null,
  freighterCapacity: 0,
  drift: null,
  activeMiningOperations: [],
  constructionQueue: { capacity: 0, jobs: [] },
  miningQueue: { capacity: 0, trips: [] },
}

/** The station and map state of the app, shared through `StationProvider`. */
export function useStationState() {
  const {
    station,
    inventoryError,
    applyStationSnapshot,
    refreshStationSnapshot: loadStationSnapshot,
  } = useStationSnapshot()
  const map = useMapSnapshot()
  const { refreshMapSnapshot } = map
  const [snapshotRefreshRevision, setSnapshotRefreshRevision] = useState(0)

  const markSnapshotsRefreshed = useCallback(() => {
    setSnapshotRefreshRevision((currentRevision) => currentRevision + 1)
  }, [])

  /**
   * Every reload settles the station, so what follows the revision (the wallet, the journal, the
   * goals) loads again whoever asked for it.
   */
  const refreshStationSnapshot = useCallback(async () => {
    await loadStationSnapshot()
    markSnapshotsRefreshed()
  }, [loadStationSnapshot, markSnapshotsRefreshed])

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
    },
    [refreshMapSnapshot, refreshStationSnapshot],
  )

  useDueEventRefresh(station, refreshSnapshots)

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
    freighterCapacity,
    drift,
    activeMiningOperations,
    constructionQueue,
    miningQueue,
  } = station ?? NO_STATION
  const playerStation: Pick<StationSnapshot, 'id' | 'x' | 'y' | 'course' | 'tier'> | null = station

  return {
    inventory,
    buildings,
    buildableBuildings,
    miningRigCapacity,
    docksMiningRateUnitsPerMin,
    miningRig,
    freighterCapacity,
    drift,
    activeMiningOperations,
    constructionQueue,
    miningQueue,
    playerStation,
    stationStatus: station?.status ?? null,
    inventoryError,
    refreshStationSnapshot,
    ...map,
    ...commands,
    snapshotRefreshRevision,
  }
}
