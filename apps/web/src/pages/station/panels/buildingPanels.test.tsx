import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { renderBuildingPanel } from './buildingPanels'
import { buildStationPanelContext } from '../../../test/fixtures/stationRows'
import type { BuildingPanelData } from './types'

function panelData(buildingType: string, buildingName: string): BuildingPanelData {
  return {
    buildingId: 'building-1',
    buildingType,
    buildingName,
    slotIndex: 5,
    level: 1,
    status: 'idle',
    upgradeStartedAt: null,
    upgradeFinishAt: null,
    nextLevel: null,
    factoryJob: null,
  }
}

describe('renderBuildingPanel', () => {
  it('shows the Trade Dock panel for a trade_dock', () => {
    render(
      renderBuildingPanel({
        data: panelData('trade_dock', 'Trade Dock'),
        context: buildStationPanelContext(),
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
        context: buildStationPanelContext(),
      }),
    )

    expect(screen.getByText('Type: unknown_bay')).toBeInTheDocument()
  })
})
