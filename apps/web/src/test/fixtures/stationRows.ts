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
 * Station view models for component tests, mapped with `toStationSnapshot` from bodies built with
 * the contract fixtures of `apiResponses.ts`, so a row a test uses is one the API could send.
 */

/**
 * Builds a building view model.
 *
 * @param overrides Fields of the `stationBuildingSchema` body that replace the defaults of
 *   `buildStationBuilding` (an idle level 1 fusion reactor in slot 1, without a next level).
 * @returns The mapped `BuildingRow`.
 */
export function buildBuildingRow(overrides: Partial<StationBuilding> = {}): BuildingRow {
  const snapshot = buildStationSnapshotResponse({ buildings: [buildStationBuilding(overrides)] })
  return toStationSnapshot(snapshot).buildings[0]
}

/**
 * Builds a buildable building view model.
 *
 * @param overrides Fields of the `buildableBuildingSchema` body that replace the defaults of
 *   `buildBuildableBuilding` (a fusion reactor costing 80 metals, without prerequisites).
 * @returns The mapped `BuildableBuildingRow`.
 */
export function buildBuildableBuildingRow(
  overrides: Partial<BuildableBuilding> = {},
): BuildableBuildingRow {
  const snapshot = buildStationSnapshotResponse({
    buildable_buildings: [buildBuildableBuilding(overrides)],
  })
  return toStationSnapshot(snapshot).buildableBuildings[0]
}

/**
 * Builds a station status view model.
 *
 * @param overrides Fields of the `stationStatusSchema` body that replace the defaults of
 *   `buildStationStatus` (a station at full speed).
 * @returns The mapped `StationStatusRow`.
 */
export function buildStationStatusRow(overrides: Partial<StationStatus> = {}): StationStatusRow {
  return toStationSnapshot(buildStationSnapshotResponse({ status: buildStationStatus(overrides) }))
    .status
}

/**
 * Builds the context the station panels receive, with an empty station at full speed and spy
 * actions.
 *
 * @param overrides Fields that replace the defaults.
 * @returns A complete `StationPanelContext`.
 */
export function buildStationPanelContext(
  overrides: Partial<StationPanelContext> = {},
): StationPanelContext {
  return {
    inventory: [],
    buildings: [],
    buildableBuildings: [],
    miningRigCapacity: 1,
    activeMiningOperations: [],
    stationStatus: buildStationStatusRow(),
    uiNowMs: Date.now(),
    isActionPending: false,
    actionError: null,
    onBuildBuilding: vi.fn(async () => {}),
    onUpgradeBuilding: vi.fn(async () => {}),
    onCancelConstruction: vi.fn(async () => {}),
    onDiscardGoods: vi.fn(async () => {}),
    onStartProduction: vi.fn(async () => {}),
    onStopProduction: vi.fn(async () => {}),
    onRecallMiningOperation: vi.fn(async () => {}),
    onGoToMap: vi.fn(),
    ...overrides,
  }
}
