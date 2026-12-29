import { apiRoutes } from '@beltwork/contracts'
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { Link, MemoryRouter } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { ApiRequestError } from '../../api/errors'
import { StationContext, type StationContextValue } from '../../features/station/stationContext'
import { expectNoAxeViolations } from '../../test/axe'
import { CatalogTestProvider } from '../../test/fixtures/CatalogTestProvider'
import { buildStationContextValue } from '../../test/fixtures/stationContext'
import { buildStationStatusRow } from '../../test/fixtures/stationRows'
import { getFittingView, stationImageSize, stationSlotLayout } from './slotLayout'
import { StationHomePage } from './StationHomePage'

const CANVAS_SIZE = { width: 800, height: 600 }

beforeEach(() => {
  // jsdom knows no pointer that an event of a test names.
  vi.spyOn(HTMLElement.prototype, 'setPointerCapture').mockImplementation(() => {})
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(
    () => new DOMRect(0, 0, CANVAS_SIZE.width, CANVAS_SIZE.height),
  )
})

function buildingRow(id: string, type: string, slotIndex: number) {
  return {
    id,
    type,
    level: 1,
    status: 'idle' as const,
    upgradeStartedAt: null,
    upgradeFinishAt: null,
    slotIndex,
    factoryJob: null,
    nextLevel: null,
  }
}

function renderStation(overrides: Partial<StationContextValue> = {}) {
  const moveBuildingToSlot = vi.fn(async () => {})
  const view = render(
    <MemoryRouter initialEntries={['/station']}>
      <Link to="/station?building=storage">Storage link</Link>
      <StationContext.Provider
        value={buildStationContextValue({
          stationStatus: buildStationStatusRow(),
          buildings: [
            buildingRow('b-storage', 'storage', 1),
            buildingRow('b-docks', 'mining_docks', 5),
          ],
          moveBuildingToSlot,
          ...overrides,
        })}
      >
        <CatalogTestProvider>
          <StationHomePage />
        </CatalogTestProvider>
      </StationContext.Provider>
    </MemoryRouter>,
  )
  return { ...view, moveBuildingToSlot }
}

function slotPoint(slotIndex: number) {
  const { scale, offset } = getFittingView(CANVAS_SIZE, stationImageSize)
  const slot = stationSlotLayout[slotIndex - 1]
  return { clientX: slot.x * scale + offset.x, clientY: slot.y * scale + offset.y }
}

function sceneCanvas(): HTMLCanvasElement {
  const canvas = document.querySelector<HTMLCanvasElement>('canvas.touch-none')
  if (!canvas) {
    throw new Error('the page has no scene')
  }
  return canvas
}

function drag(
  from: { clientX: number; clientY: number },
  to: { clientX: number; clientY: number },
) {
  fireEvent.pointerDown(sceneCanvas(), from)
  fireEvent.pointerMove(sceneCanvas(), to)
  fireEvent.pointerUp(sceneCanvas(), to)
}

function tap(slotIndex: number) {
  fireEvent.pointerDown(sceneCanvas(), slotPoint(slotIndex))
  fireEvent.pointerUp(sceneCanvas(), slotPoint(slotIndex))
}

function swapButton() {
  return screen.getByRole('button', { name: 'Move buildings' })
}

describe('swap mode of the station page', () => {
  it('is off at first: a drag moves no building', () => {
    const { moveBuildingToSlot } = renderStation()

    expect(swapButton()).toHaveAttribute('aria-pressed', 'false')
    drag(slotPoint(1), slotPoint(5))

    expect(moveBuildingToSlot).not.toHaveBeenCalled()
  })

  it('swaps a building with the one it is dropped on, and moves it to an empty slot', async () => {
    const { container, moveBuildingToSlot } = renderStation()
    fireEvent.click(swapButton())

    expect(swapButton()).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByText('Drag a building to another slot')).toBeInTheDocument()
    await expectNoAxeViolations(container)

    drag(slotPoint(1), slotPoint(5))
    await waitFor(() => expect(moveBuildingToSlot).toHaveBeenLastCalledWith('b-storage', 5))
    drag(slotPoint(1), slotPoint(8))
    await waitFor(() => expect(moveBuildingToSlot).toHaveBeenLastCalledWith('b-storage', 8))
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })

  it('leaves a building dropped on its own slot, off the slots, or dragged from an empty one', () => {
    const { moveBuildingToSlot } = renderStation()
    fireEvent.click(swapButton())
    const { clientX, clientY } = slotPoint(1)

    drag(slotPoint(1), { clientX: clientX + 20, clientY })
    drag(slotPoint(1), { clientX, clientY: 5 })
    drag(slotPoint(8), slotPoint(1))

    expect(moveBuildingToSlot).not.toHaveBeenCalled()
  })

  it('shows the building in its new slot at once, and takes one move at a time', async () => {
    let answer = () => {}
    const moveBuildingToSlot = vi.fn(() => new Promise<void>((resolve) => (answer = resolve)))
    renderStation({ moveBuildingToSlot })
    fireEvent.click(swapButton())

    drag(slotPoint(1), slotPoint(5))
    const names = () =>
      within(screen.getByRole('list', { name: 'Buildings' }))
        .getAllByRole('button')
        .map((button) => button.textContent)
    // By slot: the docks took slot 1.
    expect(names()[0]).toMatch(/docks/i)
    drag(slotPoint(1), slotPoint(8))
    expect(moveBuildingToSlot).toHaveBeenCalledTimes(1)

    answer()
    // The state of this test never changes, so the building stands in its old slot again.
    await waitFor(() => expect(names()[0]).toMatch(/storage/i))
  })

  it('ignores a second finger while the first one drags', async () => {
    const { moveBuildingToSlot } = renderStation()
    fireEvent.click(swapButton())

    fireEvent.pointerDown(sceneCanvas(), { ...slotPoint(1), pointerId: 1 })
    fireEvent.pointerMove(sceneCanvas(), { ...slotPoint(8), pointerId: 1 })
    fireEvent.pointerDown(sceneCanvas(), { ...slotPoint(5), pointerId: 2 })
    fireEvent.pointerUp(sceneCanvas(), { ...slotPoint(5), pointerId: 2 })
    fireEvent.pointerCancel(sceneCanvas(), { ...slotPoint(5), pointerId: 2 })
    fireEvent.pointerUp(sceneCanvas(), { ...slotPoint(8), pointerId: 1 })

    await waitFor(() => expect(moveBuildingToSlot).toHaveBeenCalledWith('b-storage', 8))
    expect(moveBuildingToSlot).toHaveBeenCalledTimes(1)
  })

  it('picks a building with a tap or from the list, and places it with the next one', async () => {
    const { moveBuildingToSlot } = renderStation()
    fireEvent.click(swapButton())

    tap(1)
    expect(screen.getByText(/Choose the new slot of/)).toBeInTheDocument()
    tap(8)
    await waitFor(() => expect(moveBuildingToSlot).toHaveBeenLastCalledWith('b-storage', 8))

    const list = within(screen.getByRole('list', { name: 'Buildings' }))
    fireEvent.click(list.getByRole('button', { name: /docks/i }))
    fireEvent.click(list.getByRole('button', { name: /storage/i }))
    await waitFor(() => expect(moveBuildingToSlot).toHaveBeenLastCalledWith('b-docks', 1))
  })

  it('puts a picked building back with Escape, then leaves the mode', () => {
    renderStation()
    fireEvent.click(swapButton())
    tap(1)

    fireEvent.keyDown(document.body, { key: 'Escape' })
    expect(screen.getByText('Drag a building to another slot')).toBeInTheDocument()
    fireEvent.keyDown(document.body, { key: 'Escape' })
    expect(swapButton()).toHaveAttribute('aria-pressed', 'false')
  })

  it('moves nothing when Escape or the browser ends the drag', () => {
    const { moveBuildingToSlot } = renderStation()
    fireEvent.click(swapButton())

    fireEvent.pointerDown(sceneCanvas(), slotPoint(1))
    fireEvent.pointerMove(sceneCanvas(), slotPoint(5))
    fireEvent.keyDown(document.body, { key: 'Escape' })
    fireEvent.pointerMove(sceneCanvas(), slotPoint(8))
    fireEvent.pointerUp(sceneCanvas(), slotPoint(8))

    fireEvent.pointerDown(sceneCanvas(), slotPoint(1))
    fireEvent.pointerMove(sceneCanvas(), slotPoint(5))
    fireEvent.pointerCancel(sceneCanvas(), slotPoint(5))

    expect(moveBuildingToSlot).not.toHaveBeenCalled()
    expect(screen.getByText('Drag a building to another slot')).toBeInTheDocument()
  })

  it('makes way for the panel that a link opens, until it is closed', async () => {
    renderStation()
    fireEvent.click(swapButton())

    fireEvent.click(screen.getByRole('link', { name: 'Storage link' }))
    const panel = await screen.findByRole('dialog')
    expect(screen.queryByText('Drag a building to another slot')).not.toBeInTheDocument()

    fireEvent.click(within(panel).getByRole('button', { name: /close/i }))
    expect(await screen.findByText('Drag a building to another slot')).toBeInTheDocument()
  })

  it('says why a move failed', async () => {
    renderStation({
      moveBuildingToSlot: vi.fn(async () => {
        throw new ApiRequestError(apiRoutes.station.updateBuilding, 404, 'building_not_found')
      }),
    })
    fireEvent.click(swapButton())

    drag(slotPoint(1), slotPoint(5))

    expect(await screen.findByRole('alert')).toHaveTextContent('The building no longer exists.')
  })
})
