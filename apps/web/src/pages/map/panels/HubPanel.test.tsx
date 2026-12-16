import { fireEvent, render, screen, within } from '@testing-library/react'
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom'
import { describe, expect, it } from 'vitest'
import { toMarketHub } from '../../../features/market/marketModels'
import type { MarketFeed } from '../../../features/market/useMarketFeed'
import { CatalogTestProvider } from '../../../test/fixtures/CatalogTestProvider'
import { buildMarketFeed, buildMarketSnapshot } from '../../../test/fixtures/mapPanelContext'
import { buildHub, buildPricedHubCommodity } from '../../../test/fixtures/marketResponses'
import type { MapHub } from '../../../types/app'
import { formatUnitPrice } from '../../market/marketFormat'
import { HubPanel } from './HubPanel'

/** The hub of the map that matches the first hub of `buildHubsResponse`. */
const aresDepot: MapHub = {
  id: 'ares_depot',
  name: 'Ares Freight Depot',
  operator: 'mars',
  x: 1500,
  y: 0,
}

/** Shows the address the router is at, so a test can follow a link. */
function MarketLocation() {
  const location = useLocation()
  return <p>Market page at {`${location.pathname}${location.search}`}</p>
}

function renderPanel(market: MarketFeed, hub: MapHub = aresDepot) {
  render(
    <MemoryRouter initialEntries={['/map']}>
      <CatalogTestProvider>
        <Routes>
          <Route path="/map" element={<HubPanel hub={hub} market={market} />} />
          <Route path="/market" element={<MarketLocation />} />
        </Routes>
      </CatalogTestProvider>
    </MemoryRouter>,
  )
}

describe('HubPanel', () => {
  it('shows the operator, the distance, the round trip of a freighter and the price estimates', () => {
    renderPanel(buildMarketFeed())

    expect(screen.getByText('Trading hub')).toBeInTheDocument()
    expect(screen.getByText('Ares Freight Depot')).toBeInTheDocument()
    expect(screen.getByText('Run by Mars')).toBeInTheDocument()
    expect(screen.getByText('X: 1500 | Y: 0')).toBeInTheDocument()
    expect(screen.getByText('1,500 units')).toBeInTheDocument()
    // Two legs of 5 minutes each (`leg_duration_ms` of the fixture).
    expect(screen.getByText('10m 00s')).toBeInTheDocument()

    expect(screen.getByText('Commodities, estimated prices per unit')).toBeInTheDocument()
    const water = toMarketHub(buildHub()).commodities[0]
    const waterRow = screen.getByRole('listitem', { name: 'Water Ice' })
    expect(waterRow).toHaveTextContent(
      `Hub buys at: ${formatUnitPrice(water.bidPriceCredits ?? 0)}`,
    )
    expect(waterRow).toHaveTextContent(`Hub sells at: ${formatUnitPrice(water.askPriceCredits)}`)
    expect(screen.getByRole('listitem', { name: 'Metals' })).toBeInTheDocument()
  })

  it('with a Trade Dock, links to the trip builder of the hub on the market page', () => {
    renderPanel(buildMarketFeed())

    expect(screen.queryByText(/needs a built Trade Dock/)).not.toBeInTheDocument()
    const link = screen.getByRole('link', { name: 'Plan a trip to this hub' })
    expect(link).toHaveAttribute('href', '/market?hub=ares_depot')

    fireEvent.click(link)

    expect(screen.getByText('Market page at /market?hub=ares_depot')).toBeInTheDocument()
  })

  it('without a Trade Dock, says that a trip needs one and only links to the hub on the market', () => {
    renderPanel(buildMarketFeed({ snapshot: buildMarketSnapshot({ tradeDock: null }) }))

    expect(
      screen.getByText('Your station needs a built Trade Dock to send freighters to this hub.'),
    ).toBeInTheDocument()
    expect(screen.queryByRole('link', { name: 'Plan a trip to this hub' })).not.toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'View this hub on the market' })).toHaveAttribute(
      'href',
      '/market?hub=ares_depot',
    )
    // The prices and the trip figures do not depend on the Trade Dock.
    expect(screen.getByText('10m 00s')).toBeInTheDocument()
    expect(screen.getByRole('listitem', { name: 'Water Ice' })).toHaveTextContent('Hub buys at:')
  })

  it('marks a commodity the hub does not buy and one whose stock is empty', () => {
    const hub = toMarketHub(
      buildHub({
        commodities: [
          buildPricedHubCommodity('water', 1_000, { hub_buys: false }),
          buildPricedHubCommodity('metals', 0),
        ],
      }),
    )
    renderPanel(buildMarketFeed({ snapshot: buildMarketSnapshot({ hubs: [hub] }) }))

    const water = screen.getByRole('listitem', { name: 'Water Ice' })
    expect(water).toHaveTextContent('Hub buys at: Not bought here')
    const metals = screen.getByRole('listitem', { name: 'Metals' })
    expect(metals).toHaveTextContent('Hub sells at: Stock empty: not selling')
    expect(within(metals).getByText(/Hub buys at:/)).not.toHaveTextContent('Not bought here')
  })

  it('says the trip figures are unknown for a player without a station', () => {
    const hub = toMarketHub(buildHub({ distance_units: null, leg_duration_ms: null }))
    renderPanel(buildMarketFeed({ snapshot: buildMarketSnapshot({ hubs: [hub] }) }))

    expect(
      screen.getByText('Distance and trip time: n/a (you have no station).'),
    ).toBeInTheDocument()
  })

  it('shows a loading state until the market feed has loaded', () => {
    renderPanel(buildMarketFeed({ status: 'loading', snapshot: null }))

    expect(screen.getByText('Loading the prices of this hub...')).toBeInTheDocument()
    expect(screen.getByText('Run by Mars')).toBeInTheDocument()
  })

  it('shows an error with a retry when the market feed never loaded', () => {
    const market = buildMarketFeed({ status: 'error', snapshot: null })
    renderPanel(market)

    expect(screen.getByRole('alert')).toHaveTextContent(
      'The prices of this hub could not be loaded.',
    )
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }))
    expect(market.refresh).toHaveBeenCalledTimes(1)
  })

  it('says when the prices shown are the last ones loaded', () => {
    renderPanel(buildMarketFeed({ isStale: true }))

    expect(screen.getByRole('status')).toHaveTextContent(
      'The prices could not be refreshed: these are the last prices loaded.',
    )
  })

  it('says when the market feed has no market for the hub', () => {
    renderPanel(buildMarketFeed(), { ...aresDepot, id: 'closed_hub' })

    expect(screen.getByText('This hub has no market open.')).toBeInTheDocument()
    expect(screen.queryByRole('link')).not.toBeInTheDocument()
  })
})
