import { render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { renderBuildingPanel } from './buildingPanels'
import type { BuildingPanelData, StationPanelContext } from './types'

function createContext(): StationPanelContext {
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
    onRecallMiningOperation: vi.fn(async () => {}),
    onGoToMap: vi.fn(),
  }
}

function panelData(buildingType: string, buildingName: string): BuildingPanelData {
  return {
    buildingId: 'building-1',
    buildingType,
    buildingName,
    slotIndex: 5,
    level: 1,
    status: 'idle',
  }
}

describe('renderBuildingPanel', () => {
  it('shows the Trade Dock panel for a trade_dock', () => {
    render(
      renderBuildingPanel({
        data: panelData('trade_dock', 'Trade Dock'),
        context: createContext(),
      }),
    )

    expect(screen.getByRole('heading', { name: 'Trade Dock' })).toBeInTheDocument()
    expect(screen.getByText('Freighters and trade trips placeholder.')).toBeInTheDocument()
    expect(screen.queryByText('Type: trade_dock')).not.toBeInTheDocument()
  })

  it('falls back to the generic panel for a building type without a panel of its own', () => {
    render(
      renderBuildingPanel({
        data: panelData('unknown_bay', 'Unknown Bay'),
        context: createContext(),
      }),
    )

    expect(screen.getByText('Type: unknown_bay')).toBeInTheDocument()
  })
})
