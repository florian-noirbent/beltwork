import { vi } from 'vitest'
import type { StationDrift } from '../../types/app'
import type { StationContextValue } from '../../features/station/stationContext'

type PlayerStation = NonNullable<StationContextValue['playerStation']>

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
    buildings: [],
    buildableBuildings: [],
    miningRigCapacity: 1,
    docksMiningRateUnitsPerMin: 60,
    miningRig: { cargoUnits: 600, moveSpeedUnitsPerMin: 300 },
    freighterCapacity: 0,
    drift: null,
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
    moveBuildingToSlot: vi.fn(async () => {}),
    cancelWaitingBuildById: vi.fn(async () => {}),
    cancelWaitingTripById: vi.fn(async () => {}),
    discardInventoryGoods: vi.fn(async () => {}),
    startProductionInBuilding: vi.fn(async () => {}),
    stopProductionInBuilding: vi.fn(async () => {}),
    deployMiningRigToAsteroid: vi.fn(async () => {}),
    setCourse: vi.fn(async () => {}),
    recallMiningOperationById: vi.fn(async () => {}),
    ...overrides,
  }
}

export function buildPlayerStation(change: Partial<PlayerStation> = {}): PlayerStation {
  return {
    id: 'station-1',
    x: 2_000,
    y: 2_000,
    course: null,
    tier: { tier: 1, name: 'Outpost', totalLevels: 1, minTotalLevels: 0, next: null },
    ...change,
  }
}

/** Of Station Thrusters at level 1, at 1 water per unit. */
export function buildStationDrift(change: Partial<StationDrift> = {}): StationDrift {
  return {
    speedUnitsPerHour: 3.6,
    reachUnits: 600,
    consumes: [{ resourceKey: 'water', rateMillionthsPerMs: 1 }],
    parking: { minBorderDistance: 1_000, minHubDistance: 500, minStationDistance: 120 },
    ...change,
  }
}
