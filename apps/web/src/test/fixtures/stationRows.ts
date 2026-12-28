import type { BuildableBuilding, StationBuilding, StationStatus } from '@beltwork/contracts'
import { vi } from 'vitest'
import { toStationSnapshot } from '../../features/station/snapshotMapping'
import type { StationPanelContext } from '../../pages/station/panels/types'
import type { BuildableBuildingRow, BuildingRow, StationStatusRow } from '../../types/app'
import {
  buildBuildableBuilding,
  buildStationBuilding,
  buildStationSnapshotResponse,
  buildStationStatus,
} from './apiResponses'

/**
 * Station view models, mapped from bodies built with the contract fixtures, so a row a test uses is
 * one the API could send.
 */

export function buildBuildingRow(overrides: Partial<StationBuilding> = {}): BuildingRow {
  const snapshot = buildStationSnapshotResponse({ buildings: [buildStationBuilding(overrides)] })
  return toStationSnapshot(snapshot).buildings[0]
}

export function buildBuildableBuildingRow(
  overrides: Partial<BuildableBuilding> = {},
): BuildableBuildingRow {
  const snapshot = buildStationSnapshotResponse({
    buildable_buildings: [buildBuildableBuilding(overrides)],
  })
  return toStationSnapshot(snapshot).buildableBuildings[0]
}

export function buildStationStatusRow(overrides: Partial<StationStatus> = {}): StationStatusRow {
  return toStationSnapshot(buildStationSnapshotResponse({ status: buildStationStatus(overrides) }))
    .status
}

/** With an empty station at full speed and spy actions. */
export function buildStationPanelContext(
  overrides: Partial<StationPanelContext> = {},
): StationPanelContext {
  return {
    inventory: [],
    buildings: [],
    buildableBuildings: [],
    missingBuildingType: null,
    miningRigCapacity: 1,
    activeMiningOperations: [],
    constructionQueue: { capacity: 0, jobs: [] },
    miningQueue: { capacity: 0, trips: [] },
    stationStatus: buildStationStatusRow(),
    isActionPending: false,
    actionError: null,
    onBuildBuilding: vi.fn(async () => {}),
    onUpgradeBuilding: vi.fn(async () => {}),
    onCancelConstruction: vi.fn(async () => {}),
    onCancelWaitingBuild: vi.fn(async () => {}),
    onCancelWaitingTrip: vi.fn(async () => {}),
    onDiscardGoods: vi.fn(async () => {}),
    onStartProduction: vi.fn(async () => {}),
    onStopProduction: vi.fn(async () => {}),
    onRecallMiningOperation: vi.fn(async () => {}),
    onGoToMap: vi.fn(),
    ...overrides,
  }
}
