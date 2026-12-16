import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  cancelStationConstruction,
  createStationBuilding,
  fetchMapSnapshot,
  recallMiningOperation,
  fetchStationSnapshot,
  startMiningOperation,
  startProduction,
  stopProduction,
  upgradeStationBuilding,
} from '../features/station/api'
import type {
  ActiveMiningOperationRow,
  BuildableBuildingRow,
  BuildingRow,
  InventoryRow,
  MapElement,
  MapElementRef,
  MapSnapshot,
  MiningRigRow,
  ProductionOrder,
  StationSnapshot,
  StationStatusRow,
} from '../types/app'

const defaultWorldBounds = {
  minX: 0,
  maxX: 10000,
  minY: 0,
  maxY: 10000,
} as const
/**
 * Least time between the starts of two due-event reloads, and the delay of a retry after a failed
 * one. A snapshot may hold a next change that is past for this browser (the browser clock is ahead
 * of the server's); without this gap the reloads would then follow each other with no pause, and
 * so would those at every cycle end of a continuous factory job.
 */
const STATION_DUE_REFRESH_MIN_GAP_MS = 1_000
const STATION_LIVE_PROGRESS_TICK_MS = 250

/**
 * Milliseconds the due-event refresh waits before reloading the snapshots for the station's next
 * change (`next_change_at` of the snapshot).
 *
 * It waits until that instant, and at least until `STATION_DUE_REFRESH_MIN_GAP_MS` after the
 * start of the last due-event reload. A past instant is thus reloaded at once when no reload ran
 * in the last second, and otherwise once the gap has passed.
 *
 * @param dueAtMs The station's next change, in epoch milliseconds.
 * @param nowMs The current time.
 * @param lastRefreshStartedAtMs The start of the last due-event reload, or `null` if none ran.
 * @returns The delay before the next reload.
 */
export function dueEventRefreshDelayMs(
  dueAtMs: number,
  nowMs: number,
  lastRefreshStartedAtMs: number | null,
): number {
  const untilGapEndsMs =
    lastRefreshStartedAtMs === null
      ? 0
      : lastRefreshStartedAtMs + STATION_DUE_REFRESH_MIN_GAP_MS - nowMs
  return Math.max(0, dueAtMs - nowMs, untilGapEndsMs)
}

/**
 * Whether the due-event reload at a station's next change reloads the map as well, after the
 * station (`refreshStationThenMap`): when a mining operation ends a phase by then, since a rig
 * that reaches its asteroid, ends mining or comes home changes what the map shows, and when a
 * construction or an upgrade finishes by then, since a scanner that reaches a new level changes
 * the scan area of the map (decision D18). The client does not know which building types scan, so
 * any finish reloads the map. A factory cycle end, a trade trip or a dry instant leaves the map as
 * it is.
 *
 * @param operations The station's active mining operations.
 * @param buildings The station's buildings.
 * @param dueAtMs The station's next change, in epoch milliseconds.
 * @returns `true` when the map is reloaded after the station.
 */
export function dueEventReloadsMap(
  operations: readonly Pick<ActiveMiningOperationRow, 'phaseFinishAt'>[],
  buildings: readonly Pick<BuildingRow, 'status' | 'upgradeFinishAt'>[],
  dueAtMs: number,
): boolean {
  const endsBy = (finishAt: string | null) => finishAt !== null && Date.parse(finishAt) <= dueAtMs
  return (
    operations.some((operation) => endsBy(operation.phaseFinishAt)) ||
    buildings.some((building) => building.status !== 'idle' && endsBy(building.upgradeFinishAt))
  )
}

/**
 * Manages station dashboard state and derived selections.
 *
 * @returns Station collections, selected entities, and update handlers.
 */
export function useStationState() {
  const [selectedElementRef, setSelectedElementRef] = useState<MapElementRef | null>(null)
  const [inventory, setInventory] = useState<InventoryRow[]>([])
  const [playerStation, setPlayerStation] = useState<{ id: string; x: number; y: number } | null>(
    null,
  )
  const [buildings, setBuildings] = useState<BuildingRow[]>([])
  const [buildableBuildings, setBuildableBuildings] = useState<BuildableBuildingRow[]>([])
  const [miningRigCapacity, setMiningRigCapacity] = useState(0)
  const [docksMiningRateUnitsPerMin, setDocksMiningRateUnitsPerMin] = useState<number | null>(null)
  const [miningRig, setMiningRig] = useState<MiningRigRow | null>(null)
  const [activeMiningOperations, setActiveMiningOperations] = useState<ActiveMiningOperationRow[]>(
    [],
  )
  /** `next_change_at` of the last station snapshot: when the due-event refresh reloads. */
  const [nextChangeAt, setNextChangeAt] = useState<string | null>(null)
  /** The station's constraint figures of the last snapshot, `null` until the first one. */
  const [stationStatus, setStationStatus] = useState<StationStatusRow | null>(null)
  const [uiNowMs, setUiNowMs] = useState(() => Date.now())
  const [mapSnapshot, setMapSnapshot] = useState<MapSnapshot>({
    worldBounds: defaultWorldBounds,
    stations: [],
    asteroids: [],
    scanArea: null,
  })
  const [inventoryError, setInventoryError] = useState<string | null>(null)
  const [mapError, setMapError] = useState<string | null>(null)
  const [isMapLoading, setIsMapLoading] = useState(true)
  const [isStationActionPending, setIsStationActionPending] = useState(false)
  const [isShellRefreshPending, setIsShellRefreshPending] = useState(false)
  const [snapshotRefreshRevision, setSnapshotRefreshRevision] = useState(0)
  /** Start of the last due-event reload, in epoch milliseconds (`dueEventRefreshDelayMs`). */
  const lastDueRefreshStartedAtMsRef = useRef<number | null>(null)

  const mapEntities = useMemo<MapElement[]>(
    () => [
      ...mapSnapshot.stations.map((station) => ({ type: 'station' as const, data: station })),
      ...mapSnapshot.asteroids.map((asteroid) => ({ type: 'asteroid' as const, data: asteroid })),
    ],
    [mapSnapshot.asteroids, mapSnapshot.stations],
  )

  const selectedElement = useMemo<MapElement | null>(() => {
    if (!selectedElementRef) {
      return null
    }

    return (
      mapEntities.find(
        (entity) =>
          entity.type === selectedElementRef.type && entity.data.id === selectedElementRef.id,
      ) ?? null
    )
  }, [mapEntities, selectedElementRef])

  function clearSelectedElement() {
    setSelectedElementRef(null)
  }

  const markSnapshotsRefreshed = useCallback(() => {
    setSnapshotRefreshRevision((currentRevision) => currentRevision + 1)
  }, [])

  const refreshMapSnapshot = useCallback(async () => {
    const nextMapSnapshot = await fetchMapSnapshot()
    setMapSnapshot(nextMapSnapshot)
    setSelectedElementRef((previous) => {
      if (!previous) {
        return null
      }
      if (previous.type === 'asteroid') {
        return nextMapSnapshot.asteroids.some((asteroid) => asteroid.id === previous.id)
          ? previous
          : null
      }
      return nextMapSnapshot.stations.some((station) => station.id === previous.id)
        ? previous
        : null
    })
  }, [])

  const applyStationSnapshot = useCallback(
    (stationSnapshot: Awaited<ReturnType<typeof fetchStationSnapshot>>) => {
      setInventory(stationSnapshot.inventory)
      setPlayerStation({
        id: stationSnapshot.id,
        x: stationSnapshot.x,
        y: stationSnapshot.y,
      })
      setBuildings(stationSnapshot.buildings)
      setBuildableBuildings(stationSnapshot.buildableBuildings)
      setMiningRigCapacity(stationSnapshot.miningRigCapacity)
      setDocksMiningRateUnitsPerMin(stationSnapshot.docksMiningRateUnitsPerMin)
      setMiningRig(stationSnapshot.miningRig)
      setActiveMiningOperations(stationSnapshot.activeMiningOperations)
      setNextChangeAt(stationSnapshot.nextChangeAt)
      setStationStatus(stationSnapshot.status)
      setInventoryError(null)
    },
    [],
  )

  const refreshStationSnapshot = useCallback(async () => {
    const stationSnapshot = await fetchStationSnapshot()
    applyStationSnapshot(stationSnapshot)
  }, [applyStationSnapshot])

  /**
   * Reloads the station, then the map, in that order. `GET /v1/station` settles the station and
   * `GET /v1/map` does not: it reads the scanner level of the last settle for the scan area
   * (decision D18). Read after the station, the map sees a scanner upgrade that has just finished;
   * read at the same time, it could miss it and keep the scan of a newly reachable asteroid
   * disabled.
   */
  const refreshStationThenMap = useCallback(async () => {
    await refreshStationSnapshot()
    await refreshMapSnapshot()
  }, [refreshMapSnapshot, refreshStationSnapshot])

  const refreshShellData = useCallback(async () => {
    setIsShellRefreshPending(true)
    try {
      await refreshStationThenMap()
      markSnapshotsRefreshed()
      return true
    } catch {
      return false
    } finally {
      setIsShellRefreshPending(false)
    }
  }, [markSnapshotsRefreshed, refreshStationThenMap])

  /**
   * Runs a station command: marks an action pending while it runs, then applies the station
   * snapshot it answers. A failure propagates to the caller, which shows it.
   */
  const runStationCommand = useCallback(
    async (command: () => Promise<StationSnapshot>) => {
      setIsStationActionPending(true)
      try {
        const stationSnapshot = await command()
        applyStationSnapshot(stationSnapshot)
        markSnapshotsRefreshed()
      } finally {
        setIsStationActionPending(false)
      }
    },
    [applyStationSnapshot, markSnapshotsRefreshed],
  )

  const buildBuildingInSlot = useCallback(
    (slotIndex: number, buildingType: string) =>
      runStationCommand(() => createStationBuilding(buildingType, slotIndex)),
    [runStationCommand],
  )

  const upgradeBuildingById = useCallback(
    (buildingId: string) => runStationCommand(() => upgradeStationBuilding(buildingId)),
    [runStationCommand],
  )

  const cancelConstructionById = useCallback(
    (buildingId: string) => runStationCommand(() => cancelStationConstruction(buildingId)),
    [runStationCommand],
  )

  const startProductionInBuilding = useCallback(
    (buildingId: string, order: ProductionOrder) =>
      runStationCommand(() => startProduction(buildingId, order)),
    [runStationCommand],
  )

  const stopProductionInBuilding = useCallback(
    (buildingId: string) => runStationCommand(() => stopProduction(buildingId)),
    [runStationCommand],
  )

  const deployMiningRigToAsteroid = useCallback(
    (asteroidId: string) => runStationCommand(() => startMiningOperation(asteroidId)),
    [runStationCommand],
  )

  const recallMiningOperationById = useCallback(
    (operationId: string) => runStationCommand(() => recallMiningOperation(operationId)),
    [runStationCommand],
  )

  useEffect(() => {
    const dueAtMs = nextChangeAt === null ? Number.NaN : Date.parse(nextChangeAt)
    if (!Number.isFinite(dueAtMs)) {
      return
    }

    const reloadsMap = dueEventReloadsMap(activeMiningOperations, buildings, dueAtMs)
    const initialDelayMs = dueEventRefreshDelayMs(
      dueAtMs,
      Date.now(),
      lastDueRefreshStartedAtMsRef.current,
    )
    let isCancelled = false
    let timeoutHandle: ReturnType<typeof setTimeout> | undefined

    const refreshSnapshots = async () => {
      lastDueRefreshStartedAtMsRef.current = Date.now()
      try {
        await (reloadsMap ? refreshStationThenMap() : refreshStationSnapshot())
        markSnapshotsRefreshed()
      } catch {
        return
      }
    }

    const scheduleRetry = () => {
      timeoutHandle = setTimeout(async () => {
        await refreshSnapshots()

        if (!isCancelled) {
          scheduleRetry()
        }
      }, STATION_DUE_REFRESH_MIN_GAP_MS)
    }

    timeoutHandle = setTimeout(async () => {
      await refreshSnapshots()

      if (!isCancelled) {
        scheduleRetry()
      }
    }, initialDelayMs)

    return () => {
      isCancelled = true
      if (timeoutHandle) {
        clearTimeout(timeoutHandle)
      }
    }
  }, [
    activeMiningOperations,
    buildings,
    markSnapshotsRefreshed,
    nextChangeAt,
    refreshStationSnapshot,
    refreshStationThenMap,
  ])

  useEffect(() => {
    // Catch the clock up on the next task rather than in the effect body, so the update does not
    // cascade into a second render of this commit (react-hooks/set-state-in-effect).
    const catchUp = setTimeout(() => {
      setUiNowMs(Date.now())
    }, 0)
    const hasLiveOperations = activeMiningOperations.some(
      (operation) =>
        operation.status === 'flying_to_destination' ||
        operation.status === 'mining' ||
        operation.status === 'returning',
    )
    const hasRunningFactoryJobs = buildings.some(
      (building) => building.factoryJob?.status === 'running',
    )

    if (!hasLiveOperations && !hasRunningFactoryJobs) {
      return () => {
        clearTimeout(catchUp)
      }
    }

    const timer = setInterval(() => {
      setUiNowMs(Date.now())
    }, STATION_LIVE_PROGRESS_TICK_MS)

    return () => {
      clearTimeout(catchUp)
      clearInterval(timer)
    }
  }, [activeMiningOperations, buildings])

  useEffect(() => {
    let isMounted = true

    async function loadStationSnapshot() {
      try {
        const stationSnapshot = await fetchStationSnapshot()
        if (!isMounted) {
          return
        }

        applyStationSnapshot(stationSnapshot)
      } catch {
        if (!isMounted) {
          return
        }

        setInventory([])
        setBuildings([])
        setBuildableBuildings([])
        setMiningRigCapacity(0)
        setActiveMiningOperations([])
        setNextChangeAt(null)
        setPlayerStation(null)
        setInventoryError('unavailable')
      }
    }

    void loadStationSnapshot()

    return () => {
      isMounted = false
    }
  }, [applyStationSnapshot])

  useEffect(() => {
    let isMounted = true

    async function loadMapSnapshot() {
      try {
        const nextMapSnapshot = await fetchMapSnapshot()
        if (!isMounted) {
          return
        }

        setMapSnapshot(nextMapSnapshot)
        setSelectedElementRef((previous) => {
          if (!previous) {
            return null
          }
          if (previous.type === 'asteroid') {
            return nextMapSnapshot.asteroids.some((asteroid) => asteroid.id === previous.id)
              ? previous
              : null
          }
          return nextMapSnapshot.stations.some((station) => station.id === previous.id)
            ? previous
            : null
        })
        setMapError(null)
      } catch {
        if (!isMounted) {
          return
        }

        setMapSnapshot({
          worldBounds: defaultWorldBounds,
          stations: [],
          asteroids: [],
          scanArea: null,
        })
        setSelectedElementRef(null)
        setMapError('unavailable')
      } finally {
        if (isMounted) {
          setIsMapLoading(false)
        }
      }
    }

    void loadMapSnapshot()

    return () => {
      isMounted = false
    }
  }, [refreshMapSnapshot])

  return {
    inventory,
    inventoryError,
    mapSnapshot,
    mapError,
    isMapLoading,
    playerStation,
    playerAnchor: playerStation,
    mapEntities,
    buildings,
    buildableBuildings,
    miningRigCapacity,
    docksMiningRateUnitsPerMin,
    miningRig,
    activeMiningOperations,
    stationStatus,
    uiNowMs,
    isStationActionPending,
    isBuildingPending: isStationActionPending,
    isShellRefreshPending,
    snapshotRefreshRevision,
    selectedElement,
    selectedElementRef,
    setSelectedElementRef,
    clearSelectedElement,
    refreshMapSnapshot,
    refreshStationSnapshot,
    refreshShellData,
    buildBuildingInSlot,
    upgradeBuildingById,
    cancelConstructionById,
    startProductionInBuilding,
    stopProductionInBuilding,
    deployMiningRigToAsteroid,
    recallMiningOperationById,
  }
}
