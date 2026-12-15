import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { buildStationPanelContext } from '../../../test/fixtures/stationPanelContext'
import { BuildingPanelShell } from './BuildingPanelShell'

describe('BuildingPanelShell', () => {
  it('titles the panel with the building name it is given', () => {
    render(
      <BuildingPanelShell
        placeholder="Placeholder"
        data={{
          buildingId: 'building-1',
          buildingName: 'Survey Array',
          slotIndex: 1,
          level: 2,
          status: 'idle',
        }}
        context={buildStationPanelContext()}
      />,
    )

    expect(screen.getByRole('heading', { name: 'Survey Array' })).toBeInTheDocument()
  })

  it('disables upgrade action when building is already upgrading', () => {
    render(
      <BuildingPanelShell
        placeholder="Placeholder"
        data={{
          buildingId: 'building-1',
          buildingName: 'Refinery',
          slotIndex: 1,
          level: 1,
          status: 'upgrading',
        }}
        context={buildStationPanelContext()}
      />,
    )

    const button = screen.getByRole('button', { name: /upgrading/i })
    expect(button).toBeDisabled()
  })

  it('triggers upgrade callback when building is idle', () => {
    const onUpgradeBuilding = vi.fn(async () => {})

    render(
      <BuildingPanelShell
        placeholder="Placeholder"
        data={{
          buildingId: 'building-1',
          buildingName: 'Refinery',
          slotIndex: 1,
          level: 1,
          status: 'idle',
        }}
        context={buildStationPanelContext({ onUpgradeBuilding })}
      />,
    )

    fireEvent.click(screen.getByRole('button', { name: /^upgrade$/i }))
    expect(onUpgradeBuilding).toHaveBeenCalledWith('building-1')
  })
})
