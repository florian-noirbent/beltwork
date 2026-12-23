import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { useState } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { StationContext, type StationContextValue } from '../../features/station/stationContext'
import { expectNoAxeViolations } from '../../test/axe'
import { captureCanvasDrawing, type CanvasContextSpies } from '../../test/fixtures/canvasContext'
import { stubCanvasViewport } from '../../test/fixtures/canvasViewport'
import { buildStationContextValue } from '../../test/fixtures/stationContext'
import { StationHomePage } from './StationHomePage'
import { getCoveringView, stationImageSize } from './slotLayout'
import { CatalogTestProvider } from '../../test/fixtures/CatalogTestProvider'
import { buildBuildableBuildingRow } from '../../test/fixtures/stationRows'
import { ApiRequestError } from '../../api/errors'
import { apiRoutes } from '@beltwork/contracts'

/** A next level that costs nothing and has no prerequisite, so its upgrade is always allowed. */
const FREE_NEXT_LEVEL = {
  level: 2,
  cost: [],
  durationSec: 60,
  unmetPrerequisites: [],
  effects: [],
  lifeSupportGateLevel: null,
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
    playerStation: { id: 'station-1', x: 140, y: -25, tier: { tier: 1, name: 'Outpost' } },
    playerAnchor: { id: 'station-1', x: 140, y: -25, tier: { tier: 1, name: 'Outpost' } },
    buildableBuildings: [
      buildBuildableBuildingRow({ id: 'fusion_reactor', name: 'Fusion Reactor', cost: [] }),
      buildBuildableBuildingRow({ id: 'life_support', name: 'Life Support', cost: [] }),
      buildBuildableBuildingRow({ id: 'storage', name: 'Storage', cost: [] }),
    ],
    ...overrides,
  })
}

function renderWithState(state: StationContextValue) {
  return render(
    <MemoryRouter initialEntries={['/station']}>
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

/** A storage building under construction in slot 1, half way through a one-hour build. */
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

/**
 * Renders the page over a station whose cancel applies a snapshot without the cancelled building,
 * as `useStationState` does with the snapshot the API answers.
 *
 * @returns The cancel spy.
 */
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

  fireEvent.pointerDown(canvas, { clientX: 255, clientY: 194 })
  fireEvent.pointerUp(canvas, { clientX: 255, clientY: 194 })
}

function clickSlotOneBuilding() {
  const canvas = document.querySelector('canvas')
  if (!canvas) {
    throw new Error('canvas_not_found')
  }

  fireEvent.pointerDown(canvas, { clientX: 255, clientY: 165 })
  fireEvent.pointerUp(canvas, { clientX: 255, clientY: 165 })
}

describe('StationHomePage', () => {
  it('opens empty slot panel with buildable buildings', async () => {
    const state = buildBaseState()
    renderWithState(state)

    await waitFor(() => expect(screen.getByLabelText(/station page canvas/i)).toBeInTheDocument())
    clickSlotOne()

    expect(await screen.findByRole('heading', { name: /empty slot #1/i })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /fusion reactor/i })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /life support/i })).toBeInTheDocument()
    expect(screen.getByAltText('Fusion Reactor icon')).toHaveAttribute(
      'src',
      '/img/icons/buildings/bld_fusion_reactor.webp',
    )
  })

  it('calls build action when selecting a building from empty slot panel', async () => {
    const buildBuildingInSlot = vi.fn(async () => {})
    const state = buildBaseState({ buildBuildingInSlot })
    renderWithState(state)

    await waitFor(() => expect(screen.getByLabelText(/station page canvas/i)).toBeInTheDocument())
    clickSlotOne()
    fireEvent.click(await screen.findByRole('button', { name: /fusion reactor/i }))

    await waitFor(() => expect(buildBuildingInSlot).toHaveBeenCalledWith(1, 'fusion_reactor'))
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
    expect(screen.getByText(/slot: 1/i)).toBeInTheDocument()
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

    await waitFor(() => expect(upgradeBuildingById).toHaveBeenCalledWith('building-1'))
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
    expect(await screen.findByRole('heading', { name: /empty slot #1/i })).toBeInTheDocument()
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
  // An 800x600 viewport covers the 1536x1024 station image at scale 600 / 1024 (59%), which
  // leaves a 900px wide image centred at offset x = -50.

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

  /**
   * Reads the camera of the latest draw from where the station image was drawn.
   *
   * @returns Offset and drawn size of the station image.
   */
  function getDrawnBackground(spies: CanvasContextSpies) {
    const backgroundDraws = spies.drawImage.mock.calls.filter(
      ([image]) =>
        image instanceof HTMLImageElement && image.src.endsWith('/img/page/station_map.webp'),
    )
    const latest = backgroundDraws.at(-1)
    if (!latest) {
      throw new Error('station_image_not_drawn')
    }
    const [, x, y, width, height] = latest
    return { x, y, width, height }
  }

  /**
   * Reads the latest upgrade progress bar: its track and its fill are the last two rectangles
   * filled in a draw of an upgrading building.
   *
   * @returns Fraction of the track that the fill covers.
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

  it('starts zoomed to cover the viewport', () => {
    stubCanvasViewport({ width: 800, height: 600 })
    renderWithState(buildBaseState())

    expect(screen.getByText('Zoom: 59%')).toBeInTheDocument()
  })

  it('fits the first view to the canvas again when it is resized before any pan or zoom', () => {
    const viewport = stubCanvasViewport({ width: 800, height: 600 })
    renderWithState(buildBaseState())
    expect(screen.getByText('Zoom: 59%')).toBeInTheDocument()

    // The shell's credits and status bar load after the canvas is first measured.
    act(() => {
      viewport.resize({ width: 1600, height: 600 })
    })

    const view = getCoveringView({ width: 1600, height: 600 }, stationImageSize)
    expect(screen.getByText(`Zoom: ${(view.scale * 100).toFixed(0)}%`)).toBeInTheDocument()
  })

  it('keeps the zoom after a pan and clamps the offset again when the canvas is resized', async () => {
    const viewport = stubCanvasViewport({ width: 800, height: 600 })
    renderWithState(buildBaseState())
    const canvas = getStationCanvas()
    fireEvent.pointerDown(canvas, { clientX: 400, clientY: 300 })
    fireEvent.pointerMove(canvas, { clientX: 430, clientY: 300 })
    fireEvent.pointerUp(canvas, { clientX: 430, clientY: 300 })

    // In a 1600px viewport the 900px image is centred: offset x moves from -20 to 350.
    act(() => {
      viewport.resize({ width: 1600, height: 600 })
    })

    expect(screen.getByText('Zoom: 59%')).toBeInTheDocument()
    fireEvent.pointerUp(getStationCanvas(), { clientX: 655, clientY: 194 })
    expect(await screen.findByRole('heading', { name: /empty slot #1/i })).toBeInTheDocument()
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

    expect(screen.getByText('Zoom: 64%')).toBeInTheDocument()
  })

  it('pans by the pointer movement while dragging, within the image', () => {
    stubCanvasViewport({ width: 800, height: 600 })
    stubLoadedImages()
    const spies = captureCanvasDrawing()
    renderWithState(buildBaseState())
    const canvas = getStationCanvas()

    fireEvent.pointerDown(canvas, { clientX: 400, clientY: 300 })
    fireEvent.pointerMove(canvas, { clientX: 370, clientY: 280 })

    // x moves from -50 by -30. The image is exactly as tall as the canvas, so y stays at 0.
    expect(getDrawnBackground(spies)).toEqual({ x: -80, y: 0, width: 900, height: 600 })

    // The 900px image cannot move further left than 800 - 900 = -100.
    fireEvent.pointerMove(canvas, { clientX: 200, clientY: 300 })
    fireEvent.pointerUp(canvas, { clientX: 200, clientY: 300 })

    expect(getDrawnBackground(spies)).toEqual({ x: -100, y: 0, width: 900, height: 600 })
    expect(screen.queryByRole('heading', { name: /empty slot/i })).not.toBeInTheDocument()
  })

  it('zooms around the pointer, keeping the image point under it in place', () => {
    stubCanvasViewport({ width: 800, height: 600 })
    stubLoadedImages()
    const spies = captureCanvasDrawing()
    renderWithState(buildBaseState())

    // At 600 / 1024 with offset (-50, 0), the pointer at (200, 300) is over image point
    // (426.67, 512). Zooming 10% keeps it there, which moves the offset to (-75, -30).
    fireEvent.wheel(getStationCanvas(), { deltaY: -100, clientX: 200, clientY: 300 })

    const background = getDrawnBackground(spies)
    expect(background.width).toBeCloseTo(990)
    expect(background.height).toBeCloseTo(660)
    expect(background.x).toBeCloseTo(-75)
    expect(background.y).toBeCloseTo(-30)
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
})
