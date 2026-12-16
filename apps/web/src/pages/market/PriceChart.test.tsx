import { apiRoutes } from '@beltwork/contracts'
import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { requestErrorResponse, routeResponse } from '../../test/fixtures/apiResponses'
import { CatalogTestProvider } from '../../test/fixtures/CatalogTestProvider'
import { stubMarketApi } from '../../test/fixtures/marketApi'
import { buildPriceHistoryResponse } from '../../test/fixtures/marketResponses'
import { PriceChart } from './PriceChart'

/** The price history fixture in words: it opens at 100 and a sale takes it to 90. */
const SUMMARY = 'from 100.00 cr to 90.00 cr, lowest 90.00 cr, highest 100.00 cr'

function renderChart(spotPriceCredits = 90) {
  return render(
    <CatalogTestProvider>
      <PriceChart hubId="ares_depot" resourceId="water" spotPriceCredits={spotPriceCredits} />
    </CatalogTestProvider>,
  )
}

describe('PriceChart', () => {
  it('loads the 24-hour history, then the range the player picks', async () => {
    const api = stubMarketApi()
    renderChart()

    expect(screen.getByText('Loading prices...')).toBeInTheDocument()
    expect(
      await screen.findByRole('img', { name: `Spot price of Water Ice over 24h: ${SUMMARY}` }),
    ).toBeVisible()
    fireEvent.click(screen.getByRole('button', { name: '7d' }))

    expect(
      await screen.findByRole('img', { name: `Spot price of Water Ice over 7d: ${SUMMARY}` }),
    ).toBeVisible()
    expect(
      api
        .requestsTo('getPriceHistory')
        .map((request) => [request.url.pathname, request.url.searchParams.get('range')]),
    ).toEqual([
      ['/v1/hubs/ares_depot/commodities/water/history', '24h'],
      ['/v1/hubs/ares_depot/commodities/water/history', '7d'],
    ])
  })

  it('loads the history again when the spot price moves', async () => {
    const api = stubMarketApi()
    const { rerender } = renderChart(90)
    await screen.findByRole('img', { name: `Spot price of Water Ice over 24h: ${SUMMARY}` })

    rerender(
      <CatalogTestProvider>
        <PriceChart hubId="ares_depot" resourceId="water" spotPriceCredits={88} />
      </CatalogTestProvider>,
    )

    await screen.findByText('Loading prices...')
    await screen.findByRole('img', { name: `Spot price of Water Ice over 24h: ${SUMMARY}` })
    expect(api.requestsTo('getPriceHistory')).toHaveLength(2)
  })

  it('shows the failure and loads again on retry', async () => {
    let failing = true
    stubMarketApi({
      getPriceHistory: () =>
        failing
          ? requestErrorResponse(500, { error: 'internal_error' })
          : routeResponse(apiRoutes.hub.getPriceHistory, 200, buildPriceHistoryResponse()),
    })
    renderChart()

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'The price history could not be loaded.',
    )
    failing = false
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }))

    expect(
      await screen.findByRole('img', { name: `Spot price of Water Ice over 24h: ${SUMMARY}` }),
    ).toBeVisible()
  })
})
