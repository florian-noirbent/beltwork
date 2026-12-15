import { vi } from 'vitest'
import type { StationPanelContext } from '../../pages/station/panels/types'

/**
 * Builds a complete, typed station panel context for panel tests: an empty station at the
 * current time, with no action pending and no error.
 *
 * Every action is a `vi.fn()` spy that resolves immediately. Tests override only the fields they
 * care about.
 *
 * @param overrides Fields that replace the defaults.
 * @returns Context accepted by every station panel.
 */
export function buildStationPanelContext(
  overrides: Partial<StationPanelContext> = {},
): StationPanelContext {
  return {
    inventory: [],
    buildableBuildings: [],
    miningRigCapacity: 1,
    activeMiningOperations: [],
    uiNowMs: Date.now(),
    isActionPending: false,
    actionError: null,
    onBuildBuilding: vi.fn(async () => {}),
    onUpgradeBuilding: vi.fn(async () => {}),
    onStartProduction: vi.fn(async () => {}),
    onStopProduction: vi.fn(async () => {}),
    onRecallMiningOperation: vi.fn(async () => {}),
    onGoToMap: vi.fn(),
    ...overrides,
  }
}
