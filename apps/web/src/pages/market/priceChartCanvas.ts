import type { HubPriceHistoryResponse } from '@beltwork/contracts'
import { formatUnitPrice } from './marketFormat'

/**
 * Drawing of the price chart of the market page on a 2D canvas: the spot price of one hub
 * commodity over a range, as the step function the price history describes (the price changes
 * only at a trade or a change of parameters, and holds between two points).
 */

/** Size of the drawing, in canvas pixels. */
export type ChartSize = {
  width: number
  height: number
}

/** Room left around the plot for the price labels, in canvas pixels. */
export const CHART_PADDING = { left: 72, right: 12, top: 12, bottom: 12 } as const

/** A point of the history, with its time in epoch milliseconds. */
export type ChartPoint = {
  atMs: number
  price: number
}

/**
 * The points of a price history response, in time order.
 *
 * @param history The parsed body of the price history route.
 * @returns The points, and the range they cover.
 */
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

/**
 * The price bounds of the plot: the lowest and highest price, with a margin of a tenth of their
 * gap, or of a tenth of the price when it never moved.
 *
 * @param points The points, at least one.
 * @returns The bottom and top of the plot, in credits per unit.
 */
export function chartPriceBounds(points: readonly ChartPoint[]): { low: number; high: number } {
  const prices = points.map((point) => point.price)
  const min = Math.min(...prices)
  const max = Math.max(...prices)
  const margin = max > min ? (max - min) / 10 : Math.max(max / 10, 1)
  return { low: Math.max(0, min - margin), high: max + margin }
}

/**
 * The chart in words, for a reader who cannot see the canvas: the price at the start of the range,
 * the price at its end, and the lowest and highest price in between.
 *
 * @param points The points, in time order.
 * @returns The text, or `null` for an empty history.
 */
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
 * The vertices of the step line, in canvas pixels: from each point, a horizontal segment to the
 * time of the next point, then a vertical one to its price.
 *
 * @param points The points, in time order, at least one.
 * @param fromMs Start of the range.
 * @param toMs End of the range, after `fromMs`.
 * @param size Size of the drawing.
 * @returns The vertices, in drawing order.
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

/**
 * Draws the chart: the frame, the highest and lowest price of the plot as labels, and the step
 * line of the spot price.
 *
 * @param context The 2D context of the canvas.
 * @param size Size of the drawing.
 * @param chart The points and their range.
 */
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
