import { apiRoutes } from '@beltwork/contracts'
import { priceRange, quoteTrip } from '@beltwork/domain'
import { act, fireEvent, render, screen, within } from '@testing-library/react'
import { Link, MemoryRouter } from 'react-router-dom'
import { describe, expect, it, vi } from 'vitest'
import { hubStateOf } from '../features/market/tripEstimate'
import { toMarketHub } from '../features/market/marketModels'
import { MarketCacheProvider } from '../features/market/MarketCacheProvider'
import { StationContext, type StationContextValue } from '../features/station/stationContext'
import { fixtureId, requestErrorResponse, routeResponse } from '../test/fixtures/apiResponses'
import { CatalogTestProvider } from '../test/fixtures/CatalogTestProvider'
import { stubMarketApi } from '../test/fixtures/marketApi'
import {
  buildHub,
  buildHubsResponse,
  buildPricedHubCommodity,
  buildDeliveryTrip,
  buildTradeTrip,
} from '../test/fixtures/marketResponses'
import { buildStationContextValue } from '../test/fixtures/stationContext'
import { buildStationStatusRow } from '../test/fixtures/stationRows'
import { buildWalletContextValue } from '../test/fixtures/walletContext'
import { formatCredits } from '../features/wallet/creditsFormat'
import { WalletContext } from '../features/wallet/walletContext'
import { MarketPage } from './MarketPage'
import { formatUnitPrice } from './market/marketFormat'
import { expectNoAxeViolations } from '../test/axe'

const DEFAULT_TOLERANCE_PERMILLE = 20

function renderMarket(path = '/market', stationOverrides: Partial<StationContextValue> = {}) {
  const station = buildStationContextValue({
    inventory: [{ resourceKey: 'water', amount: 200 }],
    stationStatus: buildStationStatusRow(),
    ...stationOverrides,
  })
  const wallet = buildWalletContextValue()
  const { container } = render(
    <MemoryRouter initialEntries={[path]}>
      <StationContext.Provider value={station}>
        <WalletContext.Provider value={wallet}>
          <CatalogTestProvider>
            <MarketPage />
          </CatalogTestProvider>
        </WalletContext.Provider>
      </StationContext.Provider>
    </MemoryRouter>,
  )
  return { station, wallet, container }
}

async function findHubMarket(hubName: string) {
  return screen.findByRole('region', { name: `Market of ${hubName}` })
}

/** At the Ares depot. */
async function sellWater(quantity: number) {
  const market = await findHubMarket('Ares Freight Depot')
  fireEvent.click(within(market).getByRole('button', { name: 'Sell Water Ice' }))
  fireEvent.change(screen.getByRole('spinbutton', { name: 'Quantity of Water Ice' }), {
    target: { value: String(quantity) },
  })
}

async function buyWater(quantity: number) {
  const market = await findHubMarket('Ares Freight Depot')
  fireEvent.click(within(market).getByRole('button', { name: 'Buy Water Ice' }))
  fireEvent.change(screen.getByRole('spinbutton', { name: 'Quantity of Water Ice' }), {
    target: { value: String(quantity) },
  })
}

describe('MarketPage', () => {
  it('shows a loading state, then the hubs with their distance and trip time', async () => {
    stubMarketApi()
    const { container } = renderMarket()

    expect(screen.getByRole('status')).toHaveTextContent('Loading the market...')
    const hubs = await screen.findByRole('region', { name: 'Hubs' })
    await expectNoAxeViolations(container)

    expect(
      within(hubs).getByRole('button', { name: /Ares Freight Depot.*1,500 units away.*5m 00s/ }),
    ).toHaveAttribute('aria-pressed', 'true')
    expect(
      within(hubs).getByRole('button', { name: /Tranquility Relay.*Moon operator/ }),
    ).toHaveAttribute('aria-pressed', 'false')
  })

  it('shows the failure, and loads again on retry', async () => {
    let failing = true
    stubMarketApi({
      listHubs: () =>
        failing
          ? requestErrorResponse(500, { error: 'internal_error' })
          : routeResponse(apiRoutes.hub.listHubs, 200, buildHubsResponse()),
    })
    const { container } = renderMarket()

    expect(await screen.findByRole('alert')).toHaveTextContent('The market could not be loaded.')
    await expectNoAxeViolations(container)
    failing = false
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }))

    expect(await findHubMarket('Ares Freight Depot')).toBeInTheDocument()
  })

  it('says so when no hub is open', async () => {
    stubMarketApi({
      listHubs: () => routeResponse(apiRoutes.hub.listHubs, 200, buildHubsResponse({ hubs: [] })),
    })
    renderMarket()

    expect(await screen.findByText('No hub is open for trade.')).toBeInTheDocument()
  })

  it('opens the hub named in the URL', async () => {
    stubMarketApi()
    renderMarket('/market?hub=tranquility_relay')

    expect(await findHubMarket('Tranquility Relay')).toBeInTheDocument()
    expect(screen.getByRole('region', { name: 'Trip' })).toHaveTextContent(
      'Trip to Tranquility Relay',
    )
  })

  it('opens a sale from the sell shortcut at the hub that pays the most, filled with what fits', async () => {
    stubMarketApi()
    renderMarket('/market?sell=water')

    // Tranquility Relay holds less water than Ares, so it bids more for it.
    expect(await findHubMarket('Tranquility Relay')).toBeInTheDocument()
    const sale = screen.getByRole('listitem', { name: 'Sale of Water Ice' })
    // The station holds 200, a freighter carries 500 and the hub buys more than that.
    expect(within(sale).getByRole('spinbutton', { name: 'Quantity of Water Ice' })).toHaveValue(200)
  })

  it('fills the sale of a sell shortcut followed on the market page, at the same hub', async () => {
    stubMarketApi()
    render(
      <MemoryRouter initialEntries={['/market?hub=tranquility_relay']}>
        <StationContext.Provider
          value={buildStationContextValue({
            inventory: [{ resourceKey: 'water', amount: 200 }],
            stationStatus: buildStationStatusRow(),
          })}
        >
          <WalletContext.Provider value={buildWalletContextValue()}>
            <CatalogTestProvider>
              <Link to="/market?sell=water">Sell Water Ice</Link>
              <MarketPage />
            </CatalogTestProvider>
          </WalletContext.Provider>
        </StationContext.Provider>
      </MemoryRouter>,
    )
    await findHubMarket('Tranquility Relay')
    expect(screen.queryByRole('listitem', { name: 'Sale of Water Ice' })).not.toBeInTheDocument()

    fireEvent.click(screen.getByRole('link', { name: 'Sell Water Ice' }))

    expect(await findHubMarket('Tranquility Relay')).toBeInTheDocument()
    expect(screen.getByRole('spinbutton', { name: 'Quantity of Water Ice' })).toHaveValue(200)
  })

  it('waits for the station inventory before it fills the sale of the sell shortcut', async () => {
    stubMarketApi()
    const view = (station: StationContextValue) => (
      <MemoryRouter initialEntries={['/market?sell=water']}>
        <StationContext.Provider value={station}>
          <WalletContext.Provider value={buildWalletContextValue()}>
            <CatalogTestProvider>
              <MarketPage />
            </CatalogTestProvider>
          </WalletContext.Provider>
        </StationContext.Provider>
      </MemoryRouter>
    )
    // A direct load of the address: the market answers before the first station snapshot.
    const { rerender } = render(
      view(buildStationContextValue({ inventory: [], stationStatus: null })),
    )
    await act(async () => {
      await Promise.resolve()
    })
    expect(screen.getByText('Loading the market...')).toBeInTheDocument()

    rerender(
      view(
        buildStationContextValue({
          inventory: [{ resourceKey: 'water', amount: 200 }],
          stationStatus: buildStationStatusRow(),
        }),
      ),
    )

    expect(await findHubMarket('Tranquility Relay')).toBeInTheDocument()
    expect(screen.getByRole('spinbutton', { name: 'Quantity of Water Ice' })).toHaveValue(200)
  })

  it('fills the sale of the sell shortcut from new prices, not from those of the last visit', async () => {
    let hubs = buildHubsResponse({ trade_dock: null })
    stubMarketApi({ listHubs: () => routeResponse(apiRoutes.hub.listHubs, 200, hubs) })
    const view = (path: string | null) => (
      <MarketCacheProvider>
        {path === null ? null : (
          <MemoryRouter key={path} initialEntries={[path]}>
            <StationContext.Provider
              value={buildStationContextValue({
                inventory: [{ resourceKey: 'water', amount: 200 }],
                stationStatus: buildStationStatusRow(),
              })}
            >
              <WalletContext.Provider value={buildWalletContextValue()}>
                <CatalogTestProvider>
                  <MarketPage />
                </CatalogTestProvider>
              </WalletContext.Provider>
            </StationContext.Provider>
          </MemoryRouter>
        )}
      </MarketCacheProvider>
    )
    const { rerender } = render(view('/market'))
    await findHubMarket('Ares Freight Depot')
    await vi.waitFor(() => expect(screen.queryByText('Loading the trips...')).toBeNull())

    // The Trade Dock is finished between the two visits.
    hubs = buildHubsResponse()
    rerender(view('/market?sell=water'))

    expect(screen.getByText('Loading the market...')).toBeInTheDocument()
    expect(await findHubMarket('Tranquility Relay')).toBeInTheDocument()
    expect(screen.getByRole('spinbutton', { name: 'Quantity of Water Ice' })).toHaveValue(200)
  })

  it('keeps the hub of the sell shortcut when the reload of a new trip moves the highest bid', async () => {
    let relayWaterStock = 500
    const api = stubMarketApi({
      listHubs: () =>
        routeResponse(
          apiRoutes.hub.listHubs,
          200,
          buildHubsResponse({
            hubs: [
              buildHub(),
              buildHub({
                id: 'tranquility_relay',
                name: 'Tranquility Relay',
                commodities: [buildPricedHubCommodity('water', relayWaterStock)],
              }),
            ],
          }),
        ),
    })
    renderMarket('/market?sell=water')
    expect(await findHubMarket('Tranquility Relay')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Review trip' }))
    fireEvent.click(await screen.findByRole('button', { name: 'Confirm trip' }))
    await screen.findByRole('region', { name: 'Trip sent' })

    // The relay now holds more water than Ares, so Ares bids more.
    relayWaterStock = 1_500
    fireEvent.click(screen.getByRole('button', { name: 'New trip' }))

    await vi.waitFor(() => expect(api.requestsTo('listHubs')).toHaveLength(2))
    expect(await findHubMarket('Tranquility Relay')).toBeInTheDocument()
  })

  it('opens the sale at the hub named in the URL, with no line for a commodity the hub does not trade', async () => {
    stubMarketApi()
    renderMarket('/market?sell=metals&hub=tranquility_relay')

    expect(await findHubMarket('Tranquility Relay')).toBeInTheDocument()
    expect(screen.queryByRole('listitem', { name: 'Sale of Metals' })).toBeNull()
    expect(screen.getByRole('region', { name: 'Trip' })).toHaveTextContent(
      'Tranquility Relay does not buy Metals now. Choose another hub to sell it.',
    )
  })

  it('opens the first hub and says so when no hub buys the resource of the sell shortcut', async () => {
    stubMarketApi()
    renderMarket('/market?sell=conductors')

    expect(await findHubMarket('Ares Freight Depot')).toBeInTheDocument()
    expect(screen.queryByRole('listitem', { name: 'Sale of Conductors' })).toBeNull()
    const statuses = screen.getAllByRole('status').map((status) => status.textContent)
    expect(statuses).toContainEqual(
      expect.stringContaining('Ares Freight Depot does not buy Conductors now.'),
    )
  })

  it('opens no sale from the sell shortcut without a Trade Dock', async () => {
    stubMarketApi({
      listHubs: () =>
        routeResponse(apiRoutes.hub.listHubs, 200, buildHubsResponse({ trade_dock: null })),
    })
    renderMarket('/market?sell=water')

    expect(await findHubMarket('Tranquility Relay')).toBeInTheDocument()
    expect(screen.queryByRole('listitem', { name: 'Sale of Water Ice' })).toBeNull()
    expect(screen.getByRole('region', { name: 'Trip' })).toHaveTextContent(
      'Build a Trade Dock on your station',
    )
  })

  it('labels prices as estimates and shows the price range of the API', async () => {
    stubMarketApi()
    renderMarket()

    const market = await findHubMarket('Ares Freight Depot')
    const water = within(market).getByRole('row', { name: 'Water Ice' })
    const range = priceRange({
      targetStock: 1_000,
      maxStock: 2_000,
      basePrice: 100,
      elasticity: 1,
      spread: 0.1,
    })

    expect(within(market).getByRole('columnheader', { name: 'Hub buys at (est.)' })).toBeVisible()
    expect(market).toHaveTextContent('Prices are estimates per unit')
    expect(water).toHaveTextContent(
      `${formatUnitPrice(range.lowestBid)} to ${formatUnitPrice(range.highestAsk)}`,
    )
    expect(water).toHaveTextContent('1,000 / 1,000')
  })

  it('shows the price chart of the row the player selects, but not from its actions', async () => {
    const scrollIntoView = vi.fn()
    // jsdom has none.
    HTMLElement.prototype.scrollIntoView = scrollIntoView
    stubMarketApi({
      listHubs: () =>
        routeResponse(
          apiRoutes.hub.listHubs,
          200,
          buildHubsResponse({
            hubs: [
              buildHub({
                commodities: [
                  buildPricedHubCommodity('water', 5_000),
                  buildPricedHubCommodity('metals', 5_000),
                ],
              }),
            ],
          }),
        ),
    })
    renderMarket()
    const market = await findHubMarket('Ares Freight Depot')
    const water = within(market).getByRole('button', { name: 'Water Ice' })
    const metals = within(market).getByRole('button', { name: 'Metals' })
    expect(within(market).getByRole('region', { name: 'Price chart of Water Ice' })).toBeVisible()
    expect(water).toHaveAttribute('aria-pressed', 'true')

    // A click on any cell of the row.
    fireEvent.click(
      within(within(market).getByRole('row', { name: 'Metals' })).getAllByRole('cell')[0],
    )
    expect(within(market).getByRole('region', { name: 'Price chart of Metals' })).toBeVisible()
    // The chart can be off screen.
    expect(scrollIntoView).toHaveBeenCalledTimes(1)
    expect(metals).toHaveAttribute('aria-pressed', 'true')
    expect(water).toHaveAttribute('aria-pressed', 'false')

    fireEvent.click(within(market).getByRole('button', { name: 'Sell Water Ice' }))
    expect(within(market).getByRole('region', { name: 'Price chart of Metals' })).toBeVisible()
    expect(scrollIntoView).toHaveBeenCalledTimes(1)

    fireEvent.click(water)
    expect(within(market).getByRole('region', { name: 'Price chart of Water Ice' })).toBeVisible()
  })

  it('marks a commodity whose stock is full as not bought and one whose stock is empty as not sold', async () => {
    stubMarketApi({
      listHubs: () =>
        routeResponse(
          apiRoutes.hub.listHubs,
          200,
          buildHubsResponse({
            hubs: [
              buildHub({
                commodities: [
                  buildPricedHubCommodity('water', 2_000),
                  buildPricedHubCommodity('metals', 0),
                ],
              }),
            ],
          }),
        ),
    })
    renderMarket()

    const market = await findHubMarket('Ares Freight Depot')
    const water = within(market).getByRole('row', { name: 'Water Ice' })
    const metals = within(market).getByRole('row', { name: 'Metals' })

    expect(water).toHaveTextContent('Stock full: not buying')
    expect(within(water).getByRole('button', { name: 'Sell Water Ice' })).toBeDisabled()
    expect(within(water).getByRole('button', { name: 'Buy Water Ice' })).toBeEnabled()
    expect(metals).toHaveTextContent('Stock empty: not selling')
    expect(within(metals).getByRole('button', { name: 'Buy Metals' })).toBeDisabled()
  })

  it('asks for a Trade Dock before it lets the player build a trip', async () => {
    stubMarketApi({
      listHubs: () =>
        routeResponse(apiRoutes.hub.listHubs, 200, buildHubsResponse({ trade_dock: null })),
    })
    renderMarket()

    const market = await findHubMarket('Ares Freight Depot')
    expect(within(market).queryByRole('button', { name: 'Sell Water Ice' })).toBeNull()
    expect(screen.getByRole('region', { name: 'Trip' })).toHaveTextContent(
      'Build a Trade Dock on your station',
    )
  })

  it('estimates a line in the browser with the domain pricing, with its limit and cargo', async () => {
    stubMarketApi()
    const { container } = renderMarket()

    await sellWater(120)
    await expectNoAxeViolations(container)

    const quote = quoteTrip(
      hubStateOf(toMarketHub(buildHub())),
      [{ resourceId: 'water', side: 'sale', quantity: 120 }],
      0.05,
    )
    if (!quote.ok) {
      throw new Error('the fixture sale must fit')
    }
    const [line] = quote.quote.lines
    const sale = screen.getByRole('listitem', { name: 'Sale of Water Ice' })
    expect(sale).toHaveTextContent(`Estimate: ${formatCredits(line?.totalCredits ?? 0)}`)
    expect(sale).toHaveTextContent(`commission ${formatCredits(line?.commissionCredits ?? 0)}`)
    expect(sale).toHaveTextContent(
      `Limit: ${formatCredits(Math.floor(((line?.totalCredits ?? 0) * (1000 - DEFAULT_TOLERANCE_PERMILLE)) / 1000))}`,
    )
    expect(sale).toHaveTextContent('Your station holds 200.')
    expect(screen.getByRole('progressbar', { name: 'Outbound cargo' })).toHaveAttribute(
      'aria-valuenow',
      '24',
    )
    expect(screen.getByRole('region', { name: 'Trip' })).toHaveTextContent('in 5m 00s')
  })

  it('sends each line with its quote adjusted by the tolerance, then shows the final prices', async () => {
    const api = stubMarketApi()
    const { station, wallet } = renderMarket()

    await sellWater(10)
    fireEvent.change(screen.getByRole('spinbutton', { name: 'Price tolerance (%)' }), {
      target: { value: '1.5' },
    })
    fireEvent.click(screen.getByRole('button', { name: 'Review trip' }))

    const confirm = await screen.findByRole('region', { name: 'Confirm trip' })
    expect(api.requestsTo('createQuote')[0]?.body).toEqual({
      lines: [{ resource_id: 'water', side: 'sale', quantity: 10 }],
    })
    expect(confirm).toHaveTextContent('Estimated prices: they become final only when')
    // The quote fixture prices the sale at 945: 945 * 985 / 1000 = 930.825.
    expect(within(confirm).getByRole('row', { name: 'Quote of Water Ice' })).toHaveTextContent(
      'at least 930 cr',
    )

    fireEvent.click(within(confirm).getByRole('button', { name: 'Confirm trip' }))

    expect(await screen.findByRole('region', { name: 'Trip sent' })).toHaveTextContent(
      'Sold 10 Water Ice for 945 cr (commission 48 cr)',
    )
    const [commit] = api.requestsTo('commitTrip')
    expect(commit?.body).toEqual({
      hub_id: 'ares_depot',
      lines: [{ resource_id: 'water', side: 'sale', quantity: 10, limit_total_credits: 930 }],
    })
    expect(commit?.headers.get('idempotency-key')).toMatch(/^[0-9a-f]{32}$/)
    expect(station.refreshStationSnapshot).toHaveBeenCalled()
    // The shell header shows the balances after the commit.
    expect(wallet.refresh).toHaveBeenCalled()
    // The market keeps the prices it opened with until the player starts a new trip.
    expect(api.requestsTo('listHubs')).toHaveLength(1)

    fireEvent.click(screen.getByRole('button', { name: 'New trip' }))
    await vi.waitFor(() => expect(api.requestsTo('listHubs')).toHaveLength(2))
    expect(await screen.findByRole('region', { name: 'Trip builder' })).toBeInTheDocument()
  })

  it('shows the new quote on price_moved and asks again, with new limits', async () => {
    let commits = 0
    const api = stubMarketApi({
      commitTrip: () => {
        commits += 1
        return commits === 1
          ? routeResponse(apiRoutes.trade.commitTrip, 409, {
              error: 'price_moved',
              details: [
                {
                  message: 'water: the price moved',
                  path: ['lines', 0],
                  resource_id: 'water',
                  side: 'sale',
                  quantity: 10,
                  total_credits: 900,
                  commission_credits: 45,
                  limit_total_credits: 926,
                  moved: true,
                },
              ],
            })
          : routeResponse(apiRoutes.trade.commitTrip, 200, {
              trip: buildTradeTrip(),
              wallet: { balance_credits: 5_000, in_transit_credits: 855 },
            })
      },
    })
    renderMarket()

    await sellWater(10)
    fireEvent.click(screen.getByRole('button', { name: 'Review trip' }))
    fireEvent.click(await screen.findByRole('button', { name: 'Confirm trip' }))

    expect(await screen.findByRole('alert')).toHaveTextContent('Prices moved since your estimate')
    const confirm = screen.getByRole('region', { name: 'Confirm trip' })
    // 900 * 980 / 1000 = 882.
    expect(within(confirm).getByRole('row', { name: 'Quote of Water Ice' })).toHaveTextContent(
      '900 cr45 crat least 882 cr',
    )

    fireEvent.click(within(confirm).getByRole('button', { name: 'Confirm trip' }))
    expect(await screen.findByRole('region', { name: 'Trip sent' })).toBeInTheDocument()

    const [first, second] = api.requestsTo('commitTrip')
    expect(first?.body).toMatchObject({ lines: [{ limit_total_credits: 926 }] })
    expect(second?.body).toMatchObject({ lines: [{ limit_total_credits: 882 }] })
    expect(second?.headers.get('idempotency-key')).not.toBe(first?.headers.get('idempotency-key'))
  })

  it('offers the largest quantity that fits on hub_stock_limit', async () => {
    stubMarketApi({
      createQuote: () =>
        routeResponse(apiRoutes.hub.createQuote, 409, {
          error: 'hub_stock_limit',
          details: [
            {
              message: 'water: the hub can take at most 4',
              path: ['lines', 0],
              resource_id: 'water',
              side: 'sale',
              quantity: 10,
              max_quantity: 4,
            },
          ],
        }),
    })
    renderMarket()

    await sellWater(10)
    fireEvent.click(screen.getByRole('button', { name: 'Review trip' }))

    const sale = await screen.findByRole('listitem', { name: 'Sale of Water Ice' })
    expect(await within(sale).findByRole('alert')).toHaveTextContent(
      'The hub can take at most 4 now.',
    )
    expect(screen.getByRole('button', { name: 'Review trip' })).toBeDisabled()

    fireEvent.click(within(sale).getByRole('button', { name: 'Use 4' }))

    expect(screen.getByRole('spinbutton', { name: 'Quantity of Water Ice' })).toHaveValue(4)
    expect(within(sale).queryByRole('alert')).toBeNull()
    expect(screen.getByRole('button', { name: 'Review trip' })).toBeEnabled()
  })

  it('offers the largest quantity that fits on hub_stock_limit of the commit', async () => {
    stubMarketApi({
      commitTrip: () =>
        routeResponse(apiRoutes.trade.commitTrip, 409, {
          error: 'hub_stock_limit',
          details: [
            {
              message: 'water: at most 3 fit',
              path: ['lines', 0],
              resource_id: 'water',
              side: 'sale',
              quantity: 10,
              max_quantity: 3,
            },
          ],
        }),
    })
    renderMarket()

    await sellWater(10)
    fireEvent.click(screen.getByRole('button', { name: 'Review trip' }))
    fireEvent.click(await screen.findByRole('button', { name: 'Confirm trip' }))

    const sale = await screen.findByRole('listitem', { name: 'Sale of Water Ice' })
    expect(await within(sale).findByRole('alert')).toHaveTextContent(
      'The hub can take at most 3 now.',
    )
    expect(within(sale).getByRole('button', { name: 'Use 3' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Review trip' })).toBeDisabled()
  })

  it('says that the hub takes none on hub_stock_limit of the quote, and offers no quantity', async () => {
    stubMarketApi({
      createQuote: () =>
        routeResponse(apiRoutes.hub.createQuote, 409, {
          error: 'hub_stock_limit',
          details: [
            {
              message: 'water: the hub has none',
              path: ['lines', 0],
              resource_id: 'water',
              side: 'purchase',
              quantity: 10,
              max_quantity: 0,
            },
          ],
        }),
    })
    renderMarket()

    await buyWater(10)
    fireEvent.click(screen.getByRole('button', { name: 'Review trip' }))

    const bought = await screen.findByRole('listitem', { name: 'Purchase of Water Ice' })
    expect(await within(bought).findByRole('alert')).toHaveTextContent('The hub takes none now.')
    expect(within(bought).queryByRole('button', { name: /^Use/ })).toBeNull()
    expect(screen.getByRole('button', { name: 'Review trip' })).toBeDisabled()
  })

  it('shows the largest quantity that fits from the estimate, before any request', async () => {
    const api = stubMarketApi()
    renderMarket()

    await sellWater(1_500)

    const sale = screen.getByRole('listitem', { name: 'Sale of Water Ice' })
    expect(within(sale).getByRole('alert')).toHaveTextContent('The hub can take at most 1,000 now.')
    expect(screen.getByRole('button', { name: 'Review trip' })).toBeDisabled()
    expect(api.requestsTo('createQuote')).toEqual([])
  })

  it('shows the message of another refusal and stays on the confirmation', async () => {
    stubMarketApi({
      commitTrip: () =>
        routeResponse(apiRoutes.trade.commitTrip, 409, { error: 'insufficient_inventory' }),
    })
    renderMarket()

    await sellWater(10)
    fireEvent.click(screen.getByRole('button', { name: 'Review trip' }))
    fireEvent.click(await screen.findByRole('button', { name: 'Confirm trip' }))

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Your station does not hold the goods of this trip.',
    )
    expect(screen.getByRole('region', { name: 'Confirm trip' })).toBeInTheDocument()
  })

  it('lists the trips with a countdown, and keeps the builder closed while every freighter is away', async () => {
    const now = Date.now()
    stubMarketApi({
      listTrips: () =>
        routeResponse(apiRoutes.trade.listTrips, 200, {
          trips: [
            buildTradeTrip({
              launched_at: new Date(now - 60_000).toISOString(),
              arrive_at: new Date(now + 125_000).toISOString(),
              return_at: new Date(now + 425_000).toISOString(),
            }),
          ],
        }),
    })
    renderMarket()

    const trip = await screen.findByRole('listitem', { name: 'Trip to Ares Freight Depot' })
    expect(trip).toHaveTextContent(/Outbound, arrives in 2m 0[45]s/)
    expect(trip).toHaveTextContent('Sold 10 Water Ice for 945 cr')

    await sellWater(10)
    expect(screen.getByRole('region', { name: 'Trip' })).toHaveTextContent(
      'Every freighter is away.',
    )
    expect(screen.getByRole('button', { name: 'Review trip' })).toBeDisabled()
  })

  it('lists a delivery trip to the Aldrin Cycler with its delivered goods', async () => {
    stubMarketApi({
      listTrips: () =>
        routeResponse(apiRoutes.trade.listTrips, 200, {
          trips: [
            buildDeliveryTrip({
              phase: 'completed',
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
    renderMarket()

    const trip = await screen.findByRole('listitem', { name: 'Trip to Aldrin Cycler' })
    expect(trip).toHaveTextContent('Home')
    expect(trip).toHaveTextContent('Delivered 10 Water Ice for 30,000 cr')
    expect(trip).not.toHaveTextContent('commission')
  })
})
