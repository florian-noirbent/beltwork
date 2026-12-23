import { vi } from 'vitest'
import type { StationContextValue } from '../../features/station/stationContext'
import { toMapElements } from '../../features/station/mapElements'
import type { MapElement, MapSnapshot } from '../../types/app'

/**
 * Derives map entities from a snapshot the same way `useStationState` does (`toMapElements`).
 * A snapshot without hubs is read as one with none.
 *
 * @param snapshot Map snapshot holding stations, asteroids and possibly hubs.
 * @returns Stations first, then hubs, then asteroids, as map elements.
 */
export function toMapEntities(
  snapshot: Pick<MapSnapshot, 'stations' | 'asteroids'> & Partial<Pick<MapSnapshot, 'hubs'>>,
): MapElement[] {
  return toMapElements({ hubs: [], ...snapshot })
}

/**
 * Builds a complete, typed station context value for component tests.
 *
 * Every action is a `vi.fn()` spy that resolves immediately. Tests override only the fields they
 * care about, and the result can be mutated before rendering.
 *
 * @param overrides Fields that replace the defaults.
 * @returns Station context value accepted by `StationContext.Provider`.
 */
export function buildStationContextValue(
  overrides: Partial<StationContextValue> = {},
): StationContextValue {
  return {
    inventory: [],
    inventoryError: null,
    mapSnapshot: {
      worldBounds: { minX: 0, maxX: 10000, minY: 0, maxY: 10000 },
      stations: [],
      hubs: [],
      asteroids: [],
      scanArea: { x: 0, y: 0, rangeUnits: 1200 },
      cycler: null,
    },
    mapError: null,
    isMapLoading: false,
    playerStation: null,
    playerAnchor: null,
    mapEntities: [],
    buildings: [],
    buildableBuildings: [],
    miningRigCapacity: 1,
    docksMiningRateUnitsPerMin: 60,
    miningRig: { cargoUnits: 600, moveSpeedUnitsPerMin: 300 },
    activeMiningOperations: [],
    stationStatus: null,
    uiNowMs: Date.now(),
    isStationActionPending: false,
    isBuildingPending: false,
    isShellRefreshPending: false,
    snapshotRefreshRevision: 0,
    selectedElementRef: null,
    setSelectedElementRef: vi.fn(),
    clearSelectedElement: vi.fn(),
    refreshMapSnapshot: vi.fn(async () => {}),
    refreshStationSnapshot: vi.fn(async () => {}),
    refreshShellData: vi.fn(async () => true),
    buildBuildingInSlot: vi.fn(async () => {}),
    upgradeBuildingById: vi.fn(async () => {}),
    cancelConstructionById: vi.fn(async () => {}),
    discardInventoryGoods: vi.fn(async () => {}),
    startProductionInBuilding: vi.fn(async () => {}),
    stopProductionInBuilding: vi.fn(async () => {}),
    deployMiningRigToAsteroid: vi.fn(async () => {}),
    recallMiningOperationById: vi.fn(async () => {}),
    ...overrides,
  }
}
