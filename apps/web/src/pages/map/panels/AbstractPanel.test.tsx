import { render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { StationContext } from '../../../features/station/stationContext'
import { buildStationContextValue } from '../../../test/fixtures/stationContext'
import { AbstractPanel } from './AbstractPanel'
import { CatalogTestProvider } from '../../../test/fixtures/CatalogTestProvider'

const baseProps = {
  onClose: vi.fn(),
}

describe('AbstractPanel', () => {
  const stationState = buildStationContextValue()

  it('renders station panel when selected element is station', () => {
    render(
      <StationContext.Provider value={stationState}>
        <CatalogTestProvider>
          <AbstractPanel
            {...baseProps}
            selectedElement={{
              type: 'station',
              data: { id: 'station-1', name: 'Commander Base', x: 140, y: -25 },
            }}
          />
        </CatalogTestProvider>
      </StationContext.Provider>,
    )

    expect(screen.getByText('Station')).toBeInTheDocument()
    expect(screen.getByText('Commander Base')).toBeInTheDocument()
  })

  it('renders asteroid panel when selected element is asteroid', () => {
    render(
      <StationContext.Provider value={stationState}>
        <CatalogTestProvider>
          <AbstractPanel
            {...baseProps}
            selectedElement={{
              type: 'asteroid',
              data: {
                id: 'ast-1',
                x: 10,
                y: 20,
                isScanned: true,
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
})
