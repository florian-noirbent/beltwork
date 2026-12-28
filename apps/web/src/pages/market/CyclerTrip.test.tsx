import { apiRoutes } from '@beltwork/contracts'
import { fireEvent, render, screen, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { describe, expect, it, vi } from 'vitest'
import { StationContext } from '../../features/station/stationContext'
import { WalletContext } from '../../features/wallet/walletContext'
import { routeResponse } from '../../test/fixtures/apiResponses'
import { CatalogTestProvider } from '../../test/fixtures/CatalogTestProvider'
import {
  FIXTURE_WEDNESDAY_NOON,
  MARS_CONTRACT_ID,
  buildContractsResponse,
  fixtureLastDeliveryAt,
} from '../../test/fixtures/contractResponses'
import { stubMarketApi } from '../../test/fixtures/marketApi'
import { buildDeliveryTrip } from '../../test/fixtures/marketResponses'
import { buildStationContextValue } from '../../test/fixtures/stationContext'
import { buildBuildingRow, buildStationStatusRow } from '../../test/fixtures/stationRows'
import { buildWalletContextValue } from '../../test/fixtures/walletContext'
import { MarketPage } from '../MarketPage'

const CYCLER_PATH = `/market?destination=cycler&contract=${MARS_CONTRACT_ID}`

function renderMarket(path = CYCLER_PATH, tradeDockLevel = 5) {
  const station = buildStationContextValue({
    inventory: [
      { resourceKey: 'metal_plates', amount: 300 },
      { resourceKey: 'water', amount: 200 },
    ],
    stationStatus: buildStationStatusRow(),
    buildings: [buildBuildingRow({ building_type: 'trade_dock', level: tradeDockLevel })],
  })
  render(
    <MemoryRouter initialEntries={[path]}>
      <StationContext.Provider value={station}>
        <WalletContext.Provider value={buildWalletContextValue()}>
          <CatalogTestProvider>
            <MarketPage />
          </CatalogTestProvider>
        </WalletContext.Provider>
      </StationContext.Provider>
    </MemoryRouter>,
  )
  return { station }
}

/** Fakes the clock only, so that the page's requests and Testing Library's waits run. */
function setClock(atMs: number) {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(atMs)
}

const PLATES_LINE = 'Delivery of Metal Plates for Ares Freight Depot'
const PLATES_QUANTITY = 'Quantity of Metal Plates for Ares Freight Depot'

async function fillPlates(quantity: number) {
  const line = await screen.findByRole('listitem', { name: PLATES_LINE })
  fireEvent.change(within(line).getByRole('spinbutton', { name: PLATES_QUANTITY }), {
    target: { value: String(quantity) },
  })
  return line
}

describe('MarketPage, trip to the Aldrin Cycler', () => {
  it('opens with a delivery line for the contract of the link, and no trade line', async () => {
    setClock(FIXTURE_WEDNESDAY_NOON)
    stubMarketApi()
    renderMarket()

    const trip = await screen.findByRole('region', { name: 'Trip' })
    expect(trip).toHaveTextContent('Trip to the Aldrin Cycler')
    expect(await within(trip).findByRole('listitem', { name: PLATES_LINE })).toBeInTheDocument()
    // Contracts of both issuers can be added; no sale or purchase can.
    expect(within(trip).getByRole('button', { name: 'Deliver Metal Plates' })).toBeDisabled()
    expect(within(trip).getByRole('button', { name: 'Deliver Coolant Cells' })).toBeEnabled()
    expect(within(trip).queryByRole('combobox')).not.toBeInTheDocument()
    expect(screen.queryByRole('region', { name: /^Market of / })).not.toBeInTheDocument()
    for (const hub of within(screen.getByRole('region', { name: 'Hubs' })).getAllByRole('button')) {
      expect(hub).toHaveAttribute('aria-pressed', 'false')
    }
  })

  it('shows the fixed reward and the balance it leaves, and sends the delivery in one step', async () => {
    setClock(FIXTURE_WEDNESDAY_NOON)
    const api = stubMarketApi({
      commitTrip: () =>
        routeResponse(apiRoutes.trade.commitTrip, 200, {
          trip: buildDeliveryTrip(),
          wallet: { balance_credits: 5_000, in_transit_credits: 30_000 },
        }),
    })
    renderMarket()
    await fillPlates(10)

    const builder = screen.getByRole('form', { name: 'Delivery builder' })
    expect(builder).toHaveTextContent('Trip income30,000 crBalance on arrival35,000 cr')
    expect(builder).toHaveTextContent('Meets the cycler in')
    expect(within(builder).getByRole('progressbar', { name: 'Cargo' })).toHaveAttribute(
      'aria-valuenow',
      '2',
    )

    fireEvent.click(within(builder).getByRole('button', { name: 'Send delivery' }))
    expect(
      await screen.findByText(/^Delivery sent: it counts for the contracts now\./),
    ).toBeInTheDocument()
    const commit = api.requestsTo('commitTrip')[0]
    expect(commit?.body).toEqual({
      destination: 'cycler',
      lines: [{ side: 'deliver', contract_id: MARS_CONTRACT_ID, quantity: 10 }],
    })
    expect(commit?.headers.get('idempotency-key')).toEqual(expect.any(String))

    // The contracts and the market load at the opening and after the delivery.
    await vi.waitFor(() => expect(api.requestsTo('listContracts')).toHaveLength(2))
    expect(api.requestsTo('listTrips')).toHaveLength(2)
  })

  it('offers the largest quantity that fits on contract_demand_limit', async () => {
    setClock(FIXTURE_WEDNESDAY_NOON)
    stubMarketApi({
      commitTrip: () =>
        routeResponse(apiRoutes.trade.commitTrip, 409, {
          error: 'contract_demand_limit',
          details: [
            {
              message: 'the contract can take 4 more units',
              path: ['lines', 0],
              contract_id: MARS_CONTRACT_ID,
              quantity: 10,
              max_quantity: 4,
            },
          ],
        }),
    })
    renderMarket()
    await fillPlates(10)
    fireEvent.click(screen.getByRole('button', { name: 'Send delivery' }))

    const line = await screen.findByRole('listitem', { name: PLATES_LINE })
    expect(await within(line).findByRole('alert')).toHaveTextContent(
      'The contract can take at most 4 more.',
    )
    fireEvent.click(within(line).getByRole('button', { name: 'Use 4' }))
    expect(within(line).getByRole('spinbutton', { name: PLATES_QUANTITY })).toHaveValue(4)
    expect(within(line).queryByRole('alert')).not.toBeInTheDocument()
  })

  it('says that the cycler leaves before the freighter can reach it on cycler_out_of_reach', async () => {
    setClock(FIXTURE_WEDNESDAY_NOON)
    stubMarketApi({
      commitTrip: () =>
        routeResponse(apiRoutes.trade.commitTrip, 409, {
          error: 'cycler_out_of_reach',
          details: [
            {
              message: 'too late',
              last_delivery_at: '2027-01-06T11:00:00.000Z',
              closes_at: '2027-01-11T00:00:00.000Z',
            },
          ],
        }),
    })
    renderMarket()
    await fillPlates(10)
    fireEvent.click(screen.getByRole('button', { name: 'Send delivery' }))

    const builder = await screen.findByRole('form', { name: 'Delivery builder' })
    expect(
      await within(builder).findByText(/The cycler leaves the map before a freighter/),
    ).toBeVisible()
    expect(within(builder).getByRole('button', { name: 'Send delivery' })).toBeDisabled()
  })

  it("offers no delivery after the station's last instant", async () => {
    setClock(fixtureLastDeliveryAt() + 1)
    stubMarketApi()
    renderMarket()
    await fillPlates(10)

    const builder = screen.getByRole('form', { name: 'Delivery builder' })
    expect(builder).toHaveTextContent(
      'The cycler leaves the map before a freighter that leaves now can reach it.',
    )
    expect(within(builder).getByRole('button', { name: 'Send delivery' })).toBeDisabled()
  })

  it('names the level that opens contracts and offers no delivery below the gate', async () => {
    setClock(FIXTURE_WEDNESDAY_NOON)
    stubMarketApi({
      listContracts: () =>
        routeResponse(
          apiRoutes.contract.listContracts,
          200,
          buildContractsResponse({
            delivery_gate: {
              min_trade_dock_level: 5,
              trade_dock_level: 4,
              station_may_deliver: false,
            },
          }),
        ),
    })
    renderMarket(CYCLER_PATH, 4)

    expect(
      await screen.findByText(/Contracts open with a Trade Dock at level 5\. Yours is at level 4/),
    ).toBeInTheDocument()
    expect(screen.queryByRole('form', { name: 'Delivery builder' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /^Deliver / })).not.toBeInTheDocument()
  })

  it('leaves the cycler for a hub chosen in the list, whose trip builder offers no delivery line', async () => {
    setClock(FIXTURE_WEDNESDAY_NOON)
    const api = stubMarketApi()
    renderMarket()
    await screen.findByRole('listitem', { name: PLATES_LINE })

    fireEvent.click(
      within(screen.getByRole('region', { name: 'Hubs' })).getByRole('button', {
        name: /Ares Freight Depot/,
      }),
    )

    const market = await screen.findByRole('region', { name: 'Market of Ares Freight Depot' })
    expect(market).toBeInTheDocument()
    expect(screen.queryByRole('listitem', { name: PLATES_LINE })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /^Deliver / })).not.toBeInTheDocument()
    expect(api.requestsTo('commitTrip')).toHaveLength(0)
  })
})
