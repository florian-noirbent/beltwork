import { apiRoutes } from '@beltwork/contracts'
import { act, fireEvent, render, screen } from '@testing-library/react'
import { AreaSeries, CandlestickSeries, createChart } from 'lightweight-charts'
import { describe, expect, it, vi } from 'vitest'
import { requestErrorResponse, routeResponse } from '../../test/fixtures/apiResponses'
import { CatalogTestProvider } from '../../test/fixtures/CatalogTestProvider'
import type { ChartDouble } from '../../test/fixtures/lightweightCharts'
import { stubMarketApi } from '../../test/fixtures/marketApi'
import { buildPriceHistoryResponse } from '../../test/fixtures/marketResponses'
import { PriceChart } from './PriceChart'

/** The price history fixture in words: it opens at 100 and a sale takes it to 90. */
const SUMMARY = 'from 100.00 cr to 90.00 cr, lowest 90.00 cr, highest 100.00 cr'

function chartElement(spotPriceCredits: number, onSelectResource = vi.fn()) {
  return (
    <CatalogTestProvider>
      <PriceChart
        hubId="ares_depot"
        commodities={[{ resourceId: 'water' }, { resourceId: 'metals' }]}
        resourceId="water"
        onSelectResource={onSelectResource}
        spotPriceCredits={spotPriceCredits}
      />
    </CatalogTestProvider>
  )
}

function renderChart(spotPriceCredits = 90, onSelectResource = vi.fn()) {
  return render(chartElement(spotPriceCredits, onSelectResource))
}

/** The chart that the library was last asked for. */
function lastChart(): ChartDouble {
  return vi.mocked(createChart).mock.results.at(-1)?.value as unknown as ChartDouble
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

    rerender(chartElement(88))

    await vi.waitFor(() => expect(api.requestsTo('getPriceHistory')).toHaveLength(2))
    // The old chart stays while the new history loads, and keeps the zoom.
    expect(
      screen.getByRole('img', { name: `Spot price of Water Ice over 24h: ${SUMMARY}` }),
    ).toBeVisible()
    const series = lastChart().addSeries.mock.results[0]?.value
    await vi.waitFor(() => expect(series?.setData).toHaveBeenCalledTimes(2))
    expect(lastChart().timeScale().fitContent).toHaveBeenCalledTimes(1)
  })

  it('switches between the line and candles', async () => {
    stubMarketApi()
    renderChart()
    await screen.findByRole('img', { name: `Spot price of Water Ice over 24h: ${SUMMARY}` })

    fireEvent.click(screen.getByRole('button', { name: 'Candles' }))

    expect(screen.getByRole('button', { name: 'Candles' })).toHaveAttribute('aria-pressed', 'true')
    const { addSeries, removeSeries } = lastChart()
    expect(addSeries.mock.calls).toEqual([
      [AreaSeries, expect.anything()],
      [CandlestickSeries, expect.anything()],
    ])
    expect(removeSeries).toHaveBeenCalledTimes(1)
    expect(addSeries.mock.results[1]?.value.setData).toHaveBeenCalledWith(
      expect.arrayContaining([
        {
          time: Date.parse('2026-12-16T00:00:00.000Z') / 1000,
          open: 100,
          high: 100,
          low: 90,
          close: 90,
        },
      ]),
    )
  })

  it('writes the price the player points at', async () => {
    stubMarketApi()
    renderChart()
    await screen.findByRole('img', { name: `Spot price of Water Ice over 24h: ${SUMMARY}` })
    const [onMove] = lastChart().subscribeCrosshairMove.mock.calls[0] as unknown as [
      (event: { time?: number }) => void,
    ]

    act(() => onMove({ time: Date.parse('2026-12-15T12:00:00.000Z') / 1000 }))
    expect(screen.getByText(/: 100\.00 cr$/)).toBeInTheDocument()

    act(() => onMove({}))
    expect(screen.getByText(/^Point at the chart/)).toBeInTheDocument()
  })

  it('asks for another commodity', () => {
    stubMarketApi()
    const onSelectResource = vi.fn()
    renderChart(90, onSelectResource)

    fireEvent.click(screen.getByRole('button', { name: 'Metals' }))

    expect(onSelectResource).toHaveBeenCalledWith('metals')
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
