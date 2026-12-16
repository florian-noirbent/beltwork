import { apiRoutes } from '@beltwork/contracts'
import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { StationContext } from '../../../features/station/stationContext'
import { buildStationContextValue } from '../../../test/fixtures/stationContext'
import { ApiRequestError } from '../../../api/errors'
import { AsteroidPanel } from './AsteroidPanel'
import { CatalogTestProvider } from '../../../test/fixtures/CatalogTestProvider'
import type { MapAsteroid } from '../../../types/app'

const scanAsteroidMock = vi.fn<(asteroidId: string) => Promise<void>>(async () => {})

vi.mock('../../../features/station/api', () => ({
  scanAsteroid: (asteroidId: string) => scanAsteroidMock(asteroidId),
}))

function buildState() {
  return buildStationContextValue()
}

describe('AsteroidPanel', () => {
  it('runs scan and refreshes map on success', async () => {
    const state = buildState()

    render(
      <StationContext.Provider value={state}>
        <CatalogTestProvider>
          <AsteroidPanel
            asteroid={{ id: 'ast-1', x: 10, y: 20, isScanned: false, inScanRange: true }}
            context={{ onClose: vi.fn() }}
          />
        </CatalogTestProvider>
      </StationContext.Provider>,
    )

    fireEvent.click(screen.getByRole('button', { name: 'Scan' }))

    expect(await screen.findByText('Scan completed for target ast-1.')).toBeInTheDocument()
    expect(scanAsteroidMock).toHaveBeenCalledWith('ast-1')
    expect(state.refreshMapSnapshot).toHaveBeenCalledTimes(1)
  })

  it('shows failure when scan request fails', async () => {
    const state = buildState()
    scanAsteroidMock.mockRejectedValueOnce(new Error('boom'))

    render(
      <StationContext.Provider value={state}>
        <CatalogTestProvider>
          <AsteroidPanel
            asteroid={{ id: 'ast-2', x: 10, y: 20, isScanned: false, inScanRange: true }}
            context={{ onClose: vi.fn() }}
          />
        </CatalogTestProvider>
      </StationContext.Provider>,
    )

    fireEvent.click(screen.getByRole('button', { name: 'Scan' }))

    expect(await screen.findByText('Scan failed for target ast-2.')).toBeInTheDocument()
    expect(state.refreshMapSnapshot).not.toHaveBeenCalled()
  })

  it('deploys mining rig and shows success message', async () => {
    const state = buildState()

    render(
      <StationContext.Provider value={state}>
        <CatalogTestProvider>
          <AsteroidPanel
            asteroid={{ id: 'ast-3', x: 10, y: 20, isScanned: true, inScanRange: true }}
            context={{ onClose: vi.fn() }}
          />
        </CatalogTestProvider>
      </StationContext.Provider>,
    )

    fireEvent.click(screen.getByRole('button', { name: 'Deploy mining rig' }))

    expect(await screen.findByText('Mining rig deployed toward target ast-3.')).toBeInTheDocument()
    expect(state.deployMiningRigToAsteroid).toHaveBeenCalledWith('ast-3')
  })

  it('names the cause when a launch is refused with storage_full', async () => {
    const state = buildState()
    vi.mocked(state.deployMiningRigToAsteroid).mockRejectedValueOnce(
      new ApiRequestError(apiRoutes.mining.startOperation, 409, 'storage_full'),
    )

    render(
      <StationContext.Provider value={state}>
        <CatalogTestProvider>
          <AsteroidPanel
            asteroid={{ id: 'ast-7', x: 10, y: 20, isScanned: true, inScanRange: true }}
            context={{ onClose: vi.fn() }}
          />
        </CatalogTestProvider>
      </StationContext.Provider>,
    )

    fireEvent.click(screen.getByRole('button', { name: 'Deploy mining rig' }))

    expect(
      await screen.findByText(/^Storage is over capacity\. Build or upgrade storage/),
    ).toBeInTheDocument()
  })

  it('names the cause when a launch is refused with insufficient_power', async () => {
    const state = buildState()
    vi.mocked(state.deployMiningRigToAsteroid).mockRejectedValueOnce(
      new ApiRequestError(apiRoutes.mining.startOperation, 409, 'insufficient_power'),
    )

    render(
      <StationContext.Provider value={state}>
        <CatalogTestProvider>
          <AsteroidPanel
            asteroid={{ id: 'ast-8', x: 10, y: 20, isScanned: true, inScanRange: true }}
            context={{ onClose: vi.fn() }}
          />
        </CatalogTestProvider>
      </StationContext.Provider>,
    )

    fireEvent.click(screen.getByRole('button', { name: 'Deploy mining rig' }))

    expect(
      await screen.findByText(
        'Not enough power to launch this rig. Build or upgrade the fusion reactor, supply it with water, or wait for a rig to return.',
      ),
    ).toBeInTheDocument()
  })

  it('shows a general failure when a launch fails for another reason', async () => {
    const state = buildState()
    vi.mocked(state.deployMiningRigToAsteroid).mockRejectedValueOnce(
      new ApiRequestError(apiRoutes.mining.startOperation, 409, 'no_available_mining_rig'),
    )

    render(
      <StationContext.Provider value={state}>
        <CatalogTestProvider>
          <AsteroidPanel
            asteroid={{ id: 'ast-8', x: 10, y: 20, isScanned: true, inScanRange: true }}
            context={{ onClose: vi.fn() }}
          />
        </CatalogTestProvider>
      </StationContext.Provider>,
    )

    fireEvent.click(screen.getByRole('button', { name: 'Deploy mining rig' }))

    expect(
      await screen.findByText('Mining rig deployment failed for target ast-8.'),
    ).toBeInTheDocument()
  })

  it('renders mining rig activity only for the selected asteroid', () => {
    const state = buildState()
    state.activeMiningOperations = [
      {
        id: 'aaaaaaa1-0000-0000-0000-000000000001',
        asteroidId: 'ast-5',
        status: 'mining',
        phaseStartedAt: '2026-03-11T12:00:00.000Z',
        phaseFinishAt: '2026-03-11T12:01:00.000Z',
        returnOriginProgress: null,
        quantity: 10,
        quantityTarget: 60,
        cargoCapacity: 600,
        estimatedAsteroidRemainingUnits: 500,
        asteroidRemainingUnitsAtLaunch: 500,
        miningRateUnitsPerMin: 60,
      },
      {
        id: 'bbbbbbb2-0000-0000-0000-000000000002',
        asteroidId: 'ast-6',
        status: 'flying_to_destination',
        phaseStartedAt: '2026-03-11T12:00:00.000Z',
        phaseFinishAt: '2026-03-11T12:01:00.000Z',
        returnOriginProgress: null,
        quantity: 0,
        quantityTarget: 0,
        cargoCapacity: 600,
        estimatedAsteroidRemainingUnits: 400,
        asteroidRemainingUnitsAtLaunch: null,
        miningRateUnitsPerMin: 60,
      },
    ]
    state.uiNowMs = Date.parse('2026-03-11T12:00:30.000Z')

    render(
      <StationContext.Provider value={state}>
        <CatalogTestProvider>
          <AsteroidPanel
            asteroid={{
              id: 'ast-5',
              x: 10,
              y: 20,
              isScanned: true,
              inScanRange: true,
              name: 'Target',
            }}
            context={{ onClose: vi.fn() }}
          />
        </CatalogTestProvider>
      </StationContext.Provider>,
    )

    expect(screen.getByText('Mining rig activity')).toBeInTheDocument()
    expect(screen.getByText('Op #aaaaaaa1')).toBeInTheDocument()
    expect(screen.queryByText('Op #bbbbbbb2')).not.toBeInTheDocument()
  })

  it('shows empty state when selected asteroid has no active mining operation', () => {
    const state = buildState()

    render(
      <StationContext.Provider value={state}>
        <CatalogTestProvider>
          <AsteroidPanel
            asteroid={{
              id: 'ast-9',
              x: 10,
              y: 20,
              isScanned: true,
              inScanRange: true,
              name: 'Quiet Rock',
            }}
            context={{ onClose: vi.fn() }}
          />
        </CatalogTestProvider>
      </StationContext.Provider>,
    )

    expect(screen.getByText('No active mining operation on this asteroid.')).toBeInTheDocument()
  })

  describe('scanner rules', () => {
    function renderPanel(asteroid: MapAsteroid, state = buildState()) {
      render(
        <StationContext.Provider value={state}>
          <CatalogTestProvider>
            <AsteroidPanel asteroid={asteroid} context={{ onClose: vi.fn() }} />
          </CatalogTestProvider>
        </StationContext.Provider>,
      )
      return state
    }

    it('disables the scan without a built scanner and says to build one', () => {
      const state = buildState()
      state.mapSnapshot = { ...state.mapSnapshot, scanArea: null }
      renderPanel({ id: 'ast-s1', x: 10, y: 20, isScanned: false, inScanRange: false }, state)

      expect(screen.getByRole('button', { name: 'Scan' })).toBeDisabled()
      expect(
        screen.getByText('No built scanner. Build the Scanner and Survey to scan asteroids.'),
      ).toBeInTheDocument()
    })

    it('disables the scan of an asteroid out of range and says to upgrade the scanner', () => {
      renderPanel({ id: 'ast-s2', x: 9000, y: 9000, isScanned: false, inScanRange: false })

      expect(screen.getByRole('button', { name: 'Scan' })).toBeDisabled()
      expect(
        screen.getByText(
          'This asteroid is beyond your scanner range. Upgrade the scanner to reach it.',
        ),
      ).toBeInTheDocument()
    })

    it('enables the scan of an asteroid in range, scanned or not', () => {
      renderPanel({ id: 'ast-s3', x: 10, y: 20, isScanned: true, inScanRange: true })

      expect(screen.getByRole('button', { name: 'Scan' })).toBeEnabled()
      expect(screen.queryByText(/scanner range|No built scanner/)).not.toBeInTheDocument()
    })

    it('disables the launch at an asteroid the player has not scanned', () => {
      const state = renderPanel({ id: 'ast-s4', x: 10, y: 20, isScanned: false, inScanRange: true })

      const deploy = screen.getByRole('button', { name: 'Scan required' })
      expect(deploy).toBeDisabled()
      fireEvent.click(deploy)
      expect(state.deployMiningRigToAsteroid).not.toHaveBeenCalled()
      expect(
        screen.getByText('Scan this asteroid before you send a rig to it.'),
      ).toBeInTheDocument()
    })

    it('keeps the launch disabled for want of a rig whether scanned or not', () => {
      const state = buildState()
      state.activeMiningOperations = []
      state.miningRigCapacity = 0
      renderPanel({ id: 'ast-s5', x: 10, y: 20, isScanned: false, inScanRange: true }, state)

      expect(screen.getByRole('button', { name: 'No rig available' })).toBeDisabled()
    })

    it.each([
      ['scanner_required', 'No built scanner. Build the Scanner and Survey to scan asteroids.'],
      [
        'out_of_range',
        'This asteroid is beyond your scanner range. Upgrade the scanner to reach it.',
      ],
    ] as const)('names the cause when the API refuses a scan with %s', async (code, message) => {
      scanAsteroidMock.mockRejectedValueOnce(
        new ApiRequestError(apiRoutes.map.scanAsteroid, 409, code),
      )
      renderPanel({ id: 'ast-s6', x: 10, y: 20, isScanned: false, inScanRange: true })

      fireEvent.click(screen.getByRole('button', { name: 'Scan' }))

      expect(await screen.findByText(message, { selector: '.text-amber-200' })).toBeInTheDocument()
    })

    it('names the cause when the API refuses a launch with scan_required', async () => {
      const state = buildState()
      vi.mocked(state.deployMiningRigToAsteroid).mockRejectedValueOnce(
        new ApiRequestError(apiRoutes.mining.startOperation, 409, 'scan_required'),
      )
      renderPanel({ id: 'ast-s7', x: 10, y: 20, isScanned: true, inScanRange: true }, state)

      fireEvent.click(screen.getByRole('button', { name: 'Deploy mining rig' }))

      expect(
        await screen.findByText('Scan this asteroid before you send a rig to it.'),
      ).toBeInTheDocument()
    })
  })

  describe('mining rate', () => {
    function renderScanned(docksMiningRateUnitsPerMin: number | null, yieldMultiplier?: number) {
      render(
        <StationContext.Provider value={buildStationContextValue({ docksMiningRateUnitsPerMin })}>
          <CatalogTestProvider>
            <AsteroidPanel
              asteroid={{
                id: 'ast-r',
                x: 10,
                y: 20,
                isScanned: true,
                inScanRange: true,
                name: 'Rich',
                yieldMultiplier,
              }}
              context={{ onClose: vi.fn() }}
            />
          </CatalogTestProvider>
        </StationContext.Provider>,
      )
    }

    it('shows the rate a rig sent now gets: the docks rate times the yield multiplier', () => {
      // Docks at level 2 (60 * 1.09) at a metal-rich fragment (1.15), as the server stores it.
      renderScanned(65.4, 1.15)

      expect(screen.getByText('Yield multiplier: 1.15')).toBeInTheDocument()
      expect(screen.getByText('Mining rate of a rig sent now: 75.21 units/min')).toBeInTheDocument()
    })

    it('shows no rate without built mining docks', () => {
      renderScanned(null, 1.15)

      expect(
        screen.getByText('Mining rate of a rig sent now: n/a (no built mining docks)'),
      ).toBeInTheDocument()
    })
  })
})
