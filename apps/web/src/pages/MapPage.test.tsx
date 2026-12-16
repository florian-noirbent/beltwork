import { apiRoutes } from '@beltwork/contracts'
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { StationContext, type StationContextValue } from '../features/station/stationContext'
import { captureCanvasDrawing, type CanvasContextSpies } from '../test/fixtures/canvasContext'
import { stubCanvasViewport } from '../test/fixtures/canvasViewport'
import { buildStationContextValue, toMapEntities } from '../test/fixtures/stationContext'
import type { MapSnapshot } from '../types/app'
import { MapPage } from './MapPage'
import { IN_RANGE_RING_RADIUS_PX } from './map/render/scanArea'
import { CatalogTestProvider } from '../test/fixtures/CatalogTestProvider'
import { routeResponse } from '../test/fixtures/apiResponses'
import { stubMarketApi } from '../test/fixtures/marketApi'
import { buildTradeTrip } from '../test/fixtures/marketResponses'

const scanAsteroidMock = vi.fn<(asteroidId: string) => Promise<void>>(async () => {})

vi.mock('../features/station/api', () => ({
  scanAsteroid: (asteroidId: string) => scanAsteroidMock(asteroidId),
}))

function buildBaseState() {
  const mapSnapshot: MapSnapshot = {
    worldBounds: { minX: 0, maxX: 10000, minY: 0, maxY: 10000 },
    stations: [{ id: 'station-1', name: 'Commander Base', x: 140, y: -25 }],
    // The hub of the market fixtures (`buildHubsResponse`), at the same place.
    hubs: [{ id: 'ares_depot', name: 'Ares Freight Depot', operator: 'mars', x: 1500, y: 0 }],
    asteroids: [
      {
        id: 'asteroid-1',
        x: 300,
        y: 400,
        isScanned: true,
        inScanRange: true,
        name: 'Metal-Rich Fragment',
        yieldMultiplier: 1.15,
        scannedRemainingUnits: 999,
        scannedAt: '2026-02-19T12:00:00.000Z',
        composition: { metals: 0.7, conductors: 0.15, carbon_materials: 0.1, water: 0.05 },
      },
    ],
    scanArea: { x: 140, y: -25, rangeUnits: 1200 },
  }
  return buildStationContextValue({
    mapSnapshot,
    mapEntities: toMapEntities(mapSnapshot),
    playerStation: { id: 'station-1', x: 140, y: -25 },
    playerAnchor: { id: 'station-1', x: 140, y: -25 },
  })
}

function renderWithState(state: StationContextValue) {
  return render(
    <MemoryRouter>
      <StationContext.Provider value={state}>
        <CatalogTestProvider>
          <MapPage />
        </CatalogTestProvider>
      </StationContext.Provider>
    </MemoryRouter>,
  )
}

// The map page polls the market feed for the hub panel and the freighters.
beforeEach(() => {
  stubMarketApi()
})

describe('MapPage details panel', () => {
  it('renders station details when a station is selected', () => {
    const state = buildBaseState()
    state.selectedElementRef = { type: 'station', id: 'station-1' }
    state.selectedElement = { type: 'station', data: state.mapSnapshot.stations[0] }

    renderWithState(state)

    expect(screen.getByText('Station')).toBeInTheDocument()
    expect(screen.getByText('Commander Base')).toBeInTheDocument()
    expect(screen.getByText('X: 140 | Y: -25')).toBeInTheDocument()
  })

  it('renders scanned asteroid details and action placeholder message', async () => {
    const state = buildBaseState()
    state.selectedElementRef = { type: 'asteroid', id: 'asteroid-1' }
    state.selectedElement = { type: 'asteroid', data: state.mapSnapshot.asteroids[0] }

    renderWithState(state)

    expect(screen.getByText('Asteroid')).toBeInTheDocument()
    expect(screen.getByText('Metal-Rich Fragment')).toBeInTheDocument()
    expect(screen.getByText('Yield multiplier: 1.15')).toBeInTheDocument()
    expect(screen.getByText('Remaining units (scan): 999')).toBeInTheDocument()
    // Resource names come from the catalog fixture, where `water` is "Water Ice".
    const resources = within(screen.getByText('Resources').parentElement!)
    expect(resources.getByText('Metals')).toBeInTheDocument()
    expect(resources.getByText('Water Ice')).toBeInTheDocument()
    expect(resources.getByText('5%')).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Scan' }))
    expect(await screen.findByText('Scan completed for target asteroid-1.')).toBeInTheDocument()
  })

  it('renders unknown placeholders for unscanned asteroid', () => {
    const state = buildBaseState()
    state.mapSnapshot.asteroids = [
      { id: 'asteroid-2', x: 500, y: 600, isScanned: false, inScanRange: true },
    ]
    state.mapEntities = toMapEntities(state.mapSnapshot)
    state.selectedElementRef = { type: 'asteroid', id: 'asteroid-2' }
    state.selectedElement = { type: 'asteroid', data: state.mapSnapshot.asteroids[0] }

    renderWithState(state)

    expect(screen.getByText('Unknown Asteroid')).toBeInTheDocument()
    expect(screen.getByText('Yield multiplier: Unknown (scan required)')).toBeInTheDocument()
    expect(screen.getByText('Resources: Unknown (scan required)')).toBeInTheDocument()
  })
})

describe('MapPage hubs', () => {
  it('renders the hub panel with the prices of the market feed when a hub is selected', async () => {
    const state = buildBaseState()
    state.selectedElementRef = { type: 'hub', id: 'ares_depot' }
    state.selectedElement = { type: 'hub', data: state.mapSnapshot.hubs[0] }

    renderWithState(state)

    expect(screen.getByText('Trading hub')).toBeInTheDocument()
    expect(screen.getByText('Run by Mars')).toBeInTheDocument()
    expect(await screen.findByText('1,500 units')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Plan a trip to this hub' })).toHaveAttribute(
      'href',
      '/market?hub=ares_depot',
    )
  })

  it('loads the market feed once for the page, whatever panel is open', async () => {
    const api = stubMarketApi()
    const state = buildBaseState()
    state.selectedElementRef = { type: 'hub', id: 'ares_depot' }
    state.selectedElement = { type: 'hub', data: state.mapSnapshot.hubs[0] }

    renderWithState(state)

    expect(await screen.findByText('1,500 units')).toBeInTheDocument()
    expect(api.requestsTo('listHubs')).toHaveLength(1)
    expect(api.requestsTo('listTrips')).toHaveLength(1)
  })
})

describe('MapPage camera', () => {
  // World bounds span 0..10000 with a 32px edge margin, so an 800x600 viewport cannot centre on the
  // player at (140, -25): the offset is clamped to (32, 32) and the station is drawn at (172, 7).

  function getMapCanvas() {
    const canvas = document.querySelector('canvas')
    if (!canvas) {
      throw new Error('map canvas is not rendered')
    }
    return canvas
  }

  function clickMapAt(clientX: number, clientY: number) {
    fireEvent.pointerUp(getMapCanvas(), { clientX, clientY })
  }

  /**
   * Reads the camera of the latest draw from the world border, whose top-left corner is the world
   * origin: it is drawn at the camera offset, 10000 * scale wide.
   */
  function getDrawnCamera(spies: CanvasContextSpies) {
    const border = spies.strokeRect.mock.lastCall
    if (!border) {
      throw new Error('world_border_not_drawn')
    }
    const [offsetX, offsetY, width] = border
    return { offsetX, offsetY, scale: width / 10000 }
  }

  it('starts at 100% zoom with the view clamped around the player station', () => {
    stubCanvasViewport({ width: 800, height: 600 })
    const state = buildBaseState()

    renderWithState(state)

    expect(screen.getByText('Zoom: 100%')).toBeInTheDocument()
    clickMapAt(172, 7)
    expect(state.setSelectedElementRef).toHaveBeenCalledWith({ type: 'station', id: 'station-1' })
  })

  it('keeps the view unset until the player position is known, then applies it once', () => {
    stubCanvasViewport({ width: 800, height: 600 })
    const state = buildStationContextValue({ ...buildBaseState(), playerAnchor: null })
    const view = renderWithState(state)

    clickMapAt(172, 7)
    expect(state.setSelectedElementRef).not.toHaveBeenCalled()

    const withPlayer = { ...state, playerAnchor: { id: 'station-1', x: 140, y: -25 } }
    view.rerender(
      <StationContext.Provider value={withPlayer}>
        <CatalogTestProvider>
          <MapPage />
        </CatalogTestProvider>
      </StationContext.Provider>,
    )
    clickMapAt(172, 7)
    expect(state.setSelectedElementRef).toHaveBeenLastCalledWith({
      type: 'station',
      id: 'station-1',
    })

    // A later player position does not move the camera again.
    const movedPlayer = { ...withPlayer, playerAnchor: { id: 'station-1', x: 5000, y: 5000 } }
    view.rerender(
      <StationContext.Provider value={movedPlayer}>
        <CatalogTestProvider>
          <MapPage />
        </CatalogTestProvider>
      </StationContext.Provider>,
    )
    vi.mocked(state.setSelectedElementRef).mockClear()
    clickMapAt(172, 7)
    expect(state.setSelectedElementRef).toHaveBeenCalledWith({ type: 'station', id: 'station-1' })
  })

  it('clamps the view again when the world bounds change', () => {
    stubCanvasViewport({ width: 800, height: 600 })
    const state = buildBaseState()
    const view = renderWithState(state)

    const shiftedWorld = {
      ...state,
      mapSnapshot: {
        ...state.mapSnapshot,
        worldBounds: { minX: 100, maxX: 10000, minY: 0, maxY: 10000 },
      },
    }
    view.rerender(
      <StationContext.Provider value={shiftedWorld}>
        <CatalogTestProvider>
          <MapPage />
        </CatalogTestProvider>
      </StationContext.Provider>,
    )

    // The left edge now clamps the offset to 32 - 100 = -68, so the station moves to x = 72.
    clickMapAt(72, 7)
    expect(state.setSelectedElementRef).toHaveBeenCalledWith({ type: 'station', id: 'station-1' })
  })

  it('clamps the view again when the canvas is resized', () => {
    const viewport = stubCanvasViewport({ width: 800, height: 600 })
    const state = buildBaseState()
    renderWithState(state)

    // A viewport wider than the padded world centres the world horizontally: offset x = 5000.
    act(() => {
      viewport.resize({ width: 20000, height: 600 })
    })

    clickMapAt(5140, 7)
    expect(state.setSelectedElementRef).toHaveBeenCalledWith({ type: 'station', id: 'station-1' })
  })

  it('zooms in by 10% per wheel step', () => {
    stubCanvasViewport({ width: 800, height: 600 })
    renderWithState(buildBaseState())

    fireEvent.wheel(getMapCanvas(), { deltaY: -100, clientX: 400, clientY: 300 })

    expect(screen.getByText('Zoom: 110%')).toBeInTheDocument()
  })

  it('pans by the pointer movement while dragging, without selecting', () => {
    stubCanvasViewport({ width: 800, height: 600 })
    const spies = captureCanvasDrawing()
    const state = buildBaseState()
    renderWithState(state)
    const canvas = getMapCanvas()

    fireEvent.pointerDown(canvas, { clientX: 400, clientY: 300 })
    fireEvent.pointerMove(canvas, { clientX: 300, clientY: 250 })
    fireEvent.pointerUp(canvas, { clientX: 300, clientY: 250 })

    // The offset moves from (32, 32) by (-100, -50).
    expect(getDrawnCamera(spies)).toEqual({ offsetX: -68, offsetY: -18, scale: 1 })
    expect(state.setSelectedElementRef).not.toHaveBeenCalled()
    expect(state.clearSelectedElement).not.toHaveBeenCalled()
  })

  it('zooms around the pointer, keeping the world point under it in place', () => {
    stubCanvasViewport({ width: 800, height: 600 })
    const spies = captureCanvasDrawing()
    renderWithState(buildBaseState())

    // With offset (32, 32) at 100%, the pointer at (400, 300) is over world point (368, 268).
    fireEvent.wheel(getMapCanvas(), { deltaY: -100, clientX: 400, clientY: 300 })

    const camera = getDrawnCamera(spies)
    expect(camera.scale).toBeCloseTo(1.1)
    expect((400 - camera.offsetX) / camera.scale).toBeCloseTo(368)
    expect((300 - camera.offsetY) / camera.scale).toBeCloseTo(268)
  })

  it('draws each hub, in the colour of its operator until its icon loads', () => {
    stubCanvasViewport({ width: 800, height: 600 })
    const spies = captureCanvasDrawing()
    renderWithState(buildBaseState())

    const { offsetX, offsetY, scale } = getDrawnCamera(spies)
    // jsdom loads no image, so the hub is drawn as a disk of a third of its 52 px icon.
    expect(spies.arc).toHaveBeenCalledWith(
      1500 * scale + offsetX,
      0 * scale + offsetY,
      52 / 3,
      0,
      Math.PI * 2,
    )
  })

  it('draws the freighter of a trip to a hub on its route, like a rig', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    // A fifth of the way out of `buildTradeTrip`, which flies from 12:00 to 12:05.
    vi.setSystemTime(Date.parse('2026-12-16T12:01:00.000Z'))
    stubMarketApi({
      listTrips: () => routeResponse(apiRoutes.trade.listTrips, 200, { trips: [buildTradeTrip()] }),
    })
    stubCanvasViewport({ width: 800, height: 600 })
    const spies = captureCanvasDrawing()
    renderWithState(buildBaseState())

    // From the station at (140, -25) toward the hub at (1500, 0).
    const freighter = { x: 140 + (1500 - 140) * 0.2, y: -25 + 25 * 0.2 }
    await waitFor(() => {
      const { offsetX, offsetY, scale } = getDrawnCamera(spies)
      expect(spies.arc).toHaveBeenCalledWith(
        freighter.x * scale + offsetX,
        freighter.y * scale + offsetY,
        4,
        0,
        Math.PI * 2,
      )
    })
    const { offsetX, offsetY, scale } = getDrawnCamera(spies)
    expect(spies.lineTo).toHaveBeenCalledWith(1500 * scale + offsetX, 0 * scale + offsetY)
  })

  it('draws the scan area around the station and rings the asteroids in range', () => {
    stubCanvasViewport({ width: 800, height: 600 })
    const spies = captureCanvasDrawing()
    const state = buildBaseState()
    state.mapSnapshot.asteroids = [
      ...state.mapSnapshot.asteroids,
      { id: 'asteroid-far', x: 9000, y: 9000, isScanned: false, inScanRange: false },
    ]
    state.mapEntities = toMapEntities(state.mapSnapshot)
    renderWithState(state)

    const { offsetX, offsetY, scale } = getDrawnCamera(spies)
    const arcs = spies.arc.mock.calls
    // The scan disk: 1 200 map units around the station at (140, -25).
    expect(arcs).toContainEqual([
      140 * scale + offsetX,
      -25 * scale + offsetY,
      1200 * scale,
      0,
      Math.PI * 2,
    ])
    const ringsAt = (x: number, y: number) =>
      arcs.filter(
        ([arcX, arcY, radius]) =>
          arcX === x * scale + offsetX &&
          arcY === y * scale + offsetY &&
          radius === IN_RANGE_RING_RADIUS_PX,
      )
    expect(ringsAt(300, 400)).toHaveLength(1)
    expect(ringsAt(9000, 9000)).toHaveLength(0)
  })
})
