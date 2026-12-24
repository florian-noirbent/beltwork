import type { HubPriceHistoryResponse } from '@beltwork/contracts'
import { formatUnitPrice } from './marketFormat'

/**
 * The price chart of the market page: a step function, since the price changes only at a trade or a
 * change of parameters.
 */

export type ChartSize = {
  width: number
  height: number
}

/** Room for the price labels, in canvas pixels. */
export const CHART_PADDING = { left: 72, right: 12, top: 12, bottom: 12 } as const

type ChartPoint = {
  atMs: number
  price: number
}

/** In time order. */
export function chartPointsOf(history: HubPriceHistoryResponse): {
  points: ChartPoint[]
  fromMs: number
  toMs: number
} {
  return {
    points: history.points.map((point) => ({
      atMs: Date.parse(point.at),
      price: point.spot_price_credits,
    })),
    fromMs: Date.parse(history.from),
    toMs: Date.parse(history.to),
  }
}

/** With a margin of a tenth of their gap, or of a tenth of the price when it never moved. */
export function chartPriceBounds(points: readonly ChartPoint[]): { low: number; high: number } {
  const prices = points.map((point) => point.price)
  const min = Math.min(...prices)
  const max = Math.max(...prices)
  const margin = max > min ? (max - min) / 10 : Math.max(max / 10, 1)
  return { low: Math.max(0, min - margin), high: max + margin }
}

/** For a reader who cannot see the canvas. */
export function chartSummary(points: readonly ChartPoint[]): string | null {
  const first = points[0]
  const last = points[points.length - 1]
  if (first === undefined || last === undefined) {
    return null
  }
  const prices = points.map((point) => point.price)
  return `from ${formatUnitPrice(first.price)} to ${formatUnitPrice(last.price)}, lowest ${formatUnitPrice(Math.min(...prices))}, highest ${formatUnitPrice(Math.max(...prices))}`
}

/**
 * From each point, a horizontal segment to the time of the next point, then a vertical one to its
 * price.
 */
export function stepLineVertices(
  points: readonly ChartPoint[],
  fromMs: number,
  toMs: number,
  size: ChartSize,
): Array<[number, number]> {
  const { low, high } = chartPriceBounds(points)
  const plotWidth = size.width - CHART_PADDING.left - CHART_PADDING.right
  const plotHeight = size.height - CHART_PADDING.top - CHART_PADDING.bottom
  const span = Math.max(1, toMs - fromMs)
  const xOf = (atMs: number) =>
    CHART_PADDING.left + (Math.min(Math.max(atMs, fromMs), toMs) - fromMs) * (plotWidth / span)
  const yOf = (price: number) => CHART_PADDING.top + (1 - (price - low) / (high - low)) * plotHeight

  const vertices: Array<[number, number]> = []
  points.forEach((point, index) => {
    const x = xOf(point.atMs)
    if (index > 0) {
      const previous = points[index - 1]
      if (previous !== undefined) {
        vertices.push([x, yOf(previous.price)])
      }
    }
    vertices.push([x, yOf(point.price)])
  })
  return vertices
}

export function drawPriceChart(
  context: CanvasRenderingContext2D,
  size: ChartSize,
  chart: { points: readonly ChartPoint[]; fromMs: number; toMs: number },
): void {
  context.clearRect(0, 0, size.width, size.height)
  if (chart.points.length === 0) {
    return
  }
  const { low, high } = chartPriceBounds(chart.points)

  context.strokeStyle = 'rgba(148, 163, 184, 0.35)'
  context.lineWidth = 1
  context.strokeRect(
    CHART_PADDING.left,
    CHART_PADDING.top,
    size.width - CHART_PADDING.left - CHART_PADDING.right,
    size.height - CHART_PADDING.top - CHART_PADDING.bottom,
  )

  context.fillStyle = 'rgba(203, 213, 225, 0.85)'
  context.font = '11px sans-serif'
  context.textAlign = 'right'
  context.textBaseline = 'top'
  context.fillText(formatUnitPrice(high), CHART_PADDING.left - 6, CHART_PADDING.top)
  context.textBaseline = 'bottom'
  context.fillText(formatUnitPrice(low), CHART_PADDING.left - 6, size.height - CHART_PADDING.bottom)

  const vertices = stepLineVertices(chart.points, chart.fromMs, chart.toMs, size)
  context.strokeStyle = 'rgb(56, 189, 248)'
  context.lineWidth = 2
  context.beginPath()
  vertices.forEach(([x, y], index) => {
    if (index === 0) {
      context.moveTo(x, y)
    } else {
      context.lineTo(x, y)
    }
  })
  context.stroke()
}
