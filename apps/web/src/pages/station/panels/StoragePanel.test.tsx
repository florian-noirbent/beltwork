import { fireEvent, render, screen, within } from '@testing-library/react'
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom'
import { describe, expect, it, vi } from 'vitest'
import { CatalogTestProvider } from '../../../test/fixtures/CatalogTestProvider'
import { buildBuildingRow, buildStationPanelContext } from '../../../test/fixtures/stationRows'
import type { StationPanelContext } from './types'
import { StoragePanel } from './StoragePanel'
import type { BuildingPanelData } from './types'

const storage: BuildingPanelData = {
  buildingId: 'building-2',
  buildingType: 'storage',
  buildingName: 'Storage',
  slotIndex: 2,
  level: 1,
  status: 'idle',
  upgradeStartedAt: null,
  upgradeFinishAt: null,
  nextLevel: null,
  factoryJob: null,
}

/** Shows the address the sell shortcut opened. */
function MarketProbe() {
  const location = useLocation()
  return <p>Market at {`${location.pathname}${location.search}`}</p>
}

function renderStorage(overrides: Partial<StationPanelContext>) {
  render(
    <MemoryRouter initialEntries={['/station']}>
      <CatalogTestProvider>
        <Routes>
          <Route
            path="/station"
            element={
              <StoragePanel
                data={storage}
                context={buildStationPanelContext({
                  inventory: [
                    { resourceKey: 'water', amount: 1_200 },
                    { resourceKey: 'metals', amount: 40 },
                  ],
                  ...overrides,
                })}
              />
            }
          />
          <Route path="/market" element={<MarketProbe />} />
        </Routes>
      </CatalogTestProvider>
    </MemoryRouter>,
  )
}

describe('StoragePanel', () => {
  it('offers to sell each resource at the market with a built Trade Dock', async () => {
    renderStorage({
      buildings: [buildBuildingRow({ building_type: 'trade_dock', level: 1, status: 'upgrading' })],
    })

    expect(screen.getByText('1,200')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Sell Metals' })).toHaveAttribute(
      'href',
      '/market?sell=metals',
    )
    fireEvent.click(screen.getByRole('link', { name: 'Sell Water Ice' }))

    expect(await screen.findByText('Market at /market?sell=water')).toBeInTheDocument()
  })

  it('offers no sale without a built Trade Dock, and says what selling needs', () => {
    renderStorage({
      buildings: [
        buildBuildingRow({ building_type: 'trade_dock', level: 0, status: 'constructing' }),
      ],
    })

    expect(screen.queryByRole('link', { name: /^Sell / })).toBeNull()
    expect(screen.getByText('Build a Trade Dock to sell goods at the hubs.')).toBeInTheDocument()
  })

  it('discards everything held of a resource once the player confirms it', () => {
    const onDiscardGoods = vi.fn(async () => {})
    renderStorage({ onDiscardGoods })

    fireEvent.click(screen.getByRole('button', { name: 'Discard Water Ice' }))
    const form = screen.getByRole('form', { name: 'Discard Water Ice' })
    expect(within(form).getByLabelText('Units to discard')).toHaveFocus()
    expect(
      within(form).getByText('Discarded goods are gone for good, and nothing is paid for them.'),
    ).toBeInTheDocument()
    expect(onDiscardGoods).not.toHaveBeenCalled()
    fireEvent.click(within(form).getByRole('button', { name: 'Discard 1,200' }))

    expect(onDiscardGoods).toHaveBeenCalledExactlyOnceWith('water', 1_200)
    expect(screen.queryByRole('form')).toBeNull()
  })

  it('discards the amount the player types, and none above what the station holds', () => {
    const onDiscardGoods = vi.fn(async () => {})
    renderStorage({ onDiscardGoods })

    fireEvent.click(screen.getByRole('button', { name: 'Discard Metals' }))
    const form = screen.getByRole('form', { name: 'Discard Metals' })
    const amount = within(form).getByLabelText('Units to discard')
    fireEvent.change(amount, { target: { value: '41' } })
    expect(amount).toBeInvalid()
    expect(within(form).getByText('A whole number from 1 to 40.')).toBeInTheDocument()
    expect(within(form).getByRole('button', { name: 'Discard' })).toBeDisabled()

    fireEvent.change(amount, { target: { value: '15' } })
    fireEvent.click(within(form).getByRole('button', { name: 'Discard 15' }))
    expect(onDiscardGoods).toHaveBeenCalledExactlyOnceWith('metals', 15)
  })

  it('keeps the goods when the player does not confirm', () => {
    const onDiscardGoods = vi.fn(async () => {})
    renderStorage({ onDiscardGoods })

    fireEvent.click(screen.getByRole('button', { name: 'Discard Metals' }))
    fireEvent.click(screen.getByRole('button', { name: 'Keep' }))

    expect(screen.queryByRole('form')).toBeNull()
    expect(screen.getByRole('button', { name: 'Discard Metals' })).toHaveFocus()
    expect(onDiscardGoods).not.toHaveBeenCalled()
  })

  it('offers no discard of a resource the station has none of', () => {
    renderStorage({ inventory: [{ resourceKey: 'metals', amount: 0 }] })

    expect(screen.queryByRole('button', { name: 'Discard Metals' })).toBeNull()
  })

  it('says nothing about selling with an empty inventory', () => {
    renderStorage({ inventory: [] })

    expect(screen.getByText('No inventory available.')).toBeInTheDocument()
    expect(screen.queryByText('Build a Trade Dock to sell goods at the hubs.')).toBeNull()
  })
})
