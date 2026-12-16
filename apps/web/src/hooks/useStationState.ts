import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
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
 * one. A snapshot may still hold a finish time that is past for this browser (the API has not
 * applied the event yet, or the browser clock is ahead of the server's); without this gap the
 * reloads would then follow each other with no pause, and so would those at every cycle end of a
 * continuous factory job.
 */
const STATION_DUE_REFRESH_MIN_GAP_MS = 1_000
const STATION_LIVE_PROGRESS_TICK_MS = 250

/**
 * Milliseconds the due-event refresh waits before reloading the snapshots for the earliest finish
 * time they hold.
 *
 * It waits until that finish time, and at least until `STATION_DUE_REFRESH_MIN_GAP_MS` after the
 * start of the last due-event reload. A past finish time is thus reloaded at once when no reload
 * ran in the last second, and otherwise once the gap has passed.
 *
 * @param earliestFinishAtMs The earliest finish time of the snapshot, in epoch milliseconds.
 * @param nowMs The current time.
 * @param lastRefreshStartedAtMs The start of the last due-event reload, or `null` if none ran.
 * @returns The delay before the next reload.
 */
export function dueEventRefreshDelayMs(
  earliestFinishAtMs: number,
  nowMs: number,
  lastRefreshStartedAtMs: number | null,
): number {
  const untilGapEndsMs =
    lastRefreshStartedAtMs === null
      ? 0
      : lastRefreshStartedAtMs + STATION_DUE_REFRESH_MIN_GAP_MS - nowMs
  return Math.max(0, earliestFinishAtMs - nowMs, untilGapEndsMs)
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
  const [activeMiningOperations, setActiveMiningOperations] = useState<ActiveMiningOperationRow[]>(
    [],
  )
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
      setActiveMiningOperations(stationSnapshot.activeMiningOperations)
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
    const constructionFinishTimes = buildings
      .map((building) =>
        building.status !== 'idle' && building.upgradeFinishAt
          ? Date.parse(building.upgradeFinishAt)
          : Number.NaN,
      )
      .filter((value) => Number.isFinite(value))
    const miningFinishTimes = activeMiningOperations
      .map((operation) =>
        operation.phaseFinishAt ? Date.parse(operation.phaseFinishAt) : Number.NaN,
      )
      .filter((value) => Number.isFinite(value))
    // The end of a running factory cycle brings its outputs and starts or blocks the next cycle.
    const factoryCycleFinishTimes = buildings
      .map((building) => building.factoryJob?.cycleFinishAt ?? null)
      .filter((value) => value !== null)
      .map((value) => Date.parse(value))
      .filter((value) => Number.isFinite(value))
    const refreshAtTimes = [
      ...constructionFinishTimes,
      ...miningFinishTimes,
      ...factoryCycleFinishTimes,
    ]

    if (refreshAtTimes.length === 0) {
      return
    }

    const earliestFinishAtMs = Math.min(...refreshAtTimes)
    const initialDelayMs = dueEventRefreshDelayMs(
      earliestFinishAtMs,
      Date.now(),
      lastDueRefreshStartedAtMsRef.current,
    )
    let isCancelled = false
    let timeoutHandle: ReturnType<typeof setTimeout> | undefined

    const refreshSnapshots = async () => {
      lastDueRefreshStartedAtMsRef.current = Date.now()
      try {
        await refreshStationThenMap()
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
  }, [activeMiningOperations, buildings, markSnapshotsRefreshed, refreshStationThenMap])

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
    startProductionInBuilding,
    stopProductionInBuilding,
    deployMiningRigToAsteroid,
    recallMiningOperationById,
  }
}
