import { apiRoutes } from '@beltwork/contracts'
import { fireEvent, render, screen, within } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { StationContext } from '../../../features/station/stationContext'
import { buildStationContextValue } from '../../../test/fixtures/stationContext'
import { ApiRequestError } from '../../../api/errors'
import { AsteroidPanel } from './AsteroidPanel'
import { CatalogTestProvider } from '../../../test/fixtures/CatalogTestProvider'
import { buildMapPanelContext } from '../../../test/fixtures/mapPanelContext'
import type { ActiveMiningOperationRow, MapAsteroid } from '../../../types/app'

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
            asteroid={{
              id: 'ast-1',
              x: 10,
              y: 20,
              isScanned: false,
              inScanRange: true,
              drift: { x: 0, y: 0 },
            }}
            context={buildMapPanelContext()}
          />
        </CatalogTestProvider>
      </StationContext.Provider>,
    )

    fireEvent.click(screen.getByRole('button', { name: 'Scan' }))

    expect(await screen.findByText('Scan completed.')).toBeInTheDocument()
    expect(scanAsteroidMock).toHaveBeenCalledWith('ast-1')
    expect(state.refreshMapSnapshot).toHaveBeenCalledTimes(1)
  })

  it('puts the actions above the information on the asteroid', () => {
    render(
      <StationContext.Provider value={buildState()}>
        <CatalogTestProvider>
          <AsteroidPanel
            asteroid={{
              id: 'ast-1',
              x: 10,
              y: 20,
              isScanned: false,
              inScanRange: true,
              drift: { x: 0, y: 0 },
            }}
            context={buildMapPanelContext()}
          />
        </CatalogTestProvider>
      </StationContext.Provider>,
    )

    const actions = screen.getByRole('group', { name: 'Actions' })
    const information = screen.getByText('Unknown Asteroid')
    expect(actions.compareDocumentPosition(information)).toBe(Node.DOCUMENT_POSITION_FOLLOWING)
  })

  it('shows failure when scan request fails', async () => {
    const state = buildState()
    scanAsteroidMock.mockRejectedValueOnce(new Error('boom'))

    render(
      <StationContext.Provider value={state}>
        <CatalogTestProvider>
          <AsteroidPanel
            asteroid={{
              id: 'ast-2',
              x: 10,
              y: 20,
              isScanned: false,
              inScanRange: true,
              drift: { x: 0, y: 0 },
            }}
            context={buildMapPanelContext()}
          />
        </CatalogTestProvider>
      </StationContext.Provider>,
    )

    fireEvent.click(screen.getByRole('button', { name: 'Scan' }))

    expect(await screen.findByText('Scan failed.')).toBeInTheDocument()
    expect(state.refreshMapSnapshot).not.toHaveBeenCalled()
  })

  it('deploys mining rig and shows success message', async () => {
    const state = buildState()

    render(
      <StationContext.Provider value={state}>
        <CatalogTestProvider>
          <AsteroidPanel
            asteroid={{
              id: 'ast-3',
              x: 10,
              y: 20,
              isScanned: true,
              inScanRange: true,
              drift: { x: 0, y: 0 },
            }}
            context={buildMapPanelContext()}
          />
        </CatalogTestProvider>
      </StationContext.Provider>,
    )

    fireEvent.click(screen.getByRole('button', { name: 'Deploy mining rig' }))

    expect(await screen.findByText('Mining rig deployed.')).toBeInTheDocument()
    expect(state.deployMiningRigToAsteroid).toHaveBeenCalledWith('ast-3', false)
  })

  it('adds the trip to the queue of a VIP when every rig is out', async () => {
    const asteroid = {
      id: 'ast-3',
      x: 10,
      y: 20,
      isScanned: true,
      inScanRange: true,
      drift: { x: 0, y: 0 },
    }
    const renderWith = (state: ReturnType<typeof buildState>) => (
      <StationContext.Provider value={state}>
        <CatalogTestProvider>
          <AsteroidPanel asteroid={asteroid} context={buildMapPanelContext()} />
        </CatalogTestProvider>
      </StationContext.Provider>
    )
    const state = {
      ...buildState(),
      miningRigCapacity: 0,
      miningQueue: { capacity: 1, trips: [] },
    }
    const { rerender } = render(renderWith(state))

    fireEvent.click(screen.getByRole('button', { name: 'Add trip to queue' }))
    expect(
      await screen.findByText('Trip added to the queue. It starts when a rig is home.'),
    ).toBeInTheDocument()
    expect(state.deployMiningRigToAsteroid).toHaveBeenCalledWith('ast-3', true)

    rerender(
      renderWith({
        ...state,
        miningQueue: { capacity: 1, trips: [{ id: 'trip-1', position: 1, asteroidId: 'ast-3' }] },
      }),
    )
    expect(screen.getByRole('button', { name: 'No rig available' })).toBeDisabled()
    rerender(
      renderWith({
        ...state,
        miningQueue: { capacity: 2, trips: [{ id: 'trip-1', position: 1, asteroidId: 'ast-3' }] },
      }),
    )
    expect(screen.getByRole('button', { name: 'Already queued' })).toBeDisabled()
    fireEvent.click(screen.getByRole('button', { name: 'Cancel waiting trip 1' }))
    expect(await screen.findByText('Waiting trip cancelled.')).toBeInTheDocument()
    expect(state.cancelWaitingTripById).toHaveBeenCalledWith('trip-1')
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
            asteroid={{
              id: 'ast-7',
              x: 10,
              y: 20,
              isScanned: true,
              inScanRange: true,
              drift: { x: 0, y: 0 },
            }}
            context={buildMapPanelContext()}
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
            asteroid={{
              id: 'ast-8',
              x: 10,
              y: 20,
              isScanned: true,
              inScanRange: true,
              drift: { x: 0, y: 0 },
            }}
            context={buildMapPanelContext()}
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
            asteroid={{
              id: 'ast-8',
              x: 10,
              y: 20,
              isScanned: true,
              inScanRange: true,
              drift: { x: 0, y: 0 },
            }}
            context={buildMapPanelContext()}
          />
        </CatalogTestProvider>
      </StationContext.Provider>,
    )

    fireEvent.click(screen.getByRole('button', { name: 'Deploy mining rig' }))

    expect(await screen.findByText('Mining rig deployment failed.')).toBeInTheDocument()
  })

  it('renders mining rig activity only for the selected asteroid', () => {
    const state = buildState()
    state.activeMiningOperations = [
      {
        id: 'aaaaaaa1-0000-0000-0000-000000000001',
        asteroidId: 'ast-5',
        status: 'mining',
        startedAt: '2026-03-11T12:00:00.000Z',
        phaseStartedAt: '2026-03-11T12:00:00.000Z',
        phaseFinishAt: '2026-03-11T12:01:00.000Z',
        returnOriginProgress: null,
        quantity: 10,
        quantityTarget: 60,
        cargoCapacity: 600,
        estimatedAsteroidRemainingUnits: 500,
        asteroidRemainingUnitsAtLaunch: 500,
        miningRateUnitsPerMin: 60,
        travelMs: 300_000,
      },
      {
        id: 'bbbbbbb2-0000-0000-0000-000000000002',
        asteroidId: 'ast-6',
        status: 'flying_to_destination',
        startedAt: '2026-03-11T12:00:00.000Z',
        phaseStartedAt: '2026-03-11T12:00:00.000Z',
        phaseFinishAt: '2026-03-11T12:01:00.000Z',
        returnOriginProgress: null,
        quantity: 0,
        quantityTarget: 0,
        cargoCapacity: 600,
        estimatedAsteroidRemainingUnits: 400,
        asteroidRemainingUnitsAtLaunch: null,
        miningRateUnitsPerMin: 60,
        travelMs: 300_000,
      },
    ]

    render(
      <StationContext.Provider value={state}>
        <CatalogTestProvider>
          <AsteroidPanel
            asteroid={{
              id: 'ast-5',
              x: 10,
              y: 20,
              isScanned: true,
              drift: { x: 0, y: 0 },
              inScanRange: true,
              name: 'Target',
            }}
            context={buildMapPanelContext()}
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
              drift: { x: 0, y: 0 },
              inScanRange: true,
              name: 'Quiet Rock',
            }}
            context={buildMapPanelContext()}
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
            <AsteroidPanel asteroid={asteroid} context={buildMapPanelContext()} />
          </CatalogTestProvider>
        </StationContext.Provider>,
      )
      return state
    }

    it('disables the scan without a built scanner and says to build one', () => {
      const state = buildState()
      state.mapSnapshot = { ...state.mapSnapshot, scanArea: null }
      renderPanel(
        { id: 'ast-s1', x: 10, y: 20, isScanned: false, inScanRange: false, drift: { x: 0, y: 0 } },
        state,
      )

      expect(screen.getByRole('button', { name: 'Scan' })).toBeDisabled()
      expect(
        screen.getByText('No built scanner. Build the Scanner and Survey to scan asteroids.'),
      ).toBeInTheDocument()
    })

    it('disables the scan of an asteroid out of range and says to upgrade the scanner', () => {
      renderPanel({
        id: 'ast-s2',
        x: 9000,
        y: 9000,
        isScanned: false,
        inScanRange: false,
        drift: { x: 0, y: 0 },
      })

      expect(screen.getByRole('button', { name: 'Scan' })).toBeDisabled()
      expect(
        screen.getByText(
          'This asteroid is beyond your scanner range. Upgrade the scanner to reach it.',
        ),
      ).toBeInTheDocument()
    })

    it('enables the scan of an asteroid in range, scanned or not', () => {
      renderPanel({
        id: 'ast-s3',
        x: 10,
        y: 20,
        isScanned: true,
        inScanRange: true,
        drift: { x: 0, y: 0 },
      })

      expect(screen.getByRole('button', { name: 'Scan' })).toBeEnabled()
      expect(screen.queryByText(/scanner range|No built scanner/)).not.toBeInTheDocument()
    })

    it('disables the launch at an asteroid the player has not scanned', () => {
      const state = renderPanel({
        id: 'ast-s4',
        x: 10,
        y: 20,
        isScanned: false,
        inScanRange: true,
        drift: { x: 0, y: 0 },
      })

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
      renderPanel(
        { id: 'ast-s5', x: 10, y: 20, isScanned: false, inScanRange: true, drift: { x: 0, y: 0 } },
        state,
      )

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
      renderPanel({
        id: 'ast-s6',
        x: 10,
        y: 20,
        isScanned: false,
        inScanRange: true,
        drift: { x: 0, y: 0 },
      })

      fireEvent.click(screen.getByRole('button', { name: 'Scan' }))

      expect(await screen.findByText(message, { selector: '.text-amber-200' })).toBeInTheDocument()
    })

    it('names the cause when the API refuses a launch with scan_required', async () => {
      const state = buildState()
      vi.mocked(state.deployMiningRigToAsteroid).mockRejectedValueOnce(
        new ApiRequestError(apiRoutes.mining.startOperation, 409, 'scan_required'),
      )
      renderPanel(
        { id: 'ast-s7', x: 10, y: 20, isScanned: true, inScanRange: true, drift: { x: 0, y: 0 } },
        state,
      )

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
                drift: { x: 0, y: 0 },
                inScanRange: true,
                name: 'Rich',
                yieldMultiplier,
              }}
              context={buildMapPanelContext()}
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

  describe('trip preview and launch readiness', () => {
    const rich: MapAsteroid = {
      id: 'ast-t',
      // 1 500 map units from the station: 5 minutes each way at 300 per minute.
      x: 900,
      y: 1200,
      isScanned: true,
      drift: { x: 0, y: 0 },
      inScanRange: true,
      name: 'Rich',
      yieldMultiplier: 1,
      composition: { metals: 0.7, conductors: 0.2, water: 0.1 },
      scannedRemainingUnits: 5000,
    }

    function renderTrip(
      asteroid: MapAsteroid,
      overrides: Parameters<typeof buildStationContextValue>[0] = {},
    ) {
      const state = buildStationContextValue({
        playerStation: {
          id: 'station-1',
          x: 0,
          y: 0,
          course: null,
          tier: { tier: 1, name: 'Outpost', totalLevels: 1, minTotalLevels: 0, next: null },
        },
        miningRig: { cargoUnits: 120, moveSpeedUnitsPerMin: 300 },
        docksMiningRateUnitsPerMin: 60,
        ...overrides,
      })
      render(
        <StationContext.Provider value={state}>
          <CatalogTestProvider>
            <AsteroidPanel asteroid={asteroid} context={buildMapPanelContext()} />
          </CatalogTestProvider>
        </StationContext.Provider>,
      )
      return state
    }

    function tripSection() {
      return within(screen.getByText('Trip of a rig sent now').parentElement!)
    }

    it('shows the units left of each resource at the last scan, richest first', () => {
      renderTrip(rich)

      const left = within(screen.getByRole('region', { name: 'Resources left' }))
      expect(left.getByText('5,000')).toBeInTheDocument()
      expect(left.getByText(/^At your last scan:/)).toBeInTheDocument()
      expect(left.getAllByRole('listitem').map((item) => item.textContent)).toEqual([
        'Metals3,50070%',
        'Conductors1,00020%',
        'Water Ice50010%',
      ])
    })

    it('previews the haul per resource and the time of each part of the trip', () => {
      renderTrip(rich)

      const trip = tripSection()
      expect(trip.getByText('Haul: 120 units')).toBeInTheDocument()
      // 120 units split 70, 20 and 10 percent; `water` is "Water Ice" in the catalog fixture.
      expect(trip.getByText('Metals').nextSibling).toHaveTextContent('84')
      expect(trip.getByText('Conductors').nextSibling).toHaveTextContent('24')
      expect(trip.getByText('Water Ice').nextSibling).toHaveTextContent('12')
      expect(trip.getByText('Flight out: 5 min')).toBeInTheDocument()
      // 120 units at 60 per minute.
      expect(trip.getByText('Mining: 2 min')).toBeInTheDocument()
      expect(trip.getByText('Flight home: 5 min')).toBeInTheDocument()
      expect(trip.getByText('Round trip: 12 min')).toBeInTheDocument()
      expect(screen.getByRole('button', { name: 'Deploy mining rig' })).toBeEnabled()
    })

    it('takes only the units the last scan found on an asteroid with fewer than the cargo', () => {
      renderTrip({ ...rich, scannedRemainingUnits: 30 })

      expect(tripSection().getByText('Haul: 30 units')).toBeInTheDocument()
      // 30 units at 60 per minute, between two flights of 5 minutes.
      expect(tripSection().getByText('Round trip: 10 min 30 s')).toBeInTheDocument()
    })

    it('disables the launch at an asteroid whose last scan found no units left', () => {
      const state = renderTrip({ ...rich, scannedRemainingUnits: 0 })

      expect(tripSection().getByText('No units left at the last scan.')).toBeInTheDocument()
      const deploy = screen.getByRole('button', { name: 'Asteroid exhausted' })
      expect(deploy).toBeDisabled()
      fireEvent.click(deploy)
      expect(state.deployMiningRigToAsteroid).not.toHaveBeenCalled()
      expect(
        screen.getByText(
          'Your last scan found no units left on this asteroid. Scan it again, or pick another one.',
        ),
      ).toBeInTheDocument()
    })

    it('disables the launch without built docks and says to build them', () => {
      renderTrip(rich, { miningRig: null, docksMiningRateUnitsPerMin: null, miningRigCapacity: 0 })

      expect(tripSection().getByText('Unavailable')).toBeInTheDocument()
      expect(screen.getByRole('button', { name: 'No mining docks' })).toBeDisabled()
      expect(
        screen.getByText('No built mining docks. Build the Mining Docks to send rigs.'),
      ).toBeInTheDocument()
    })

    const operation: ActiveMiningOperationRow = {
      id: 'op-out',
      asteroidId: 'ast-other',
      status: 'mining',
      startedAt: '2026-03-11T12:00:00.000Z',
      phaseStartedAt: '2026-03-11T12:00:00.000Z',
      phaseFinishAt: '2026-03-11T12:10:00.000Z',
      returnOriginProgress: null,
      quantity: 0,
      quantityTarget: 120,
      cargoCapacity: 120,
      estimatedAsteroidRemainingUnits: null,
      asteroidRemainingUnitsAtLaunch: null,
      miningRateUnitsPerMin: 60,
      travelMs: 300_000,
    }

    it('disables the launch while another rig of the station is on the asteroid', () => {
      const here = { ...operation, asteroidId: rich.id }
      renderTrip(rich, { activeMiningOperations: [here], miningRigCapacity: 2 })

      expect(screen.getByRole('button', { name: 'Rig already there' })).toBeDisabled()
      expect(
        screen.getByText(/^One of your rigs is already on this asteroid or on its way\./),
      ).toBeInTheDocument()
    })

    it('allows the launch once that rig flies home', () => {
      const leaving = { ...operation, asteroidId: rich.id, status: 'returning' as const }
      renderTrip(rich, { activeMiningOperations: [leaving], miningRigCapacity: 2 })

      expect(screen.getByRole('button', { name: 'Deploy mining rig' })).toBeEnabled()
    })

    it.each([
      // The flight takes 5 minutes.
      ['still mines at the arrival', 8, /^Another player's rig .* it would turn back empty\.$/],
      ['has left by the arrival', 3, /^Another player's rig is mining here and leaves [^.]*\.$/],
    ])("warns of another player's rig that %s", (_, minutes, message) => {
      renderTrip({ ...rich, occupiedUntilMs: Date.now() + minutes * 60_000 })

      expect(screen.getByText(/Another player's rig is mining here/)).toHaveTextContent(message)
      expect(screen.getByRole('button', { name: 'Deploy mining rig' })).toBeEnabled()
    })

    it('warns that a rig on its way will turn back', () => {
      const out = {
        ...operation,
        asteroidId: rich.id,
        status: 'flying_to_destination' as const,
        phaseFinishAt: new Date(Date.now() + 60_000).toISOString(),
      }
      renderTrip(
        { ...rich, occupiedUntilMs: Date.now() + 8 * 60_000 },
        { activeMiningOperations: [out], miningRigCapacity: 2 },
      )

      expect(screen.getByText(/Another player's rig is mining here/)).toHaveTextContent(
        /Your rig arrives before that, so it will turn back empty\.$/,
      )
    })

    it("does not warn of another player's rig that has left since the map was read", () => {
      renderTrip({ ...rich, occupiedUntilMs: Date.now() - 1 })

      expect(screen.queryByText(/Another player's rig/)).not.toBeInTheDocument()
    })

    it('disables the launch while every rig is out and says why', () => {
      renderTrip(rich, { activeMiningOperations: [operation], miningRigCapacity: 1 })

      expect(screen.getByRole('button', { name: 'No rig available' })).toBeDisabled()
      expect(
        screen.getByText(
          'Every rig is out. Wait for one to come home, recall one, or upgrade the docks for more rigs.',
        ),
      ).toBeInTheDocument()
    })

    it('names the cause when the API refuses a launch with asteroid_exhausted', async () => {
      const state = buildStationContextValue()
      vi.mocked(state.deployMiningRigToAsteroid).mockRejectedValueOnce(
        new ApiRequestError(apiRoutes.mining.startOperation, 409, 'asteroid_exhausted'),
      )
      renderTrip(rich, { deployMiningRigToAsteroid: state.deployMiningRigToAsteroid })

      fireEvent.click(screen.getByRole('button', { name: 'Deploy mining rig' }))

      expect(
        await screen.findByText(/^Your last scan found no units left on this asteroid/, {
          selector: '.text-amber-200',
        }),
      ).toBeInTheDocument()
    })
  })
})
