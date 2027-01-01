import { render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { describe, expect, it, vi } from 'vitest'
import { StationContext } from '../../../features/station/stationContext'
import { buildStationContextValue } from '../../../test/fixtures/stationContext'
import { AbstractPanel } from './AbstractPanel'
import { CatalogTestProvider } from '../../../test/fixtures/CatalogTestProvider'
import { buildMarketFeed } from '../../../test/fixtures/mapPanelContext'

vi.mock('../../../features/station/api', () => ({
  fetchStationProfile: () => new Promise(() => {}),
}))

const baseProps = {
  onClose: vi.fn(),
  market: buildMarketFeed(),
}

describe('AbstractPanel', () => {
  const stationState = buildStationContextValue()

  it('renders station panel when selected element is station', () => {
    render(
      <StationContext.Provider value={stationState}>
        <CatalogTestProvider>
          <AbstractPanel
            {...baseProps}
            onHelpSent={vi.fn()}
            selectedElement={{
              type: 'station',
              data: {
                id: 'station-1',
                name: 'Commander Base',
                x: 140,
                y: -25,
                course: null,
                arrivesAtMs: null,
                tier: 1,
                helpRequest: null,
              },
            }}
          />
        </CatalogTestProvider>
      </StationContext.Provider>,
    )

    expect(screen.getByText('Commander Base')).toBeInTheDocument()
  })

  it('renders asteroid panel when selected element is asteroid', () => {
    render(
      <StationContext.Provider value={stationState}>
        <CatalogTestProvider>
          <AbstractPanel
            {...baseProps}
            onHelpSent={vi.fn()}
            selectedElement={{
              type: 'asteroid',
              data: {
                id: 'ast-1',
                x: 10,
                y: 20,
                isScanned: true,
                drift: { x: 0, y: 0 },
                inScanRange: true,
                name: 'Metal-Rich Fragment',
                yieldMultiplier: 1.15,
                scannedRemainingUnits: 999,
              },
            }}
          />
        </CatalogTestProvider>
      </StationContext.Provider>,
    )

    expect(screen.getByText('Asteroid')).toBeInTheDocument()
    expect(screen.getByText('Metal-Rich Fragment')).toBeInTheDocument()
  })

  it('renders the hub panel, fed by the market feed it is given, when the selected element is a hub', () => {
    render(
      <MemoryRouter>
        <StationContext.Provider value={stationState}>
          <CatalogTestProvider>
            <AbstractPanel
              {...baseProps}
              onHelpSent={vi.fn()}
              selectedElement={{
                type: 'hub',
                data: {
                  id: 'ares_depot',
                  name: 'Ares Freight Depot',
                  operator: 'mars',
                  x: 1500,
                  y: 0,
                },
              }}
            />
          </CatalogTestProvider>
        </StationContext.Provider>
      </MemoryRouter>,
    )

    expect(screen.getByText('Trading hub')).toBeInTheDocument()
    expect(screen.getByText('Ares Freight Depot')).toBeInTheDocument()
    // The distance comes from the market feed of the props.
    expect(screen.getByText('1,500 units')).toBeInTheDocument()
  })
})
