import {
  HUB_PRICE_HISTORY_RANGE_VALUES,
  type HubPriceHistoryRange,
  type HubPriceHistoryResponse,
} from '@beltwork/contracts'
import { useEffect, useRef, useState } from 'react'
import { useCatalog } from '../../features/catalog/useCatalog'
import { fetchPriceHistory } from '../../features/market/api'
import { chartPointsOf, chartSummary, drawPriceChart, type ChartSize } from './priceChartCanvas'

type PriceChartProps = {
  hubId: string
  resourceId: string
  /**
   * Changes when the market feed shows a new spot price for the commodity, so that the chart loads
   * its history again: a price moves only at a trade.
   */
  spotPriceCredits: number
}

/** Size of the canvas, in canvas pixels; CSS scales it to the width of the page. */
const CHART_SIZE: ChartSize = { width: 640, height: 200 }

/** What the chart shows: a history being loaded, the one loaded, or a failure. */
type ChartState =
  | { status: 'loading' }
  | { status: 'ready'; history: HubPriceHistoryResponse }
  | { status: 'error' }

/**
 * The spot price of one hub commodity over 24 hours, 7 days or 30 days, drawn on a canvas from
 * `GET /v1/hubs/:hubId/commodities/:resource/history`. The canvas is an image whose accessible name
 * says the same in words (`chartSummary`).
 */
export function PriceChart({ hubId, resourceId, spotPriceCredits }: PriceChartProps) {
  const { resources } = useCatalog()
  const [range, setRange] = useState<HubPriceHistoryRange>('24h')
  const [chart, setChart] = useState<{ key: string; state: ChartState } | null>(null)
  const [retryRevision, setRetryRevision] = useState(0)
  const canvasRef = useRef<HTMLCanvasElement | null>(null)
  const key = JSON.stringify([hubId, resourceId, range, spotPriceCredits, retryRevision])
  // A chart of another commodity, range or price is still loading.
  const state: ChartState = chart?.key === key ? chart.state : { status: 'loading' }

  useEffect(() => {
    let isCurrent = true
    fetchPriceHistory(hubId, resourceId, range).then(
      (history) => {
        if (isCurrent) {
          setChart({ key, state: { status: 'ready', history } })
        }
      },
      () => {
        if (isCurrent) {
          setChart({ key, state: { status: 'error' } })
        }
      },
    )
    return () => {
      isCurrent = false
    }
  }, [hubId, resourceId, range, key])

  useEffect(() => {
    const context = canvasRef.current?.getContext('2d')
    if (chart?.key !== key || chart.state.status !== 'ready' || !context) {
      return
    }
    drawPriceChart(context, CHART_SIZE, chartPointsOf(chart.state.history))
  }, [chart, key])

  const name = resources.name(resourceId)
  // The canvas is a picture to assistive technology, so its name carries what the line shows.
  const summary =
    state.status === 'ready' ? chartSummary(chartPointsOf(state.history).points) : null
  return (
    <section aria-label={`Price chart of ${name}`} className="grid gap-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-sm text-sky-100">Spot price of {name}</h3>
        <div role="group" aria-label="Chart range" className="flex gap-1">
          {HUB_PRICE_HISTORY_RANGE_VALUES.map((value) => (
            <button
              key={value}
              type="button"
              aria-pressed={value === range}
              onClick={() => setRange(value)}
              className={`rounded border px-2 py-0.5 text-xs ${value === range ? 'border-sky-300/50 bg-sky-500/20 text-sky-50' : 'border-slate-300/30 text-slate-200'}`}
            >
              {value}
            </button>
          ))}
        </div>
      </div>
      {state.status === 'loading' ? (
        <p className="text-xs text-slate-300">Loading prices...</p>
      ) : null}
      {state.status === 'error' ? (
        <p role="alert" className="text-xs text-rose-200">
          The price history could not be loaded.{' '}
          <button
            type="button"
            className="underline"
            onClick={() => setRetryRevision((revision) => revision + 1)}
          >
            Retry
          </button>
        </p>
      ) : null}
      <canvas
        ref={canvasRef}
        width={CHART_SIZE.width}
        height={CHART_SIZE.height}
        role="img"
        aria-label={`Spot price of ${name} over ${range}${summary === null ? '' : `: ${summary}`}`}
        className={`h-auto w-full rounded-lg bg-slate-950/50 ${state.status === 'ready' ? '' : 'hidden'}`}
      />
    </section>
  )
}
