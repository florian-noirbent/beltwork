import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  createStationBuilding,
  fetchMapSnapshot,
  recallMiningOperation,
  fetchStationSnapshot,
  startMiningOperation,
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
} from '../types/app'

const defaultWorldBounds = {
  minX: 0,
  maxX: 10000,
  minY: 0,
  maxY: 10000,
} as const
const STATION_DUE_EVENT_REFRESH_RETRY_MS = 1_000
const STATION_LIVE_PROGRESS_TICK_MS = 250

/**
 * Milliseconds the due-event refresh waits before reloading the snapshots for the earliest finish
 * time they hold.
 *
 * A finish time ahead waits until it. A past finish time is reloaded at once the first time, but
 * once a reload has run for it (or for a later time) and the new snapshot still holds it, because
 * the API has not applied the event yet or the browser clock is ahead of the server's, the next
 * reload waits the retry delay, so the reloads do not follow each other with no pause.
 *
 * @param earliestFinishAtMs The earliest finish time of the snapshot, in epoch milliseconds.
 * @param nowMs The current time.
 * @param lastRefreshedForMs The finish time the last due-event reload ran for, or `null`.
 * @returns The delay before the next reload.
 */
export function dueEventRefreshDelayMs(
  earliestFinishAtMs: number,
  nowMs: number,
  lastRefreshedForMs: number | null,
): number {
  if (earliestFinishAtMs > nowMs) {
    return earliestFinishAtMs - nowMs
  }
  if (lastRefreshedForMs !== null && earliestFinishAtMs <= lastRefreshedForMs) {
    return STATION_DUE_EVENT_REFRESH_RETRY_MS
  }
  return 0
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
  const [uiNowMs, setUiNowMs] = useState(() => Date.now())
  const [mapSnapshot, setMapSnapshot] = useState<MapSnapshot>({
    worldBounds: defaultWorldBounds,
    stations: [],
    asteroids: [],
  })
  const [inventoryError, setInventoryError] = useState<string | null>(null)
  const [mapError, setMapError] = useState<string | null>(null)
  const [isMapLoading, setIsMapLoading] = useState(true)
  const [isStationActionPending, setIsStationActionPending] = useState(false)
  const [isShellRefreshPending, setIsShellRefreshPending] = useState(false)
  const [snapshotRefreshRevision, setSnapshotRefreshRevision] = useState(0)
  // The finish time the last due-event reload ran for (`dueEventRefreshDelayMs`).
  const lastDueEventRefreshForMsRef = useRef<number | null>(null)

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
      setInventoryError(null)
    },
    [],
  )

  const refreshStationSnapshot = useCallback(async () => {
    const stationSnapshot = await fetchStationSnapshot()
    applyStationSnapshot(stationSnapshot)
  }, [applyStationSnapshot])

  const refreshShellData = useCallback(async () => {
    setIsShellRefreshPending(true)
    try {
      await Promise.all([refreshStationSnapshot(), refreshMapSnapshot()])
      markSnapshotsRefreshed()
      return true
    } catch {
      return false
    } finally {
      setIsShellRefreshPending(false)
    }
  }, [markSnapshotsRefreshed, refreshMapSnapshot, refreshStationSnapshot])

  const buildBuildingInSlot = useCallback(
    async (slotIndex: number, buildingType: string) => {
      setIsStationActionPending(true)
      try {
        const stationSnapshot = await createStationBuilding(buildingType, slotIndex)
        applyStationSnapshot(stationSnapshot)
        markSnapshotsRefreshed()
      } finally {
        setIsStationActionPending(false)
      }
    },
    [applyStationSnapshot, markSnapshotsRefreshed],
  )

  const upgradeBuildingById = useCallback(
    async (buildingId: string) => {
      setIsStationActionPending(true)
      try {
        const stationSnapshot = await upgradeStationBuilding(buildingId)
        applyStationSnapshot(stationSnapshot)
        markSnapshotsRefreshed()
      } finally {
        setIsStationActionPending(false)
      }
    },
    [applyStationSnapshot, markSnapshotsRefreshed],
  )

  const deployMiningRigToAsteroid = useCallback(
    async (asteroidId: string) => {
      setIsStationActionPending(true)
      try {
        const stationSnapshot = await startMiningOperation(asteroidId)
        applyStationSnapshot(stationSnapshot)
        markSnapshotsRefreshed()
      } finally {
        setIsStationActionPending(false)
      }
    },
    [applyStationSnapshot, markSnapshotsRefreshed],
  )

  const recallMiningOperationById = useCallback(
    async (operationId: string) => {
      setIsStationActionPending(true)
      try {
        const stationSnapshot = await recallMiningOperation(operationId)
        applyStationSnapshot(stationSnapshot)
        markSnapshotsRefreshed()
      } finally {
        setIsStationActionPending(false)
      }
    },
    [applyStationSnapshot, markSnapshotsRefreshed],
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
    const refreshAtTimes = [...constructionFinishTimes, ...miningFinishTimes]

    if (refreshAtTimes.length === 0) {
      return
    }

    const earliestFinishAtMs = Math.min(...refreshAtTimes)
    const initialDelayMs = dueEventRefreshDelayMs(
      earliestFinishAtMs,
      Date.now(),
      lastDueEventRefreshForMsRef.current,
    )
    let isCancelled = false
    let timeoutHandle: ReturnType<typeof setTimeout> | undefined

    const refreshSnapshots = async () => {
      try {
        await Promise.all([refreshStationSnapshot(), refreshMapSnapshot()])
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
      }, STATION_DUE_EVENT_REFRESH_RETRY_MS)
    }

    timeoutHandle = setTimeout(async () => {
      lastDueEventRefreshForMsRef.current = earliestFinishAtMs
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
    refreshMapSnapshot,
    refreshStationSnapshot,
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

    if (!hasLiveOperations) {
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
  }, [activeMiningOperations])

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

        setMapSnapshot({ worldBounds: defaultWorldBounds, stations: [], asteroids: [] })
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
    deployMiningRigToAsteroid,
    recallMiningOperationById,
  }
}
