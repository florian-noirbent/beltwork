import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { useState } from 'react'
import { beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { StationContext, type StationContextValue } from '../../features/station/stationContext'
import { expectNoAxeViolations } from '../../test/axe'
import { captureCanvasDrawing, type CanvasContextSpies } from '../../test/fixtures/canvasContext'
import { stubCanvasViewport } from '../../test/fixtures/canvasViewport'
import { buildPlayerStation, buildStationContextValue } from '../../test/fixtures/stationContext'
import { stubMarketApi } from '../../test/fixtures/marketApi'
import { buildHelpResponse, buildOpenHelpRequest } from '../../test/fixtures/helpResponses'
import { StationHomePage } from './StationHomePage'
import {
  getFittingView,
  RING_HEIGHT,
  stationImageSize,
  stationPoint,
  stationSlotLayout,
} from './slotLayout'
import { controlTower, PLATFORM_PATH } from './stationArt'
import { CatalogTestProvider } from '../../test/fixtures/CatalogTestProvider'
import {
  buildBuildableBuildingRow,
  buildBuildingRow,
  buildStationStatusRow,
} from '../../test/fixtures/stationRows'
import { ApiRequestError } from '../../api/errors'
import { apiRoutes } from '@beltwork/contracts'
import { fixtureId, routeResponse } from '../../test/fixtures/apiResponses'
import { buildTradeTrip } from '../../test/fixtures/marketResponses'

/** So its upgrade is always allowed. */
const FREE_NEXT_LEVEL = {
  level: 2,
  cost: [],
  durationSec: 60,
  unmetPrerequisites: [],
  effects: [],
  lifeSupportGateLevel: null,
}

/** In the first view of a canvas of this size. */
function firstSlotPoint(canvasSize = { width: 800, height: 600 }) {
  const { scale, offset } = getFittingView(canvasSize, stationImageSize)
  const [slot] = stationSlotLayout
  return { clientX: slot.x * scale + offset.x, clientY: slot.y * scale + offset.y }
}

beforeEach(() => {
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(
    () =>
      ({
        x: 0,
        y: 0,
        width: 800,
        height: 600,
        top: 0,
        right: 800,
        bottom: 600,
        left: 0,
        toJSON: () => ({}),
      }) as DOMRect,
  )
})

function buildBaseState(overrides: Partial<StationContextValue> = {}) {
  return buildStationContextValue({
    playerStation: {
      id: 'station-1',
      x: 140,
      y: -25,
      course: null,
      tier: { tier: 1, name: 'Outpost', totalLevels: 1, minTotalLevels: 0, next: null },
    },
    buildableBuildings: [
      buildBuildableBuildingRow({ id: 'fusion_reactor', name: 'Fusion Reactor', cost: [] }),
      buildBuildableBuildingRow({ id: 'life_support', name: 'Life Support', cost: [] }),
      buildBuildableBuildingRow({ id: 'storage', name: 'Storage', cost: [] }),
    ],
    ...overrides,
  })
}

function renderWithState(state: StationContextValue, path = '/station') {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route
          path="/station"
          element={
            <StationContext.Provider value={state}>
              <CatalogTestProvider>
                <StationHomePage />
              </CatalogTestProvider>
            </StationContext.Provider>
          }
        />
        <Route path="/map" element={<p>Map route</p>} />
      </Routes>
    </MemoryRouter>,
  )
}

/** Half way through a one-hour build. */
function buildConstructingStorage() {
  return {
    id: 'building-1',
    type: 'storage',
    level: 0,
    status: 'constructing' as const,
    upgradeStartedAt: new Date(Date.now() - 1_800_000).toISOString(),
    upgradeFinishAt: new Date(Date.now() + 1_800_000).toISOString(),
    slotIndex: 1,
    factoryJob: null,
    nextLevel: { ...FREE_NEXT_LEVEL, level: 1 },
  }
}

/** The cancel applies a snapshot without the cancelled building, as `useStationState` does. */
function renderWithCancellableConstruction() {
  const cancelConstructionById = vi.fn<(buildingId: string) => Promise<void>>()

  function CancellableStation() {
    const [buildings, setBuildings] = useState([buildConstructingStorage()])
    cancelConstructionById.mockImplementation(async (buildingId) => {
      setBuildings((current) => current.filter((building) => building.id !== buildingId))
    })
    return (
      <StationContext.Provider value={buildBaseState({ buildings, cancelConstructionById })}>
        <CatalogTestProvider>
          <StationHomePage />
        </CatalogTestProvider>
      </StationContext.Provider>
    )
  }

  render(
    <MemoryRouter initialEntries={['/station']}>
      <CancellableStation />
    </MemoryRouter>,
  )
  return cancelConstructionById
}

function clickSlotOne() {
  const canvas = document.querySelector('canvas')
  if (!canvas) {
    throw new Error('canvas_not_found')
  }

  fireEvent.pointerDown(canvas, firstSlotPoint())
  fireEvent.pointerUp(canvas, firstSlotPoint())
}

function clickSlotOneBuilding() {
  const canvas = document.querySelector('canvas')
  if (!canvas) {
    throw new Error('canvas_not_found')
  }

  fireEvent.pointerDown(canvas, firstSlotPoint())
  fireEvent.pointerUp(canvas, firstSlotPoint())
}

describe('StationHomePage', () => {
  it('opens empty slot panel with buildable buildings', async () => {
    const state = buildBaseState()
    renderWithState(state)

    await waitFor(() => expect(screen.getByLabelText(/station page canvas/i)).toBeInTheDocument())
    clickSlotOne()

    expect(await screen.findByRole('dialog', { name: 'Empty slot #1' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /fusion reactor/i })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /life support/i })).toBeInTheDocument()
    expect(screen.getByAltText('Fusion Reactor icon')).toHaveAttribute(
      'src',
      '/img/icons/buildings/bld_fusion_reactor.webp',
    )
  })

  it('cancels the click of a tap that opens a panel, so it does not close the panel at once', () => {
    renderWithState(buildBaseState())
    const canvas = document.querySelector('canvas')!
    // jsdom has no layout, so it does not implement this.
    let elementUnderFinger: Element = canvas
    document.elementFromPoint = () => elementUnderFinger
    onTestFinished(() => {
      Reflect.deleteProperty(document, 'elementFromPoint')
    })
    const touch = { changedTouches: [firstSlotPoint()] }

    // `fireEvent` returns false for a cancelled event.
    expect(fireEvent.touchEnd(canvas, touch)).toBe(true)

    clickSlotOne()
    elementUnderFinger = screen.getByTestId('side-panel-backdrop')
    expect(fireEvent.touchEnd(canvas, touch)).toBe(false)
  })

  it('calls build action when selecting a building from empty slot panel', async () => {
    const buildBuildingInSlot = vi.fn(async () => {})
    const state = buildBaseState({ buildBuildingInSlot })
    renderWithState(state)

    await waitFor(() => expect(screen.getByLabelText(/station page canvas/i)).toBeInTheDocument())
    clickSlotOne()
    fireEvent.click(await screen.findByRole('button', { name: /fusion reactor/i }))

    await waitFor(() =>
      expect(buildBuildingInSlot).toHaveBeenCalledWith(1, 'fusion_reactor', false),
    )
  })

  it('opens fusion reactor placeholder panel for occupied slot', async () => {
    const state = buildBaseState({
      buildings: [
        {
          id: 'building-1',
          type: 'fusion_reactor',
          level: 1,
          status: 'idle',
          upgradeStartedAt: null,
          upgradeFinishAt: null,
          slotIndex: 1,
          factoryJob: null,
          nextLevel: FREE_NEXT_LEVEL,
        },
      ],
    })

    renderWithState(state)
    await waitFor(() => expect(screen.getByLabelText(/station page canvas/i)).toBeInTheDocument())
    clickSlotOneBuilding()

    expect(await screen.findByRole('heading', { name: /fusion reactor/i })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /upgrade/i })).toBeInTheDocument()
  })

  it('shows storage inventory list with icons and counts', async () => {
    const state = buildBaseState({
      inventory: [
        { resourceKey: 'water', amount: 100 },
        { resourceKey: 'carbon_materials', amount: 15 },
      ],
      buildings: [
        {
          id: 'building-1',
          type: 'storage',
          level: 2,
          status: 'idle',
          upgradeStartedAt: null,
          upgradeFinishAt: null,
          slotIndex: 1,
          factoryJob: null,
          nextLevel: FREE_NEXT_LEVEL,
        },
      ],
    })

    renderWithState(state)
    await waitFor(() => expect(screen.getByLabelText(/station page canvas/i)).toBeInTheDocument())
    clickSlotOneBuilding()

    expect(await screen.findByRole('heading', { name: /storage/i })).toBeInTheDocument()
    expect(screen.getByText('Inventory')).toBeInTheDocument()
    // Names and icons come from the catalog fixture, where `water` is "Water Ice".
    expect(screen.getByText('Water Ice')).toBeInTheDocument()
    expect(screen.getByAltText('Water Ice icon')).toHaveAttribute(
      'src',
      '/img/icons/ressources/res_water.webp',
    )
    expect(screen.getByAltText('Carbon Materials icon')).toHaveAttribute(
      'src',
      '/img/icons/ressources/res_carbon.webp',
    )
    expect(screen.getByText('100')).toBeInTheDocument()
  })

  it('calls upgrade action with building id', async () => {
    const upgradeBuildingById = vi.fn(async () => {})
    const state = buildBaseState({
      buildings: [
        {
          id: 'building-1',
          type: 'refinery',
          level: 1,
          status: 'idle',
          upgradeStartedAt: null,
          upgradeFinishAt: null,
          slotIndex: 1,
          factoryJob: null,
          nextLevel: FREE_NEXT_LEVEL,
        },
      ],
      upgradeBuildingById,
    })

    renderWithState(state)
    await waitFor(() => expect(screen.getByLabelText(/station page canvas/i)).toBeInTheDocument())
    clickSlotOneBuilding()
    fireEvent.click(await screen.findByRole('button', { name: /upgrade/i }))

    await waitFor(() => expect(upgradeBuildingById).toHaveBeenCalledWith('building-1', false))
  })

  it('shows a build refusal by its code and reloads the station snapshot', async () => {
    const buildBuildingInSlot = vi.fn(async () => {
      throw new ApiRequestError(apiRoutes.station.createBuilding, 409, 'insufficient_resources')
    })
    const refreshStationSnapshot = vi.fn(async () => {})
    renderWithState(buildBaseState({ buildBuildingInSlot, refreshStationSnapshot }))

    await waitFor(() => expect(screen.getByLabelText(/station page canvas/i)).toBeInTheDocument())
    clickSlotOne()
    fireEvent.click(await screen.findByRole('button', { name: 'Build Fusion Reactor' }))

    // The page announces the failure once (its alert); the open panel repeats the sentence.
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'The station does not hold the cost any more.',
    )
    expect(screen.getAllByText('The station does not hold the cost any more.')).toHaveLength(2)
    expect(refreshStationSnapshot).toHaveBeenCalledTimes(1)
  })

  it('shows any other build failure without reloading the snapshot', async () => {
    const buildBuildingInSlot = vi.fn(async () => {
      throw new Error('offline')
    })
    const refreshStationSnapshot = vi.fn(async () => {})
    renderWithState(buildBaseState({ buildBuildingInSlot, refreshStationSnapshot }))

    await waitFor(() => expect(screen.getByLabelText(/station page canvas/i)).toBeInTheDocument())
    clickSlotOne()
    fireEvent.click(await screen.findByRole('button', { name: 'Build Fusion Reactor' }))

    expect(await screen.findByRole('alert')).toHaveTextContent('Build failed. Please try again.')
    expect(refreshStationSnapshot).not.toHaveBeenCalled()
  })

  it('cancels a construction and then shows the panel of the empty slot', async () => {
    const cancelConstructionById = renderWithCancellableConstruction()

    await waitFor(() => expect(screen.getByLabelText(/station page canvas/i)).toBeInTheDocument())
    clickSlotOneBuilding()
    fireEvent.click(await screen.findByRole('button', { name: 'Cancel construction' }))
    fireEvent.click(screen.getByRole('button', { name: 'Yes, cancel' }))

    await waitFor(() => expect(cancelConstructionById).toHaveBeenCalledWith('building-1'))
    expect(await screen.findByRole('dialog', { name: 'Empty slot #1' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Build Storage' })).toBeInTheDocument()
  })

  it('shows a cancel refusal by its code and reloads the station snapshot', async () => {
    const cancelConstructionById = vi.fn(async () => {
      throw new ApiRequestError(apiRoutes.station.updateBuilding, 409, 'construction_not_running')
    })
    const refreshStationSnapshot = vi.fn(async () => {})
    renderWithState(
      buildBaseState({
        buildings: [buildConstructingStorage()],
        cancelConstructionById,
        refreshStationSnapshot,
      }),
    )

    await waitFor(() => expect(screen.getByLabelText(/station page canvas/i)).toBeInTheDocument())
    clickSlotOneBuilding()
    fireEvent.click(await screen.findByRole('button', { name: 'Cancel construction' }))
    fireEvent.click(screen.getByRole('button', { name: 'Yes, cancel' }))

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'The building has no construction or upgrade to cancel any more.',
    )
    expect(cancelConstructionById).toHaveBeenCalledWith('building-1')
    expect(refreshStationSnapshot).toHaveBeenCalledTimes(1)
  })

  it('discards goods from the storage panel, and reloads the station when none are left', async () => {
    const discardInventoryGoods = vi.fn(async () => {
      throw new ApiRequestError(apiRoutes.station.discardGoods, 409, 'insufficient_inventory')
    })
    const refreshStationSnapshot = vi.fn(async () => {})
    renderWithState(
      buildBaseState({
        inventory: [{ resourceKey: 'metals', amount: 40 }],
        buildings: [
          { ...buildConstructingStorage(), level: 1, status: 'idle', upgradeFinishAt: null },
        ],
        discardInventoryGoods,
        refreshStationSnapshot,
      }),
    )

    await waitFor(() => expect(screen.getByLabelText(/station page canvas/i)).toBeInTheDocument())
    clickSlotOneBuilding()
    fireEvent.click(await screen.findByRole('button', { name: 'Discard Metals' }))
    fireEvent.click(screen.getByRole('button', { name: 'Discard 40' }))

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'The station no longer holds these goods.',
    )
    expect(discardInventoryGoods).toHaveBeenCalledWith('metals', 40)
    expect(refreshStationSnapshot).toHaveBeenCalledTimes(1)
  })

  it('navigates to map from scanner and survey panel', async () => {
    const state = buildBaseState({
      buildings: [
        {
          id: 'building-1',
          type: 'scanner_survey',
          level: 1,
          status: 'idle',
          upgradeStartedAt: null,
          upgradeFinishAt: null,
          slotIndex: 1,
          factoryJob: null,
          nextLevel: FREE_NEXT_LEVEL,
        },
      ],
    })

    renderWithState(state)
    await waitFor(() => expect(screen.getByLabelText(/station page canvas/i)).toBeInTheDocument())
    clickSlotOneBuilding()
    // The panel and the selection label name the building as the catalog fixture does.
    expect(await screen.findByRole('heading', { name: 'Survey Array' })).toBeInTheDocument()
    expect(screen.getByText('Selected: Survey Array (L1)')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: /go to map/i }))

    expect(await screen.findByText('Map route')).toBeInTheDocument()
  })
})

describe('StationHomePage keyboard access and accessibility', () => {
  it('opens the panel of a slot from the keyboard list, and gives the focus back on Escape', async () => {
    const { container } = renderWithState(
      buildBaseState({
        buildings: [
          {
            id: 'building-1',
            type: 'fusion_reactor',
            level: 1,
            status: 'idle',
            upgradeStartedAt: null,
            upgradeFinishAt: null,
            slotIndex: 1,
            factoryJob: null,
            nextLevel: FREE_NEXT_LEVEL,
          },
        ],
      }),
    )
    await waitFor(() => expect(screen.getByLabelText(/station page canvas/i)).toBeInTheDocument())
    await expectNoAxeViolations(container)

    fireEvent.click(screen.getByText(/^Station slots \(\d+\)$/))
    expect(screen.getByRole('list', { name: 'Buildings' })).toHaveTextContent('Fusion Reactor (L1)')
    const slotButton = screen.getByRole('button', { name: 'Fusion Reactor (L1)' })
    slotButton.focus()
    fireEvent.click(slotButton)

    const panel = await screen.findByRole('dialog', { name: 'Fusion Reactor (L1)' })
    expect(panel).toHaveFocus()
    expect(slotButton).toHaveAttribute('aria-current', 'true')
    await expectNoAxeViolations(container)

    fireEvent.keyDown(panel, { key: 'Escape' })
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(slotButton).toHaveFocus()
  })

  it('keeps the slot list out of sight without the focus, and shows no slot count or zoom', () => {
    renderWithState(buildBaseState())

    expect(screen.getByText(/^Station slots/).closest('.sr-only')).toHaveClass(
      'focus-within:not-sr-only',
    )
    expect(screen.queryByText(/^(Slots|Zoom):/)).not.toBeInTheDocument()
  })

  it('opens the panel of an empty slot from the list of a station with no building', async () => {
    renderWithState(buildBaseState())
    await waitFor(() => expect(screen.getByLabelText(/station page canvas/i)).toBeInTheDocument())

    fireEvent.click(screen.getByText(/^Station slots \(\d+\)$/))
    expect(screen.queryByRole('list', { name: 'Buildings' })).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Empty slot #1' }))
    expect(await screen.findByRole('dialog', { name: 'Empty slot #1' })).toBeInTheDocument()
  })
})

describe('StationHomePage camera', () => {
  // The 1536x1024 scene fits an 800x600 viewport at scale 800 / 1536 (52%), centred vertically.

  function getStationCanvas() {
    const canvas = document.querySelector('canvas')
    if (!canvas) {
      throw new Error('canvas_not_found')
    }
    return canvas
  }

  // One act per tick, so React renders (and the canvas redraws) after each one.
  function advanceFourTicks() {
    for (let tick = 0; tick < 4; tick += 1) {
      act(() => {
        vi.advanceTimersByTime(250)
      })
    }
  }

  function countCanvasDraws() {
    return vi.mocked(HTMLCanvasElement.prototype.getContext).mock.calls.length
  }

  // jsdom never loads images. Report them as loaded so the page draws the full scene.
  function stubLoadedImages() {
    vi.spyOn(HTMLImageElement.prototype, 'complete', 'get').mockReturnValue(true)
    vi.spyOn(HTMLImageElement.prototype, 'naturalWidth', 'get').mockReturnValue(1536)
    vi.spyOn(HTMLImageElement.prototype, 'naturalHeight', 'get').mockReturnValue(1024)
  }

  /** From where the station image was drawn. */
  function getDrawnBackground(spies: CanvasContextSpies) {
    const backgroundDraws = spies.drawImage.mock.calls.filter(
      ([image]) => image instanceof HTMLImageElement && image.src.endsWith(PLATFORM_PATH),
    )
    const latest = backgroundDraws.at(-1)
    if (!latest) {
      throw new Error('station_image_not_drawn')
    }
    const [, x, y, width, height] = latest
    return { x, y, width, height }
  }

  /**
   * Its track and its fill are the last two rectangles filled in a draw of an upgrading building.
   */
  function getDrawnUpgradeProgress(spies: CanvasContextSpies) {
    const [track, fill] = spies.fillRect.mock.calls.slice(-2)
    return fill[2] / track[2]
  }

  function buildUpgradingBuilding(upgradeStartedAt: string, upgradeFinishAt: string) {
    return {
      id: 'building-1',
      type: 'storage',
      level: 1,
      status: 'upgrading' as const,
      upgradeStartedAt,
      upgradeFinishAt,
      slotIndex: 1,
      factoryJob: null,
      nextLevel: FREE_NEXT_LEVEL,
    }
  }

  it('starts with the whole station in view', () => {
    stubCanvasViewport({ width: 800, height: 600 })
    renderWithState(buildBaseState())

    expect(getStationCanvas()).toHaveAttribute('data-zoom-percent', '52')
  })

  it('fits the first view to the canvas again when it is resized before any pan or zoom', () => {
    const viewport = stubCanvasViewport({ width: 800, height: 600 })
    renderWithState(buildBaseState())
    expect(getStationCanvas()).toHaveAttribute('data-zoom-percent', '52')

    // The shell's credits and status bar load after the canvas is first measured.
    act(() => {
      viewport.resize({ width: 1600, height: 600 })
    })

    const view = getFittingView({ width: 1600, height: 600 }, stationImageSize)
    expect(getStationCanvas()).toHaveAttribute('data-zoom-percent', (view.scale * 100).toFixed(0))
  })

  it('keeps the zoom after a pan and clamps the offset again when the canvas is resized', async () => {
    const viewport = stubCanvasViewport({ width: 800, height: 600 })
    renderWithState(buildBaseState())
    const canvas = getStationCanvas()
    fireEvent.pointerDown(canvas, { clientX: 400, clientY: 300 })
    fireEvent.pointerMove(canvas, { clientX: 430, clientY: 300 })
    fireEvent.pointerUp(canvas, { clientX: 430, clientY: 300 })

    // In a 1600px viewport the 800px scene is centred: offset x moves from 0 to 400.
    act(() => {
      viewport.resize({ width: 1600, height: 600 })
    })

    expect(getStationCanvas()).toHaveAttribute('data-zoom-percent', '52')
    const { clientX, clientY } = firstSlotPoint()
    fireEvent.pointerDown(getStationCanvas(), { clientX: clientX + 400, clientY })
    fireEvent.pointerUp(getStationCanvas(), { clientX: clientX + 400, clientY })
    expect(await screen.findByRole('dialog', { name: 'Empty slot #1' })).toBeInTheDocument()
  })

  it('keeps the page from scrolling while the wheel zooms the canvas', () => {
    stubCanvasViewport({ width: 800, height: 600 })
    renderWithState(buildBaseState())

    // `fireEvent` answers false when a listener prevented the default action.
    expect(fireEvent.wheel(getStationCanvas(), { deltaY: 100, clientX: 400, clientY: 300 })).toBe(
      false,
    )
  })

  it('zooms in by 10% per wheel step', () => {
    stubCanvasViewport({ width: 800, height: 600 })
    renderWithState(buildBaseState())

    fireEvent.wheel(getStationCanvas(), { deltaY: -100, clientX: 400, clientY: 300 })

    expect(getStationCanvas()).toHaveAttribute('data-zoom-percent', '57')
  })

  it('opens the slot that was pressed when the mouse slips a little before the release', async () => {
    stubCanvasViewport({ width: 800, height: 600 })
    renderWithState(buildBaseState())
    const canvas = getStationCanvas()
    const { clientX, clientY } = firstSlotPoint()
    const slipped = { clientX: clientX + 7, clientY: clientY + 7 }

    fireEvent.pointerDown(canvas, { clientX, clientY })
    fireEvent.pointerMove(canvas, slipped)
    fireEvent.pointerUp(canvas, slipped)

    expect(await screen.findByRole('dialog', { name: 'Empty slot #1' })).toBeInTheDocument()
  })

  it('pans by the pointer movement while dragging, within the image', () => {
    stubCanvasViewport({ width: 800, height: 600 })
    stubLoadedImages()
    const spies = captureCanvasDrawing()
    renderWithState(buildBaseState())
    const canvas = getStationCanvas()

    // Zoomed in ten times around the middle, the scene is larger than the canvas on both axes.
    for (let step = 0; step < 10; step += 1) {
      fireEvent.wheel(canvas, { deltaY: -100, clientX: 400, clientY: 300 })
    }
    const before = getDrawnBackground(spies)

    fireEvent.pointerDown(canvas, { clientX: 400, clientY: 300 })
    fireEvent.pointerMove(canvas, { clientX: 370, clientY: 280 })
    expect(getDrawnBackground(spies)).toEqual({ ...before, x: before.x - 30, y: before.y - 20 })

    // The scene cannot move further left than its right edge at the canvas's right edge.
    fireEvent.pointerMove(canvas, { clientX: -2000, clientY: 300 })
    fireEvent.pointerUp(canvas, { clientX: -2000, clientY: 300 })
    expect(getDrawnBackground(spies).x).toBeCloseTo(800 - before.width)
    expect(screen.queryByRole('heading', { name: /empty slot/i })).not.toBeInTheDocument()
  })

  it('zooms around the pointer, keeping the image point under it in place', () => {
    stubCanvasViewport({ width: 800, height: 600 })
    stubLoadedImages()
    const spies = captureCanvasDrawing()
    renderWithState(buildBaseState())

    // Four steps make the scene larger than the canvas on both axes, so nothing is clamped.
    const pointer = { clientX: 200, clientY: 300 }
    for (let step = 0; step < 4; step += 1) {
      fireEvent.wheel(getStationCanvas(), { deltaY: -100, ...pointer })
    }
    const before = getDrawnBackground(spies)
    fireEvent.wheel(getStationCanvas(), { deltaY: -100, ...pointer })
    const after = getDrawnBackground(spies)

    expect(after.width).toBeCloseTo(before.width * 1.1)
    const shareUnderPointer = (view: { x: number; y: number; width: number; height: number }) => [
      (pointer.clientX - view.x) / view.width,
      (pointer.clientY - view.y) / view.height,
    ]
    const [shareX, shareY] = shareUnderPointer(before)
    expect(shareUnderPointer(after)[0]).toBeCloseTo(shareX)
    expect(shareUnderPointer(after)[1]).toBeCloseTo(shareY)
  })

  it('draws upgrade progress for the time of the draw, not of the last tick', () => {
    vi.useFakeTimers()
    stubCanvasViewport({ width: 800, height: 600 })
    stubLoadedImages()
    const spies = captureCanvasDrawing()
    // A 120 s upgrade that started 90 s ago is three quarters done.
    const startedAt = new Date(Date.now() - 90_000).toISOString()
    const finishAt = new Date(Date.now() + 30_000).toISOString()
    renderWithState(buildBaseState({ buildings: [buildUpgradingBuilding(startedAt, finishAt)] }))

    expect(getDrawnUpgradeProgress(spies)).toBeCloseTo(0.75)

    // Move the clock without running the 250 ms ticker, then redraw through a zoom.
    vi.setSystemTime(Date.now() + 6_000)
    fireEvent.wheel(getStationCanvas(), { deltaY: -100, clientX: 400, clientY: 300 })

    expect(getDrawnUpgradeProgress(spies)).toBeCloseTo(0.8)
  })

  it('redraws construction progress every 250 ms while a building is under construction', () => {
    vi.useFakeTimers()
    stubCanvasViewport({ width: 800, height: 600 })
    const constructingBuilding = {
      ...buildUpgradingBuilding(
        new Date().toISOString(),
        new Date(Date.now() + 60_000).toISOString(),
      ),
      level: 0,
      status: 'constructing' as const,
      nextLevel: { ...FREE_NEXT_LEVEL, level: 1 },
    }
    renderWithState(buildBaseState({ buildings: [constructingBuilding] }))

    const drawsBeforeTicks = countCanvasDraws()
    advanceFourTicks()
    expect(countCanvasDraws() - drawsBeforeTicks).toBe(4)
  })

  it('redraws upgrade progress every 250 ms only while a building is upgrading', () => {
    vi.useFakeTimers()
    stubCanvasViewport({ width: 800, height: 600 })
    const upgradingBuilding = buildUpgradingBuilding(
      new Date().toISOString(),
      new Date(Date.now() + 60_000).toISOString(),
    )
    const view = renderWithState(buildBaseState({ buildings: [upgradingBuilding] }))

    const drawsBeforeTicks = countCanvasDraws()
    advanceFourTicks()
    expect(countCanvasDraws() - drawsBeforeTicks).toBe(4)

    view.rerender(
      <MemoryRouter initialEntries={['/station']}>
        <Routes>
          <Route
            path="/station"
            element={
              <StationContext.Provider
                value={buildBaseState({
                  buildings: [
                    {
                      ...upgradingBuilding,
                      status: 'idle',
                      upgradeStartedAt: null,
                      upgradeFinishAt: null,
                    },
                  ],
                })}
              >
                <CatalogTestProvider>
                  <StationHomePage />
                </CatalogTestProvider>
              </StationContext.Provider>
            }
          />
        </Routes>
      </MemoryRouter>,
    )
    const drawsAfterUpgrade = countCanvasDraws()
    advanceFourTicks()
    expect(countCanvasDraws()).toBe(drawsAfterUpgrade)
  })

  it('opens the building that the address names, until the player closes it', () => {
    const state = buildBaseState({
      buildings: [
        { ...buildConstructingStorage(), id: 'building-2', type: 'fusion_reactor', slotIndex: 1 },
        { ...buildConstructingStorage(), slotIndex: 2 },
      ],
      stationStatus: buildStationStatusRow(),
    })
    renderWithState(state, '/station?building=storage')

    fireEvent.keyDown(screen.getByRole('dialog', { name: /^Storage/ }), { key: 'Escape' })
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })

  it('opens an empty slot, with the building first, when the station has none of the kind', () => {
    renderWithState(
      buildBaseState({ buildings: [], stationStatus: buildStationStatusRow() }),
      '/station?building=storage',
    )

    const panel = screen.getByRole('dialog')
    expect(panel).toHaveTextContent('Your station has no Storage yet.')
    const [first] = within(panel).getAllByRole('listitem')
    expect(first).toHaveTextContent('Storage')
  })
})

describe('the note of the trade ship', () => {
  function renderWithTrips(freighterCapacity: number) {
    vi.spyOn(window, 'fetch').mockImplementation(async () =>
      routeResponse(apiRoutes.trade.listTrips, 200, {
        trips: [
          buildTradeTrip({
            phase: 'outbound',
            return_at: new Date(Date.now() + 3_600_000).toISOString(),
          }),
        ],
      }),
    )
    renderWithState(
      buildBaseState({
        buildings: [buildBuildingRow({ building_type: 'trade_dock', level: 3 })],
        freighterCapacity,
        stationStatus: buildStationStatusRow(),
      }),
    )
  }

  it('shows while the Trade Dock has a freighter free, once the trips are known', async () => {
    renderWithTrips(2)

    expect(screen.queryByRole('button', { name: /trade ship/i })).not.toBeInTheDocument()
    expect(
      await screen.findByRole('button', { name: 'Trade ship ready for the next market trip' }),
    ).toBeInTheDocument()
  })

  it('does not show while every freighter is away', async () => {
    renderWithTrips(1)

    await act(async () => {})
    expect(window.fetch).toHaveBeenCalled()
    expect(screen.queryByRole('button', { name: /trade ship/i })).not.toBeInTheDocument()
  })
})

describe('the control tower', () => {
  function clickTower() {
    const canvas = document.querySelector('canvas')!
    const { scale, offset } = getFittingView({ width: 800, height: 600 }, stationImageSize)
    const foot = stationPoint(controlTower.position.x, controlTower.position.y, RING_HEIGHT)
    const at = {
      clientX: foot.x * scale + offset.x,
      clientY: foot.y * scale + offset.y - 15,
      pointerId: 1,
    }
    fireEvent.pointerDown(canvas, at)
    fireEvent.pointerUp(canvas, at)
  }
  const panel = () => within(screen.getByRole('dialog', { name: 'Control tower' }))

  it('opens on a click with the rank of the station, and asks for the crate that is picked', async () => {
    const { requestsTo } = stubMarketApi()
    const tier = {
      tier: 2,
      name: 'Settlement',
      totalLevels: 21,
      minTotalLevels: 12,
      next: { name: 'Colony', minTotalLevels: 30 },
    }
    const { container } = renderWithState(
      buildBaseState({ playerStation: buildPlayerStation({ tier }) }),
    )
    clickTower()

    expect(panel().getByText('Settlement')).toBeInTheDocument()
    expect(panel().getByText('21 / 30 levels')).toBeInTheDocument()
    expect(panel().getByRole('progressbar', { name: 'Progress to Colony' })).toHaveAttribute(
      'aria-valuenow',
      '50',
    )
    expect(await panel().findByText('12,400')).toBeInTheDocument()
    expect(panel().getAllByRole('button', { name: /^Ask for/ })).toHaveLength(3)
    await expectNoAxeViolations(container)

    fireEvent.click(panel().getByRole('button', { name: 'Ask for 60 Metals and 40 Water Ice' }))

    expect(await panel().findByText('Waiting for a player to send it')).toBeInTheDocument()
    expect(requestsTo('requestHelp').map(({ body }) => body)).toEqual([{ option_id: 'option-1' }])
    expect(panel().queryByRole('button', { name: /^Ask for/ })).not.toBeInTheDocument()

    fireEvent.click(panel().getByRole('button', { name: 'Withdraw' }))
    expect(await panel().findAllByRole('button', { name: /^Ask for/ })).toHaveLength(3)
  })

  it('is in the keyboard list, which tells when a crate is ready', async () => {
    stubMarketApi()
    renderWithState(buildBaseState())

    fireEvent.click(
      await screen.findByRole('button', { name: 'Control tower: a help crate is ready to pick' }),
    )

    expect(panel().getByText('Outpost')).toBeInTheDocument()
    expect(panel().getByText('Highest rank')).toBeInTheDocument()
  })

  it('shows the crate on its way and the wait for the next one', async () => {
    const inHours = (hours: number) => new Date(Date.now() + hours * 3_600_000).toISOString()
    const { resources } = buildOpenHelpRequest()
    stubMarketApi({
      getHelp: () =>
        routeResponse(
          apiRoutes.help.getHelp,
          200,
          buildHelpResponse({
            options: [],
            next_request_at: inHours(11),
            requests_left: 0,
            incoming: [
              {
                id: fixtureId(901),
                resources,
                reputation: 1,
                sender_name: 'Pilot Ada',
                arrive_at: inHours(1),
              },
            ],
          }),
        ),
    })
    renderWithState(buildBaseState())
    clickTower()

    expect(await panel().findByText('On its way from Pilot Ada')).toBeInTheDocument()
    expect(panel().getByText('Next request in').nextSibling).toHaveTextContent(/^1[01]h/)
  })

  it('says why a crate was refused and loads the offers again', async () => {
    const { requestsTo } = stubMarketApi({
      requestHelp: () =>
        routeResponse(apiRoutes.help.createRequest, 409, { error: 'help_option_not_offered' }),
    })
    renderWithState(buildBaseState())
    clickTower()
    fireEvent.click(await panel().findByRole('button', { name: 'Ask for 90 Conductors' }))

    expect(await panel().findByRole('alert')).toHaveTextContent('Pick again')
    await waitFor(() => expect(requestsTo('getHelp')).toHaveLength(2))
  })
})
