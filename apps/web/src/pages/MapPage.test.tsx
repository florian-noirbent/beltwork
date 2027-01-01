import { apiRoutes } from '@beltwork/contracts'
import { cyclerPosition } from '@beltwork/domain'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { StationContext, type StationContextValue } from '../features/station/stationContext'
import type { MapShipsState } from '../features/station/api'
import { expectNoAxeViolations } from '../test/axe'
import { captureCanvasDrawing, type CanvasContextSpies } from '../test/fixtures/canvasContext'
import { stubCanvasViewport } from '../test/fixtures/canvasViewport'
import {
  buildPlayerStation,
  buildStationContextValue,
  buildStationDrift,
} from '../test/fixtures/stationContext'
import type { MapCycler, MapShip, MapSnapshot } from '../types/app'
import { MapPage } from './MapPage'
import { inRangeRingRadius } from './map/render/scanArea'
import { CatalogTestProvider } from '../test/fixtures/CatalogTestProvider'
import { toStationSnapshot } from '../features/station/snapshotMapping'
import {
  buildActiveMiningOperation,
  buildStationSnapshotResponse,
  routeResponse,
} from '../test/fixtures/apiResponses'
import { stubMarketApi } from '../test/fixtures/marketApi'
import { buildDeliveryTrip, buildTradeTrip } from '../test/fixtures/marketResponses'
import {
  FIXTURE_CYCLER_PATH,
  FIXTURE_WEDNESDAY_NOON,
  FIXTURE_WEEK,
} from '../test/fixtures/contractResponses'
import { CYCLER_RELOAD_RETRY_MS, CYCLER_TICK_MS } from './map/render/cyclerPath'
import { PLAYER_PRESENT_MS } from '../api/playerPresence'
import { MAP_SHIPS_POLL_MS } from './map/useMapShips'

const fetchMapShipsMock = vi.fn<(previous: MapShipsState | null) => Promise<MapShipsState>>()
const scanAsteroidMock = vi.fn<(asteroidId: string) => Promise<void>>(async () => {})

vi.mock('../features/station/api', () => ({
  fetchMapShips: (previous: MapShipsState | null) => fetchMapShipsMock(previous),
  scanAsteroid: (asteroidId: string) => scanAsteroidMock(asteroidId),
  // It never answers: `StationPanel.test.tsx` covers the loaded panel.
  fetchStationProfile: () => new Promise(() => {}),
}))

function buildBaseState() {
  const mapSnapshot: MapSnapshot = {
    worldBounds: { minX: 0, maxX: 10000, minY: 0, maxY: 10000 },
    stations: [
      {
        id: 'station-1',
        name: 'Commander Base',
        x: 140,
        y: -25,
        course: null,
        tier: 1,
        helpRequest: null,
      },
    ],
    // The hub of the market fixtures (`buildHubsResponse`), at the same place.
    hubs: [{ id: 'ares_depot', name: 'Ares Freight Depot', operator: 'mars', x: 1500, y: 0 }],
    asteroids: [
      {
        id: 'asteroid-1',
        x: 300,
        y: 100,
        isScanned: true,
        drift: { x: 0, y: 0 },
        positionedAtMs: 0,
        name: 'Metal-Rich Fragment',
        yieldMultiplier: 1.15,
        scannedRemainingUnits: 999,
        scannedAt: '2026-02-19T12:00:00.000Z',
        composition: { metals: 0.7, conductors: 0.15, carbon_materials: 0.1, water: 0.05 },
      },
    ],
    // Small enough that the first view, which frames the scan area, stays at 100%.
    scanArea: { x: 140, y: -25, rangeUnits: 250 },
    cycler: null,
  }
  return buildStationContextValue({
    mapSnapshot,
    playerStation: {
      id: 'station-1',
      x: 140,
      y: -25,
      course: null,
      tier: { tier: 1, name: 'Outpost', totalLevels: 1, minTotalLevels: 0, next: null },
    },
  })
}

function pageWithState(state: StationContextValue, path = '/map') {
  return (
    <MemoryRouter initialEntries={[path]}>
      <StationContext.Provider value={state}>
        <CatalogTestProvider>
          <MapPage />
        </CatalogTestProvider>
      </StationContext.Provider>
    </MemoryRouter>
  )
}

function renderWithState(state: StationContextValue, path?: string) {
  return render(pageWithState(state, path))
}

// The map page polls the market feed for the hub panel and the freighters.
beforeEach(() => {
  fetchMapShipsMock.mockReset().mockResolvedValue({ cursor: '1-0', ships: [], stationPlaces: [] })
  stubMarketApi()
})

describe('MapPage details panel', () => {
  it('renders station details when a station is selected', () => {
    const state = buildBaseState()
    state.selectedElementRef = { type: 'station', id: 'station-1' }

    renderWithState(state)

    const panel = within(screen.getByRole('dialog', { name: 'Commander Base' }))
    expect(panel.getByText('Commander Base')).toBeInTheDocument()
    expect(panel.getByText('X: 140 | Y: -25')).toBeInTheDocument()
  })

  it('renders scanned asteroid details and action placeholder message', async () => {
    const state = buildBaseState()
    state.selectedElementRef = { type: 'asteroid', id: 'asteroid-1' }

    renderWithState(state)

    expect(screen.getByText('Asteroid')).toBeInTheDocument()
    expect(screen.getByText('Metal-Rich Fragment')).toBeInTheDocument()
    expect(screen.getByText('Yield multiplier: 1.15')).toBeInTheDocument()
    // Resource names come from the catalog fixture, where `water` is "Water Ice".
    const resources = within(screen.getByRole('region', { name: 'Resources left' }))
    expect(resources.getByText('999')).toBeInTheDocument()
    expect(resources.getByText('Metals')).toBeInTheDocument()
    expect(resources.getByText('Water Ice')).toBeInTheDocument()
    expect(resources.getByText('5%')).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Scan' }))
    expect(await screen.findByText('Scan completed.')).toBeInTheDocument()
  })

  it('renders unknown placeholders for unscanned asteroid', () => {
    const state = buildBaseState()
    state.mapSnapshot.asteroids = [
      {
        id: 'asteroid-2',
        x: 500,
        y: 600,
        isScanned: false,
        positionedAtMs: 0,
        drift: { x: 0, y: 0 },
      },
    ]
    state.selectedElementRef = { type: 'asteroid', id: 'asteroid-2' }

    renderWithState(state)

    expect(screen.getByText('Unknown Asteroid')).toBeInTheDocument()
    expect(screen.queryByRole('region', { name: 'Resources left' })).not.toBeInTheDocument()
    expect(screen.getByText('Yield multiplier: Unknown (scan required)')).toBeInTheDocument()
    expect(screen.getByText('Resources left: Unknown (scan required)')).toBeInTheDocument()
  })
})

describe('MapPage keyboard access and accessibility', () => {
  it('names every element in the keyboard list, and a button selects its element', async () => {
    const state = buildBaseState()
    const { container } = renderWithState(state)

    const summary = screen.getByText('Map elements (3)')
    // Out of sight until the focus is in it.
    expect(summary.closest('.sr-only')).toHaveClass('focus-within:not-sr-only')
    fireEvent.click(summary)
    expect(
      within(screen.getByRole('list', { name: 'Stations' })).getByRole('button', {
        name: 'Commander Base',
      }),
    ).toBeInTheDocument()
    expect(screen.getByRole('list', { name: 'Trading hubs' })).toHaveTextContent(
      'Ares Freight Depot',
    )
    fireEvent.click(screen.getByRole('button', { name: 'Metal-Rich Fragment at 300, 100' }))
    expect(state.setSelectedElementRef).toHaveBeenCalledWith({ type: 'asteroid', id: 'asteroid-1' })
    await expectNoAxeViolations(container)
  })

  it('opens the panel as a dialog that takes the focus and closes on Escape or Close', async () => {
    const state = buildBaseState()
    state.selectedElementRef = { type: 'station', id: 'station-1' }
    const { container } = renderWithState(state)

    const panel = screen.getByRole('dialog', { name: 'Commander Base' })
    expect(panel).toHaveFocus()
    expect(
      screen.getByRole('button', { name: 'Commander Base', current: true }),
    ).toBeInTheDocument()
    await expectNoAxeViolations(container)

    fireEvent.keyDown(panel, { key: 'Escape' })
    expect(state.clearSelectedElement).toHaveBeenCalledTimes(1)
    fireEvent.click(within(panel).getByRole('button', { name: 'Close' }))
    expect(state.clearSelectedElement).toHaveBeenCalledTimes(2)
  })

  it('closes the panel on a click on the backdrop, not on the press, so nothing under it is clicked', () => {
    // The player station is drawn at (172, 7) in this viewport (see 'MapPage camera').
    stubCanvasViewport({ width: 800, height: 600 })
    const state = buildBaseState()
    state.selectedElementRef = { type: 'hub', id: 'ares_depot' }
    renderWithState(state)

    const backdrop = screen.getByTestId('side-panel-backdrop')
    fireEvent.pointerDown(backdrop)
    expect(state.clearSelectedElement).not.toHaveBeenCalled()
    fireEvent.click(backdrop)
    expect(state.clearSelectedElement).toHaveBeenCalledTimes(1)
    expect(state.setSelectedElementRef).not.toHaveBeenCalled()

    // The next click on the station selects it.
    const canvas = document.querySelector('canvas')
    expect(canvas).not.toBeNull()
    fireEvent.pointerDown(canvas!, { clientX: 172, clientY: 7 })
    fireEvent.pointerUp(canvas!, { clientX: 172, clientY: 7 })
    expect(state.setSelectedElementRef).toHaveBeenCalledWith({ type: 'station', id: 'station-1' })
  })
})

describe('MapPage hubs', () => {
  it('renders the hub panel with the prices of the market feed when a hub is selected', async () => {
    const state = buildBaseState()
    state.selectedElementRef = { type: 'hub', id: 'ares_depot' }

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
    fireEvent.pointerDown(getMapCanvas(), { clientX, clientY })
    fireEvent.pointerUp(getMapCanvas(), { clientX, clientY })
  }

  /**
   * From the world border, whose top-left corner is the world origin: it is drawn at the camera
   * offset, 10000 * scale wide.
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

    expect(getMapCanvas()).toHaveAttribute('data-zoom-percent', '100')
    clickMapAt(172, 7)
    expect(state.setSelectedElementRef).toHaveBeenCalledWith({ type: 'station', id: 'station-1' })
  })

  it('zooms the first view out so a large scan area fits the canvas', () => {
    stubCanvasViewport({ width: 800, height: 600 })
    const spies = captureCanvasDrawing()
    const state = buildBaseState()
    state.mapSnapshot.scanArea = { x: 140, y: -25, rangeUnits: 1200 }

    renderWithState(state)

    // The 2 400 unit wide scan disk spans 86% of the 600 pixel side.
    expect(getDrawnCamera(spies).scale).toBeCloseTo((600 * 0.86) / 2400, 6)
  })

  it('keeps the view unset until the player position is known, then applies it once', () => {
    stubCanvasViewport({ width: 800, height: 600 })
    const state = buildStationContextValue({ ...buildBaseState(), playerStation: null })
    const view = renderWithState(state)

    clickMapAt(172, 7)
    expect(state.setSelectedElementRef).not.toHaveBeenCalled()

    const withPlayer = {
      ...state,
      playerStation: {
        id: 'station-1',
        x: 140,
        y: -25,
        course: null,
        tier: { tier: 1, name: 'Outpost', totalLevels: 1, minTotalLevels: 0, next: null },
      },
    }
    view.rerender(pageWithState(withPlayer))
    clickMapAt(172, 7)
    expect(state.setSelectedElementRef).toHaveBeenLastCalledWith({
      type: 'station',
      id: 'station-1',
    })

    // A later player position does not move the camera again.
    const movedPlayer = {
      ...withPlayer,
      playerStation: {
        id: 'station-1',
        x: 5000,
        y: 5000,
        course: null,
        tier: { tier: 1, name: 'Outpost', totalLevels: 1, minTotalLevels: 0, next: null },
      },
    }
    view.rerender(pageWithState(movedPlayer))
    vi.mocked(state.setSelectedElementRef).mockClear()
    clickMapAt(1532, 32)
    expect(state.setSelectedElementRef).toHaveBeenCalledWith({ type: 'hub', id: 'ares_depot' })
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
    view.rerender(pageWithState(shiftedWorld))

    // The left edge now clamps the offset to 32 - 100 = -68, so the station moves to x = 72.
    clickMapAt(72, 7)
    expect(state.setSelectedElementRef).toHaveBeenCalledWith({ type: 'station', id: 'station-1' })
  })

  it('opens on the station of the address, selected', () => {
    stubCanvasViewport({ width: 800, height: 600 })
    const spies = captureCanvasDrawing()
    const state = buildBaseState()
    state.mapSnapshot.stations.push({
      id: 'station-2',
      name: 'Far Base',
      x: 6000,
      y: 7000,
      course: null,
      tier: 1,
      helpRequest: null,
    })
    renderWithState(state, '/map?station=station-2')

    expect(state.setSelectedElementRef).toHaveBeenCalledWith({ type: 'station', id: 'station-2' })
    expect(getDrawnCamera(spies)).toEqual({ offsetX: 400 - 6000, offsetY: 300 - 7000, scale: 1 })
    expect(state.refreshMapSnapshot).not.toHaveBeenCalled()
  })

  it('loads the map again, once, for a station of the address that it does not hold yet', async () => {
    stubCanvasViewport({ width: 800, height: 600 })
    const spies = captureCanvasDrawing()
    const state = buildBaseState()
    renderWithState(state, '/map?station=station-9')

    expect(state.refreshMapSnapshot).toHaveBeenCalledTimes(1)
    // Still unknown after that: the page opens on the player's station.
    await waitFor(() =>
      expect(getDrawnCamera(spies)).toEqual({ offsetX: 32, offsetY: 32, scale: 1 }),
    )
    expect(state.refreshMapSnapshot).toHaveBeenCalledTimes(1)
    expect(state.setSelectedElementRef).not.toHaveBeenCalled()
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

  it('keeps the page from scrolling while the wheel zooms the canvas', () => {
    stubCanvasViewport({ width: 800, height: 600 })
    renderWithState(buildBaseState())

    // `fireEvent` answers false when a listener prevented the default action.
    expect(fireEvent.wheel(getMapCanvas(), { deltaY: 100, clientX: 400, clientY: 300 })).toBe(false)
  })

  it('zooms in by 10% per wheel step', () => {
    stubCanvasViewport({ width: 800, height: 600 })
    renderWithState(buildBaseState())

    fireEvent.wheel(getMapCanvas(), { deltaY: -100, clientX: 400, clientY: 300 })

    expect(getMapCanvas()).toHaveAttribute('data-zoom-percent', '110')
  })

  it('selects what was pressed when the mouse slips off it before the release', () => {
    stubCanvasViewport({ width: 800, height: 600 })
    const state = buildBaseState()
    renderWithState(state)

    const canvas = getMapCanvas()
    fireEvent.pointerDown(canvas, { clientX: 172, clientY: 7 })
    fireEvent.pointerMove(canvas, { clientX: 179, clientY: 14 })
    fireEvent.pointerUp(canvas, { clientX: 179, clientY: 14 })

    expect(state.setSelectedElementRef).toHaveBeenCalledWith({ type: 'station', id: 'station-1' })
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

  it('glides until the panel does not cover the selected asteroid', async () => {
    stubCanvasViewport({ width: 1000, height: 600 })
    const spies = captureCanvasDrawing()
    const state = buildBaseState()
    state.mapSnapshot.asteroids[0].x = 700
    state.selectedElementRef = { type: 'asteroid', id: 'asteroid-1' }
    renderWithState(state)

    // The panel leaves the first 644 pixels of the window free.
    await waitFor(() => expect(getDrawnCamera(spies).offsetX).toBeCloseTo(644 - 90 - 700))
  })

  it('stops the glide when the player zooms', async () => {
    stubCanvasViewport({ width: 1000, height: 600 })
    const spies = captureCanvasDrawing()
    const state = buildBaseState()
    state.mapSnapshot.asteroids[0].x = 700
    state.selectedElementRef = { type: 'asteroid', id: 'asteroid-1' }
    renderWithState(state)
    fireEvent.wheel(getMapCanvas(), { deltaY: -100, clientX: 0, clientY: 0 })
    const { offsetX } = getDrawnCamera(spies)
    await new Promise((resolve) => setTimeout(resolve, 500))
    expect(getDrawnCamera(spies).offsetX).toBe(offsetX)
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

  it('moves a rig on its route four times a second, and runs no clock once it is home', () => {
    vi.useFakeTimers()
    vi.setSystemTime(Date.parse('2026-03-12T17:01:00.000Z'))
    stubCanvasViewport({ width: 800, height: 600 })
    const spies = captureCanvasDrawing()
    const operation = buildActiveMiningOperation({
      phase_started_at: '2026-03-12T17:00:00.000Z',
      phase_finish_at: '2026-03-12T17:05:00.000Z',
    })
    const [rig] = toStationSnapshot(
      buildStationSnapshotResponse({ active_mining_operations: [operation] }),
    ).activeMiningOperations
    const state = buildBaseState()
    state.activeMiningOperations = [{ ...rig, asteroidId: 'asteroid-1' }]
    const view = renderWithState(state)

    // From the station at (140, -25) toward the asteroid at (300, 100).
    const expectRigAt = (progress: number) => {
      const { offsetX, offsetY, scale } = getDrawnCamera(spies)
      const [x, y] = spies.arc.mock.lastCall ?? []
      expect(x).toBeCloseTo((140 + 160 * progress) * scale + offsetX, 6)
      expect(y).toBeCloseTo((-25 + 125 * progress) * scale + offsetY, 6)
    }
    expectRigAt(60_000 / 300_000)
    act(() => {
      vi.advanceTimersByTime(250)
    })
    expectRigAt(60_250 / 300_000)

    const timersWithRig = vi.getTimerCount()
    view.rerender(
      <MemoryRouter>
        <StationContext.Provider value={{ ...state, activeMiningOperations: [] }}>
          <CatalogTestProvider>
            <MapPage />
          </CatalogTestProvider>
        </StationContext.Provider>
      </MemoryRouter>,
    )
    expect(vi.getTimerCount()).toBe(timersWithRig - 1)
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
      {
        id: 'asteroid-far',
        x: 9000,
        y: 9000,
        isScanned: false,
        positionedAtMs: 0,
        drift: { x: 0, y: 0 },
      },
    ]
    renderWithState(state)

    const { offsetX, offsetY, scale } = getDrawnCamera(spies)
    const arcs = spies.arc.mock.calls
    // The scan disk: 250 map units around the station at (140, -25).
    expect(arcs).toContainEqual([
      140 * scale + offsetX,
      -25 * scale + offsetY,
      250 * scale,
      0,
      Math.PI * 2,
    ])
    const ringsAt = (x: number, y: number) =>
      arcs.filter(
        ([arcX, arcY, radius]) =>
          arcX === x * scale + offsetX &&
          arcY === y * scale + offsetY &&
          radius === inRangeRingRadius(scale),
      )
    expect(ringsAt(300, 100)).toHaveLength(1)
    expect(ringsAt(9000, 9000)).toHaveLength(0)
  })
})

describe('MapPage cycler', () => {
  const cycler: MapCycler = {
    id: 'week-1',
    opensAtMs: FIXTURE_WEEK.opensAt,
    closesAtMs: FIXTURE_WEEK.closesAt,
    path: FIXTURE_CYCLER_PATH,
  }
  /** jsdom loads no image, so the cycler is drawn as a disk of a third of its 48 px icon. */
  const CYCLER_DISK_RADIUS = 48 / 3

  function withCycler() {
    const state = buildBaseState()
    state.mapSnapshot = { ...state.mapSnapshot, cycler }
    return state
  }

  /** From the world border. */
  function drawnCamera(spies: CanvasContextSpies) {
    const border = spies.strokeRect.mock.lastCall
    if (!border) {
      throw new Error('world_border_not_drawn')
    }
    const [offsetX, offsetY, width] = border
    return { offsetX, offsetY, scale: width / 10000 }
  }

  /** The centres of its disks, in map units. */
  function drawnCyclerPositions(spies: CanvasContextSpies) {
    const { offsetX, offsetY, scale } = drawnCamera(spies)
    return spies.arc.mock.calls
      .filter(([, , radius]) => radius === CYCLER_DISK_RADIUS)
      .map(([x, y]) => ({ x: (x - offsetX) / scale, y: (y - offsetY) / scale }))
  }

  function positionAt(atMs: number) {
    return cyclerPosition(FIXTURE_CYCLER_PATH, FIXTURE_WEEK, atMs)
  }

  it('draws the cycler with its own icon at cyclerPosition of the clock, on its path split there', () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(FIXTURE_WEDNESDAY_NOON)
    stubCanvasViewport({ width: 800, height: 600 })
    const spies = captureCanvasDrawing()

    renderWithState(withCycler())

    const position = positionAt(FIXTURE_WEDNESDAY_NOON)
    const drawn = drawnCyclerPositions(spies).at(-1)
    expect(drawn?.x).toBeCloseTo(position.x, 6)
    expect(drawn?.y).toBeCloseTo(position.y, 6)
    const { offsetX, offsetY, scale } = drawnCamera(spies)
    const screen = (point: { x: number; y: number }) => [
      point.x * scale + offsetX,
      point.y * scale + offsetY,
    ]
    // The part flown, from the entry point, and the part ahead, to the exit point.
    expect(spies.moveTo.mock.calls).toContainEqual(screen(FIXTURE_CYCLER_PATH.entry))
    expect(spies.lineTo.mock.calls).toContainEqual(screen(position))
    expect(spies.moveTo.mock.calls).toContainEqual(screen(position))
    expect(spies.lineTo.mock.calls).toContainEqual(screen(FIXTURE_CYCLER_PATH.exit))
  })

  it('draws it at the entry point at opens_at, and near the exit point just before closes_at', () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    stubCanvasViewport({ width: 800, height: 600 })

    vi.setSystemTime(FIXTURE_WEEK.opensAt)
    const atOpening = captureCanvasDrawing()
    const view = renderWithState(withCycler())
    expect(drawnCyclerPositions(atOpening).at(-1)).toEqual(FIXTURE_CYCLER_PATH.entry)
    view.unmount()

    vi.setSystemTime(FIXTURE_WEEK.closesAt - 1)
    const beforeClosing = captureCanvasDrawing()
    renderWithState(withCycler())
    const last = drawnCyclerPositions(beforeClosing).at(-1)
    expect(last?.x).toBeCloseTo(FIXTURE_CYCLER_PATH.exit.x, 1)
    expect(last?.y).toBeCloseTo(FIXTURE_CYCLER_PATH.exit.y, 1)
  })

  it('moves the cycler when the clock advances, without a request', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(FIXTURE_WEDNESDAY_NOON)
    const api = stubMarketApi()
    stubCanvasViewport({ width: 800, height: 600 })
    const spies = captureCanvasDrawing()
    renderWithState(withCycler())
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0)
    })
    const requests = api.requests.length
    const before = drawnCyclerPositions(spies).at(-1)

    // An hour later, then one tick of the cycler's timer.
    vi.setSystemTime(FIXTURE_WEDNESDAY_NOON + 3_600_000 - CYCLER_TICK_MS)
    await act(async () => {
      await vi.advanceTimersByTimeAsync(CYCLER_TICK_MS)
    })

    const after = drawnCyclerPositions(spies).at(-1)
    const expected = positionAt(FIXTURE_WEDNESDAY_NOON + 3_600_000)
    expect(after).not.toEqual(before)
    expect(after?.x).toBeCloseTo(expected.x, 6)
    expect(after?.y).toBeCloseTo(expected.y, 6)
    expect(api.requests).toHaveLength(requests)
  })

  it('loads the map again when the week of the cycler ends', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(FIXTURE_WEEK.closesAt - 60_000)
    stubCanvasViewport({ width: 800, height: 600 })
    const state = withCycler()
    renderWithState(state)

    await act(async () => {
      await vi.advanceTimersByTimeAsync(59_000)
    })
    expect(state.refreshMapSnapshot).not.toHaveBeenCalled()
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1_000)
    })
    expect(state.refreshMapSnapshot).toHaveBeenCalledTimes(1)
  })

  it('loads the map again a little later while the map loaded still holds the cycler of a week that is over', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(FIXTURE_WEEK.closesAt - 1_000)
    stubCanvasViewport({ width: 800, height: 600 })
    const state = withCycler()
    const view = renderWithState(state)
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1_000)
    })
    expect(state.refreshMapSnapshot).toHaveBeenCalledTimes(1)

    // The API's clock is behind the browser's: the load answers the same week's cycler again.
    const reloaded = { ...state, mapSnapshot: { ...state.mapSnapshot, cycler: { ...cycler } } }
    view.rerender(
      <MemoryRouter>
        <StationContext.Provider value={reloaded}>
          <CatalogTestProvider>
            <MapPage />
          </CatalogTestProvider>
        </StationContext.Provider>
      </MemoryRouter>,
    )
    await act(async () => {
      await vi.advanceTimersByTimeAsync(CYCLER_RELOAD_RETRY_MS - 1)
    })
    expect(state.refreshMapSnapshot).toHaveBeenCalledTimes(1)
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1)
    })
    expect(state.refreshMapSnapshot).toHaveBeenCalledTimes(2)
  })

  it('tries the load at the end of the week again when it fails', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(FIXTURE_WEEK.closesAt - 1_000)
    stubCanvasViewport({ width: 800, height: 600 })
    const state = withCycler()
    const refreshMapSnapshot = vi
      .fn<() => Promise<void>>()
      .mockRejectedValueOnce(new Error('network'))
      .mockResolvedValue(undefined)
    state.refreshMapSnapshot = refreshMapSnapshot
    renderWithState(state)

    await act(async () => {
      await vi.advanceTimersByTimeAsync(1_000)
    })
    expect(refreshMapSnapshot).toHaveBeenCalledTimes(1)
    await act(async () => {
      await vi.advanceTimersByTimeAsync(CYCLER_RELOAD_RETRY_MS)
    })
    expect(refreshMapSnapshot).toHaveBeenCalledTimes(2)
    // The second load succeeded: nothing more until the map holds another cycler.
    await act(async () => {
      await vi.advanceTimersByTimeAsync(CYCLER_RELOAD_RETRY_MS * 3)
    })
    expect(refreshMapSnapshot).toHaveBeenCalledTimes(2)
  })

  it('selects the cycler on a click, and opens its panel once selected', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(FIXTURE_WEDNESDAY_NOON)
    stubCanvasViewport({ width: 800, height: 600 })
    const spies = captureCanvasDrawing()
    const state = withCycler()
    const view = renderWithState(state)

    const { offsetX, offsetY, scale } = drawnCamera(spies)
    const position = positionAt(FIXTURE_WEDNESDAY_NOON)
    const canvas = document.querySelector('canvas')!
    const point = {
      clientX: position.x * scale + offsetX,
      clientY: position.y * scale + offsetY,
    }
    fireEvent.pointerDown(canvas, point)
    fireEvent.pointerUp(canvas, point)
    expect(state.setSelectedElementRef).toHaveBeenCalledWith({ type: 'cycler', id: 'week-1' })

    view.rerender(
      <MemoryRouter>
        <StationContext.Provider
          value={{ ...state, selectedElementRef: { type: 'cycler', id: 'week-1' } }}
        >
          <CatalogTestProvider>
            <MapPage />
          </CatalogTestProvider>
        </StationContext.Provider>
      </MemoryRouter>,
    )
    expect(screen.getByRole('heading', { name: 'Aldrin Cycler' })).toBeInTheDocument()
    expect(screen.getByText('Selected: Aldrin Cycler')).toBeInTheDocument()
    expect(await screen.findByRole('listitem', { name: 'Metal Plates' })).toBeInTheDocument()
  })

  it('draws the freighter of a delivery trip toward its stored meeting point', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    // A quarter of the way out of `buildDeliveryTrip`, which flies from 12:00 to 14:00.
    vi.setSystemTime(Date.parse('2026-12-16T12:30:00.000Z'))
    stubMarketApi({
      listTrips: () =>
        routeResponse(apiRoutes.trade.listTrips, 200, { trips: [buildDeliveryTrip()] }),
    })
    stubCanvasViewport({ width: 800, height: 600 })
    const spies = captureCanvasDrawing()
    renderWithState(buildBaseState())

    // From the station at (140, -25) toward the meeting point (5 000, 4 500).
    const freighter = { x: 140 + (5_000 - 140) * 0.25, y: -25 + (4_500 + 25) * 0.25 }
    await waitFor(() => {
      const { offsetX, offsetY, scale } = drawnCamera(spies)
      expect(spies.arc).toHaveBeenCalledWith(
        freighter.x * scale + offsetX,
        freighter.y * scale + offsetY,
        4,
        0,
        Math.PI * 2,
      )
    })
    const { offsetX, offsetY, scale } = drawnCamera(spies)
    expect(spies.lineTo).toHaveBeenCalledWith(5_000 * scale + offsetX, 4_500 * scale + offsetY)
  })
})

describe("MapPage other players' ships", () => {
  const ship = (stationId: string, asteroidId: string): MapShip => ({
    id: `${stationId}-${asteroidId}`,
    stationId,
    destination: { kind: 'asteroid', asteroidId },
    launchedAtMs: 0,
    homeAtMs: 100_000,
    outboundMs: 10_000,
    returnMs: 10_000,
  })

  it('asks for them again while the map is open, without a reload', async () => {
    vi.useFakeTimers()
    stubCanvasViewport({ width: 800, height: 600 })
    const state = buildBaseState()
    renderWithState(state)
    await act(() => vi.advanceTimersByTimeAsync(0))
    expect(fetchMapShipsMock).toHaveBeenCalledTimes(1)

    await act(() => vi.advanceTimersByTimeAsync(MAP_SHIPS_POLL_MS))
    expect(fetchMapShipsMock).toHaveBeenCalledTimes(2)
    expect(state.refreshMapSnapshot).not.toHaveBeenCalled()
  })

  it('asks for what changed since the last state it got, also after a failed load', async () => {
    vi.useFakeTimers()
    stubCanvasViewport({ width: 800, height: 600 })
    const first = { cursor: '1-0', ships: [ship('station-1', 'asteroid-1')], stationPlaces: [] }
    fetchMapShipsMock.mockResolvedValueOnce(first).mockRejectedValueOnce(new Error('offline'))
    renderWithState(buildBaseState())
    await act(() => vi.advanceTimersByTimeAsync(2 * MAP_SHIPS_POLL_MS))

    expect(fetchMapShipsMock.mock.calls).toEqual([[null], [first], [first]])
  })

  it('goes on from any state when two answers cross', async () => {
    vi.useFakeTimers()
    stubCanvasViewport({ width: 800, height: 600 })
    const late = { cursor: '1-0', ships: [], stationPlaces: [] }
    const answered = { cursor: '2-0', ships: [ship('station-1', 'asteroid-1')], stationPlaces: [] }
    fetchMapShipsMock
      .mockImplementationOnce(
        () => new Promise((resolve) => setTimeout(() => resolve(late), 1.5 * MAP_SHIPS_POLL_MS)),
      )
      .mockResolvedValueOnce(answered)
    renderWithState(buildBaseState())
    await act(() => vi.advanceTimersByTimeAsync(2 * MAP_SHIPS_POLL_MS))

    // The late answer came last. It is whole as of its own cursor, so nothing is lost from there.
    expect(fetchMapShipsMock.mock.calls).toEqual([[null], [null], [late]])
  })

  it('loads the map again, once, for a ship whose station or asteroid it does not hold', async () => {
    vi.useFakeTimers()
    stubCanvasViewport({ width: 800, height: 600 })
    fetchMapShipsMock.mockResolvedValue({
      cursor: '1-0',
      ships: [ship('station-1', 'asteroid-1')],
      stationPlaces: [],
    })
    const state = buildBaseState()
    renderWithState(state)
    await act(() => vi.advanceTimersByTimeAsync(0))
    expect(state.refreshMapSnapshot).not.toHaveBeenCalled()

    fetchMapShipsMock.mockResolvedValue({
      cursor: '1-0',
      ships: [ship('station-new', 'asteroid-new')],
      stationPlaces: [],
    })
    await act(() => vi.advanceTimersByTimeAsync(3 * MAP_SHIPS_POLL_MS))
    expect(state.refreshMapSnapshot).toHaveBeenCalledTimes(1)
  })

  it('waits with that load for a player who has left the page open', async () => {
    vi.useFakeTimers()
    // The last sign of the player is now, and not at the clock of an earlier test.
    fireEvent.pointerMove(window)
    stubCanvasViewport({ width: 800, height: 600 })
    const state = buildBaseState()
    renderWithState(state)
    await act(() => vi.advanceTimersByTimeAsync(PLAYER_PRESENT_MS + 1))
    fetchMapShipsMock.mockImplementation(async () => ({
      cursor: '1-0',
      ships: [ship('station-new', 'asteroid-1')],
      stationPlaces: [],
    }))
    await act(() => vi.advanceTimersByTimeAsync(2 * MAP_SHIPS_POLL_MS))
    expect(state.refreshMapSnapshot).not.toHaveBeenCalled()

    fireEvent.pointerMove(window)
    await act(() => vi.advanceTimersByTimeAsync(MAP_SHIPS_POLL_MS))
    expect(state.refreshMapSnapshot).toHaveBeenCalledTimes(1)
  })

  it('draws a ship where the clock puts it', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(5_000)
    stubCanvasViewport({ width: 800, height: 600 })
    const spies = captureCanvasDrawing()
    fetchMapShipsMock.mockResolvedValue({
      cursor: '1-0',
      ships: [ship('station-1', 'asteroid-1')],
      stationPlaces: [],
    })
    renderWithState(buildBaseState())
    await act(() => vi.advanceTimersByTimeAsync(0))

    // Half of the way from (140, -25) to (300, 100), with the view clamped at (32, 32).
    expect(spies.arc).toHaveBeenCalledWith(220 + 32, 37.5 + 32, 2, 0, Math.PI * 2)
  })

  it('tries that load again at the next poll when it fails', async () => {
    vi.useFakeTimers()
    stubCanvasViewport({ width: 800, height: 600 })
    // A new list each time, as the API client gives.
    fetchMapShipsMock.mockImplementation(async () => ({
      cursor: '1-0',
      ships: [ship('station-new', 'asteroid-1')],
      stationPlaces: [],
    }))
    const state = buildBaseState()
    vi.mocked(state.refreshMapSnapshot).mockRejectedValueOnce(new Error('offline'))
    renderWithState(state)
    await act(() => vi.advanceTimersByTimeAsync(0))
    await act(() => vi.advanceTimersByTimeAsync(2 * MAP_SHIPS_POLL_MS))
    expect(state.refreshMapSnapshot).toHaveBeenCalledTimes(2)
  })
})

describe('MapPage station course', () => {
  /** The station at (2 000, 2 000) is drawn at the centre, (400, 300), at 100%. */
  function renderDriftMap(change: Partial<StationContextValue> = {}) {
    stubCanvasViewport({ width: 800, height: 600 })
    const spies = captureCanvasDrawing()
    const base = buildBaseState()
    const state: StationContextValue = {
      ...base,
      mapSnapshot: {
        ...base.mapSnapshot,
        stations: [
          {
            id: 'station-1',
            name: 'Commander Base',
            x: 2_000,
            y: 2_000,
            course: null,
            tier: 1,
            helpRequest: null,
          },
          {
            id: 'station-2',
            name: 'Neighbour',
            x: 2_200,
            y: 2_000,
            course: null,
            tier: 1,
            helpRequest: null,
          },
        ],
        asteroids: [],
        scanArea: { x: 2_000, y: 2_000, rangeUnits: 250 },
      },
      playerStation: buildPlayerStation(),
      drift: buildStationDrift(),
      inventory: [{ resourceKey: 'water', amount: 50 }],
      ...change,
    }
    renderWithState(state)
    const canvas = document.querySelector('canvas')!
    const at = (clientX: number, clientY: number, pointerId = 1) => ({
      clientX,
      clientY,
      pointerId,
      isPrimary: pointerId === 1,
    })
    return { canvas, spies, state, at }
  }

  it('sets the course to the place where the station is dropped, and shows it before', async () => {
    const { canvas, state, at } = renderDriftMap()
    fireEvent.pointerDown(canvas, at(400, 300))
    fireEvent.pointerMove(canvas, at(400, 400))

    const label = screen.getByRole('status')
    expect(label).toHaveTextContent('100 units in 1d 03h')
    expect(label).toHaveTextContent('Water Ice: 100 needed, 50 stored')
    expect(label).toHaveTextContent('Stations in range: 1 → 1')
    await waitFor(() => expect(label).toHaveTextContent('To Ares Freight Depot:'))

    fireEvent.pointerUp(canvas, at(400, 400))
    expect(state.setCourse).toHaveBeenCalledExactlyOnceWith({ x: 2_000, y: 2_100 })
    expect(state.setSelectedElementRef).not.toHaveBeenCalled()
    await waitFor(() => expect(screen.queryByRole('status')).not.toBeInTheDocument())
  })

  it('cancels the drag on Escape and with a second finger', () => {
    const { canvas, state, at } = renderDriftMap()
    fireEvent.pointerDown(canvas, at(400, 300))
    fireEvent.pointerMove(canvas, at(400, 400))
    fireEvent.keyDown(window, { key: 'Escape' })
    expect(screen.queryByRole('status')).not.toBeInTheDocument()
    fireEvent.pointerMove(canvas, at(400, 420))
    fireEvent.pointerUp(canvas, at(400, 420))

    fireEvent.pointerDown(canvas, at(400, 300))
    fireEvent.pointerMove(canvas, at(400, 400))
    fireEvent.pointerDown(canvas, at(100, 100, 2))
    fireEvent.pointerUp(canvas, at(100, 100, 2))
    fireEvent.pointerUp(canvas, at(400, 400))

    expect(state.setCourse).not.toHaveBeenCalled()
    expect(state.setSelectedElementRef).not.toHaveBeenCalled()
    expect(state.clearSelectedElement).not.toHaveBeenCalled()
  })

  it('parks a drifting station that is dropped on itself, and does nothing to a parked one', () => {
    const parked = renderDriftMap()
    fireEvent.pointerDown(parked.canvas, parked.at(400, 300))
    fireEvent.pointerMove(parked.canvas, parked.at(400, 400))
    fireEvent.pointerMove(parked.canvas, parked.at(402, 300))
    fireEvent.pointerUp(parked.canvas, parked.at(402, 300))
    expect(parked.state.setCourse).not.toHaveBeenCalled()
    cleanup()

    const waiting = { to: { x: 2_300, y: 2_000 }, speedUnitsPerHour: 4, startedAt: null }
    const { canvas, state, spies, at } = renderDriftMap({
      playerStation: buildPlayerStation({ course: waiting }),
    })
    expect(spies.fillText).toHaveBeenCalledWith(
      'Waits for supplies to drift on',
      700,
      expect.any(Number),
    )
    fireEvent.pointerDown(canvas, at(400, 300))
    fireEvent.pointerMove(canvas, at(400, 400))
    fireEvent.pointerMove(canvas, at(402, 300))
    expect(screen.getByRole('status')).toHaveTextContent('Drop here to park')
    fireEvent.pointerUp(canvas, at(402, 300))
    expect(state.setCourse).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ x: 2_000, y: 2_000 }),
    )
  })

  it('ignores a second finger on the station while the first one moves the map', () => {
    const { canvas, state, at } = renderDriftMap()
    fireEvent.pointerDown(canvas, at(100, 100))
    fireEvent.pointerDown(canvas, at(400, 300, 2))
    fireEvent.pointerMove(canvas, at(140, 160))
    expect(screen.queryByRole('status')).not.toBeInTheDocument()
    fireEvent.pointerUp(canvas, at(140, 160))
    fireEvent.pointerUp(canvas, at(400, 300, 2))
    expect(state.setCourse).not.toHaveBeenCalled()
  })

  it('takes a tap that slips on the station for a tap, which leaves its course alone', () => {
    const course = { to: { x: 2_300, y: 2_000 }, speedUnitsPerHour: 4, startedAt: null }
    const { canvas, state, at } = renderDriftMap({ playerStation: buildPlayerStation({ course }) })
    fireEvent.pointerDown(canvas, at(400, 300))
    fireEvent.pointerMove(canvas, at(406, 302))
    fireEvent.pointerUp(canvas, at(406, 302))
    expect(state.setCourse).not.toHaveBeenCalled()
    expect(state.setSelectedElementRef).toHaveBeenCalledWith({ type: 'station', id: 'station-1' })
  })

  it('takes a finger beside the station for one on it, as long as it stays there', () => {
    const { canvas, state, at } = renderDriftMap()
    const finger = (x: number) => ({ ...at(x, 300), pointerType: 'touch' })
    fireEvent.pointerDown(canvas, finger(375))
    fireEvent.pointerMove(canvas, finger(425))
    fireEvent.pointerUp(canvas, finger(425))
    expect(state.setCourse).not.toHaveBeenCalled()
  })

  it('moves the map after a press on the station whose end never came, and with another button', () => {
    const { canvas, state, at } = renderDriftMap()
    fireEvent.pointerDown(canvas, { ...at(400, 300), button: 2 })
    fireEvent.pointerMove(canvas, at(400, 400))
    expect(screen.queryByRole('status')).not.toBeInTheDocument()

    fireEvent.pointerDown(canvas, at(400, 400))
    fireEvent.pointerDown(canvas, at(100, 100))
    fireEvent.pointerMove(canvas, at(200, 200))
    fireEvent.pointerUp(canvas, at(200, 200))
    expect(state.setCourse).not.toHaveBeenCalled()
  })

  it('shows what is under the pointer again after Escape', () => {
    const { canvas, at } = renderDriftMap()
    fireEvent.pointerDown(canvas, at(400, 300))
    fireEvent.pointerMove(canvas, at(400, 400))
    expect(canvas).toHaveClass('cursor-grabbing')
    fireEvent.keyDown(window, { key: 'Escape' })
    fireEvent.pointerUp(canvas, at(400, 400))
    expect(canvas).toHaveClass('cursor-grab')
    fireEvent.pointerMove(canvas, at(600, 300))
    expect(canvas).toHaveClass('cursor-pointer')
  })

  it('selects the next station at the same place with another tap, also after the panel closed', () => {
    const base = buildBaseState().mapSnapshot
    const { canvas, state, at } = renderDriftMap({
      mapSnapshot: {
        ...base,
        stations: [
          {
            id: 'station-1',
            name: 'Commander Base',
            x: 2_000,
            y: 2_000,
            course: null,
            tier: 1,
            helpRequest: null,
          },
          {
            id: 'station-2',
            name: 'Neighbour',
            x: 2_002,
            y: 2_000,
            course: null,
            tier: 1,
            helpRequest: null,
          },
        ],
        asteroids: [],
      },
    })
    const tap = (x: number) => {
      fireEvent.pointerDown(canvas, at(x, 300))
      fireEvent.pointerUp(canvas, at(x, 300))
      return vi.mocked(state.setSelectedElementRef).mock.lastCall?.[0]
    }
    const taps = [tap(402), tap(402), tap(402)]
    expect(taps).toEqual(
      ['station-1', 'station-2', 'station-1'].map((id) => ({ type: 'station', id })),
    )
  })

  it('moves the map when the drag starts elsewhere, or without thrusters', () => {
    const { canvas, state, at } = renderDriftMap({ drift: null })
    fireEvent.pointerDown(canvas, at(400, 300))
    fireEvent.pointerMove(canvas, at(400, 400))
    expect(screen.queryByRole('status')).not.toBeInTheDocument()
    fireEvent.pointerUp(canvas, at(400, 400))
    expect(state.setCourse).not.toHaveBeenCalled()
  })

  it('says so when the course is refused', async () => {
    const { canvas, at } = renderDriftMap({
      setCourse: vi.fn(() => Promise.reject(new Error('refused'))),
    })
    fireEvent.pointerDown(canvas, at(400, 300))
    fireEvent.pointerMove(canvas, at(400, 400))
    fireEvent.pointerUp(canvas, at(400, 400))
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'The course could not be set. Try again.',
    )
  })

  it('draws the stations where their courses are now, as the last read of the ships tells', async () => {
    fetchMapShipsMock.mockResolvedValue({
      cursor: '1-0',
      ships: [],
      stationPlaces: [
        {
          id: 'station-2',
          helpRequest: null,
          x: 2_200,
          y: 2_000,
          course: {
            to: { x: 2_200, y: 2_300 },
            speedUnitsPerHour: 100,
            startedAt: Date.now() - 3_600_000,
          },
        },
      ],
    })
    const { canvas, state, at } = renderDriftMap()
    await waitFor(() => {
      fireEvent.pointerDown(canvas, at(600, 400))
      fireEvent.pointerUp(canvas, at(600, 400))
      expect(state.setSelectedElementRef).toHaveBeenCalledWith({ type: 'station', id: 'station-2' })
    })
  })
})
