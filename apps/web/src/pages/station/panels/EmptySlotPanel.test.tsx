import { fireEvent, render, screen, within } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { CatalogTestProvider } from '../../../test/fixtures/CatalogTestProvider'
import {
  buildBuildableBuildingRow,
  buildBuildingRow,
  buildStationPanelContext,
} from '../../../test/fixtures/stationRows'
import { EmptySlotPanel } from './EmptySlotPanel'
import type { StationPanelContext } from './types'

const reactor = buildBuildableBuildingRow({
  id: 'fusion_reactor',
  name: 'Fusion Reactor',
  cost: [
    { resource_key: 'metals', amount: 80 },
    { resource_key: 'conductors', amount: 30 },
  ],
  duration_sec: 180,
})
const refinery = buildBuildableBuildingRow({
  id: 'refinery',
  name: 'Refinery',
  cost: [{ resource_key: 'metals', amount: 70 }],
  duration_sec: 240,
  unmet_prerequisites: [{ building_type: 'life_support', level: 1, current_level: 0 }],
})

function renderPanel(context: StationPanelContext) {
  return render(
    <CatalogTestProvider>
      <EmptySlotPanel data={{ slotIndex: 3 }} context={context} />
    </CatalogTestProvider>,
  )
}

function card(name: string) {
  return within(screen.getByRole('listitem', { name }))
}

describe('EmptySlotPanel', () => {
  it('shows each buildable building with its cost, owned amounts and duration', () => {
    renderPanel(
      buildStationPanelContext({
        buildableBuildings: [reactor, refinery],
        inventory: [
          { resourceKey: 'metals', amount: 120 },
          { resourceKey: 'conductors', amount: 30 },
        ],
      }),
    )

    expect(screen.getByAltText('Fusion Reactor icon')).toHaveAttribute(
      'src',
      '/img/icons/buildings/bld_fusion_reactor.webp',
    )
    expect(card('Fusion Reactor').getByText('Metals').closest('li')).toHaveTextContent('120 / 80')
    expect(card('Fusion Reactor').getByText('Conductors').closest('li')).toHaveTextContent(
      '30 / 30',
    )
    expect(card('Fusion Reactor').getByText('3m 00s')).toBeInTheDocument()
    expect(card('Refinery').getByText('4m 00s')).toBeInTheDocument()
  })

  it('titles the panel with the list, and puts the buildings with unmet prerequisites last', () => {
    renderPanel(buildStationPanelContext({ buildableBuildings: [refinery, reactor] }))

    expect(screen.getByRole('heading')).toHaveTextContent('Buildable buildings')
    const list = screen.getByRole('list', { name: 'Buildable buildings' })
    expect(Array.from(list.children, (item) => item.getAttribute('aria-label'))).toEqual([
      'Fusion Reactor',
      'Refinery',
    ])
  })

  it('builds an affordable building in the slot', () => {
    const onBuildBuilding = vi.fn(async () => {})
    renderPanel(
      buildStationPanelContext({
        buildableBuildings: [reactor],
        inventory: [
          { resourceKey: 'metals', amount: 80 },
          { resourceKey: 'conductors', amount: 30 },
        ],
        onBuildBuilding,
      }),
    )

    const button = screen.getByRole('button', { name: 'Build Fusion Reactor' })
    expect(button).toBeEnabled()
    fireEvent.click(button)
    expect(onBuildBuilding).toHaveBeenCalledWith(3, 'fusion_reactor', false)
  })

  it('disables an unaffordable building and says how much is missing', () => {
    renderPanel(
      buildStationPanelContext({
        buildableBuildings: [reactor],
        inventory: [{ resourceKey: 'metals', amount: 50 }],
      }),
    )

    expect(card('Fusion Reactor').getByText('Metals').closest('li')).toHaveTextContent(
      '50 / 80 (30 missing)',
    )
    expect(screen.getByRole('button', { name: 'Build Fusion Reactor' })).toBeDisabled()
  })

  it('disables a building whose prerequisites are not met, and names them instead of its cost', () => {
    renderPanel(
      buildStationPanelContext({
        buildableBuildings: [refinery],
        inventory: [{ resourceKey: 'metals', amount: 500 }],
      }),
    )

    expect(card('Refinery').getByRole('list', { name: 'Unmet prerequisites' })).toHaveTextContent(
      'Life Support level 1 (current: 0)',
    )
    expect(card('Refinery').queryByRole('list', { name: 'Cost' })).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Build Refinery' })).toBeDisabled()
  })

  it('disables every building while a construction is in progress', () => {
    const constructing = buildBuildingRow({
      building_type: 'storage',
      level: 0,
      status: 'constructing',
      upgrade_started_at: '2026-03-12T17:00:00.000Z',
      upgrade_finish_at: '2026-03-12T17:02:00.000Z',
    })
    renderPanel(
      buildStationPanelContext({
        buildableBuildings: [reactor],
        buildings: [constructing],
        inventory: [
          { resourceKey: 'metals', amount: 500 },
          { resourceKey: 'conductors', amount: 500 },
        ],
      }),
    )

    expect(
      screen.getByText('Construction queue busy: Storage is under construction.'),
    ).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Build Fusion Reactor' })).toBeDisabled()
  })

  it('adds a building to the queue of a VIP while a job runs', () => {
    const context = buildStationPanelContext({
      buildableBuildings: [reactor],
      buildings: [
        buildBuildingRow({
          status: 'upgrading',
          upgrade_started_at: '2026-03-12T17:00:00.000Z',
          upgrade_finish_at: '2026-03-12T17:02:00.000Z',
        }),
      ],
      constructionQueue: { capacity: 2, jobs: [] },
      inventory: [
        { resourceKey: 'metals', amount: 500 },
        { resourceKey: 'conductors', amount: 500 },
      ],
    })
    renderPanel(context)

    fireEvent.click(screen.getByRole('button', { name: 'Add Fusion Reactor to the queue' }))
    expect(context.onBuildBuilding).toHaveBeenCalledWith(3, 'fusion_reactor', true)
  })

  it('shows the waiting construction that reserves the slot, with its cancel', () => {
    const context = buildStationPanelContext({
      buildableBuildings: [reactor],
      constructionQueue: {
        capacity: 2,
        jobs: [
          {
            id: 'job-1',
            position: 1,
            buildingId: 'building-9',
            buildingType: 'storage',
            slotIndex: 3,
            level: 1,
          },
        ],
      },
    })
    renderPanel(context)

    expect(screen.queryByRole('list', { name: 'Buildable buildings' })).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Cancel: Build Storage' }))
    expect(context.onCancelWaitingBuild).toHaveBeenCalledWith('job-1')
  })

  it('shows the error of the last action', () => {
    renderPanel(
      buildStationPanelContext({
        buildableBuildings: [reactor],
        actionError: 'The station does not hold the cost any more.',
      }),
    )

    expect(screen.getByText('The station does not hold the cost any more.')).toBeInTheDocument()
  })
})
