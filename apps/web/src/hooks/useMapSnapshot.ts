import { useCallback, useEffect, useMemo, useState } from 'react'
import { fetchMapSnapshot } from '../features/station/api'
import { selectionOnMap, toMapElements } from '../features/station/mapElements'
import type { MapElementRef, MapSnapshot } from '../types/app'

const EMPTY_MAP: MapSnapshot = {
  worldBounds: { minX: 0, maxX: 10000, minY: 0, maxY: 10000 },
  stations: [],
  hubs: [],
  asteroids: [],
  scanArea: null,
  cycler: null,
}

/** The last map snapshot, loaded on mount, and the element selected on it. */
export function useMapSnapshot() {
  const [mapSnapshot, setMapSnapshot] = useState(EMPTY_MAP)
  const [selectedElementRef, setSelectedElementRef] = useState<MapElementRef | null>(null)
  const [mapError, setMapError] = useState<string | null>(null)
  const [isMapLoading, setIsMapLoading] = useState(true)

  const mapEntities = useMemo(() => toMapElements(mapSnapshot), [mapSnapshot])

  const applyMapSnapshot = useCallback((snapshot: MapSnapshot) => {
    setMapSnapshot(snapshot)
    setSelectedElementRef((previous) => selectionOnMap(previous, snapshot))
    setMapError(null)
  }, [])

  const refreshMapSnapshot = useCallback(async () => {
    applyMapSnapshot(await fetchMapSnapshot())
  }, [applyMapSnapshot])

  const clearSelectedElement = useCallback(() => {
    setSelectedElementRef(null)
  }, [])

  useEffect(() => {
    let isMounted = true

    async function loadMapSnapshot() {
      try {
        const snapshot = await fetchMapSnapshot()
        if (isMounted) {
          applyMapSnapshot(snapshot)
        }
      } catch {
        if (isMounted) {
          applyMapSnapshot(EMPTY_MAP)
          setMapError('unavailable')
        }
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
  }, [applyMapSnapshot])

  return {
    mapSnapshot,
    mapEntities,
    mapError,
    isMapLoading,
    selectedElementRef,
    setSelectedElementRef,
    clearSelectedElement,
    refreshMapSnapshot,
  }
}
