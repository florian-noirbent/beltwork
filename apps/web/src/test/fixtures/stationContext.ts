import { vi } from 'vitest'
import type { StationContextValue } from '../../features/station/stationContext'
import { toMapElements } from '../../features/station/mapElements'
import type { MapElement, MapSnapshot } from '../../types/app'

/** As `useStationState` does. A snapshot without hubs is read as one with none. */
export function toMapEntities(
  snapshot: Pick<MapSnapshot, 'stations' | 'asteroids'> & Partial<Pick<MapSnapshot, 'hubs'>>,
): MapElement[] {
  return toMapElements({ hubs: [], ...snapshot })
}

/** Every action is a spy that resolves immediately. The result can be mutated before rendering. */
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
    mapEntities: [],
    buildings: [],
    buildableBuildings: [],
    miningRigCapacity: 1,
    docksMiningRateUnitsPerMin: 60,
    miningRig: { cargoUnits: 600, moveSpeedUnitsPerMin: 300 },
    activeMiningOperations: [],
    constructionQueue: { capacity: 0, jobs: [] },
    miningQueue: { capacity: 0, trips: [] },
    stationStatus: null,
    isStationActionPending: false,
    snapshotRefreshRevision: 0,
    selectedElementRef: null,
    setSelectedElementRef: vi.fn(),
    clearSelectedElement: vi.fn(),
    refreshMapSnapshot: vi.fn(async () => {}),
    refreshStationSnapshot: vi.fn(async () => {}),
    buildBuildingInSlot: vi.fn(async () => {}),
    upgradeBuildingById: vi.fn(async () => {}),
    cancelConstructionById: vi.fn(async () => {}),
    cancelWaitingBuildById: vi.fn(async () => {}),
    cancelWaitingTripById: vi.fn(async () => {}),
    discardInventoryGoods: vi.fn(async () => {}),
    startProductionInBuilding: vi.fn(async () => {}),
    stopProductionInBuilding: vi.fn(async () => {}),
    deployMiningRigToAsteroid: vi.fn(async () => {}),
    recallMiningOperationById: vi.fn(async () => {}),
    ...overrides,
  }
}
