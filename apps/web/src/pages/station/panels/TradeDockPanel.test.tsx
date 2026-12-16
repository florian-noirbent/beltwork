import { apiRoutes } from '@beltwork/contracts'
import { fireEvent, render, screen, within } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { describe, expect, it, vi } from 'vitest'
import { fixtureId, requestErrorResponse, routeResponse } from '../../../test/fixtures/apiResponses'
import { CatalogTestProvider } from '../../../test/fixtures/CatalogTestProvider'
import { stubMarketApi } from '../../../test/fixtures/marketApi'
import {
  buildDeliveryTrip,
  buildHubsResponse,
  buildTradeTrip,
} from '../../../test/fixtures/marketResponses'
import { buildStationPanelContext } from '../../../test/fixtures/stationRows'
import { TradeDockPanel } from './TradeDockPanel'
import type { BuildingPanelData } from './types'

const tradeDock: BuildingPanelData = {
  buildingId: 'building-9',
  buildingType: 'trade_dock',
  buildingName: 'Trade Dock',
  slotIndex: 7,
  level: 2,
  status: 'idle',
  upgradeStartedAt: null,
  upgradeFinishAt: null,
  nextLevel: null,
  factoryJob: null,
}

function renderPanel(data: BuildingPanelData = tradeDock) {
  render(
    <MemoryRouter initialEntries={['/station']}>
      <CatalogTestProvider>
        <Routes>
          <Route
            path="/station"
            element={<TradeDockPanel data={data} context={buildStationPanelContext()} />}
          />
          <Route path="/market" element={<p>Market page</p>} />
        </Routes>
      </CatalogTestProvider>
    </MemoryRouter>,
  )
}

describe('TradeDockPanel', () => {
  it('shows the freighters away, the cargo, the commission and the trips, a delivery trip included, from the API', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(Date.parse('2026-12-16T12:02:00.000Z'))
    stubMarketApi({
      listHubs: () =>
        routeResponse(
          apiRoutes.hub.listHubs,
          200,
          buildHubsResponse({
            trade_dock: {
              level: 2,
              commission_rate: 0.045,
              cargo_units: 750,
              max_active_freighters: 3,
            },
          }),
        ),
      listTrips: () =>
        routeResponse(apiRoutes.trade.listTrips, 200, {
          trips: [
            buildTradeTrip(),
            buildTradeTrip({
              id: 'aaaaaaaa-0000-4000-8000-000000000702',
              hub_id: 'tranquility_relay',
              phase: 'completed',
            }),
            buildDeliveryTrip({
              lines: [
                {
                  side: 'deliver',
                  contract_id: fixtureId(802),
                  resource_id: 'water',
                  quantity: 10,
                  total_credits: 30_000,
                },
              ],
            }),
          ],
        }),
    })
    renderPanel()

    expect(screen.getByText('Loading the freighters...')).toBeInTheDocument()
    const away = await screen.findByText('Away')
    const figures = away.closest('dl')
    if (figures === null) {
      throw new Error('the figures are a description list')
    }
    expect(figures).toHaveTextContent('Away2 of 3')
    expect(figures).toHaveTextContent('Cargo per leg750 units')
    expect(figures).toHaveTextContent('Commission on sales4.5%')

    const trips = screen.getByRole('region', { name: 'Trips' })
    expect(
      within(trips).getByRole('listitem', { name: 'Trip to Ares Freight Depot' }),
    ).toHaveTextContent('Outbound, arrives in 3m 00s')
    expect(
      within(trips).getByRole('listitem', { name: 'Trip to Tranquility Relay' }),
    ).toHaveTextContent('Home')
    const delivery = within(trips).getByRole('listitem', { name: 'Trip to Aldrin Cycler' })
    expect(delivery).toHaveTextContent('Outbound, arrives in 1h 58m')
    expect(delivery).toHaveTextContent('Delivered 10 Water Ice for 30,000 cr')
    expect(delivery).not.toHaveTextContent('commission')
  })

  it('links to the market', async () => {
    stubMarketApi()
    renderPanel()

    fireEvent.click(await screen.findByRole('link', { name: 'Open the market' }))

    expect(await screen.findByText('Market page')).toBeInTheDocument()
  })

  it('says that a Trade Dock under construction does not trade yet', async () => {
    stubMarketApi({
      listHubs: () =>
        routeResponse(apiRoutes.hub.listHubs, 200, buildHubsResponse({ trade_dock: null })),
    })
    renderPanel({ ...tradeDock, level: 0, status: 'constructing' })

    expect(
      await screen.findByText('The Trade Dock sends freighters once its construction is finished.'),
    ).toBeInTheDocument()
    expect(screen.queryByText('Away')).toBeNull()
  })

  it('shows the failure, and loads again on retry', async () => {
    let failing = true
    stubMarketApi({
      listHubs: () =>
        failing
          ? requestErrorResponse(500, { error: 'internal_error' })
          : routeResponse(apiRoutes.hub.listHubs, 200, buildHubsResponse()),
    })
    renderPanel()

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'The freighters could not be loaded.',
    )
    failing = false
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }))

    expect(await screen.findByText('Away')).toBeInTheDocument()
  })
})
