import { fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom'
import { describe, expect, it } from 'vitest'
import { CatalogTestProvider } from '../../../test/fixtures/CatalogTestProvider'
import { buildBuildingRow, buildStationPanelContext } from '../../../test/fixtures/stationRows'
import type { StationPanelContext } from './types'
import { StoragePanel } from './StoragePanel'
import type { BuildingPanelData } from './types'

const storage: BuildingPanelData = {
  buildingId: 'building-2',
  buildingType: 'storage',
  buildingName: 'Storage',
  slotIndex: 2,
  level: 1,
  status: 'idle',
  upgradeStartedAt: null,
  upgradeFinishAt: null,
  nextLevel: null,
  factoryJob: null,
}

/** Shows the address the sell shortcut opened. */
function MarketProbe() {
  const location = useLocation()
  return <p>Market at {`${location.pathname}${location.search}`}</p>
}

function renderStorage(overrides: Partial<StationPanelContext>) {
  render(
    <MemoryRouter initialEntries={['/station']}>
      <CatalogTestProvider>
        <Routes>
          <Route
            path="/station"
            element={
              <StoragePanel
                data={storage}
                context={buildStationPanelContext({
                  inventory: [
                    { resourceKey: 'water', amount: 1_200 },
                    { resourceKey: 'metals', amount: 40 },
                  ],
                  ...overrides,
                })}
              />
            }
          />
          <Route path="/market" element={<MarketProbe />} />
        </Routes>
      </CatalogTestProvider>
    </MemoryRouter>,
  )
}

describe('StoragePanel', () => {
  it('offers to sell each resource at the market with a built Trade Dock', async () => {
    renderStorage({
      buildings: [buildBuildingRow({ building_type: 'trade_dock', level: 1, status: 'upgrading' })],
    })

    expect(screen.getByText('1,200')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Sell Metals' })).toHaveAttribute(
      'href',
      '/market?sell=metals',
    )
    fireEvent.click(screen.getByRole('link', { name: 'Sell Water Ice' }))

    expect(await screen.findByText('Market at /market?sell=water')).toBeInTheDocument()
  })

  it('offers no sale without a built Trade Dock, and says what selling needs', () => {
    renderStorage({
      buildings: [
        buildBuildingRow({ building_type: 'trade_dock', level: 0, status: 'constructing' }),
      ],
    })

    expect(screen.queryByRole('link', { name: /^Sell / })).toBeNull()
    expect(screen.getByText('Build a Trade Dock to sell goods at the hubs.')).toBeInTheDocument()
  })

  it('says nothing about selling with an empty inventory', () => {
    renderStorage({ inventory: [] })

    expect(screen.getByText('No inventory available.')).toBeInTheDocument()
    expect(screen.queryByText('Build a Trade Dock to sell goods at the hubs.')).toBeNull()
  })
})
