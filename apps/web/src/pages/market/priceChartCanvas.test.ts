import { describe, expect, it } from 'vitest'
import { createCanvasContextDouble } from '../../test/fixtures/canvasContext'
import { buildPriceHistoryResponse } from '../../test/fixtures/marketResponses'
import {
  CHART_PADDING,
  chartPointsOf,
  chartPriceBounds,
  chartSummary,
  drawPriceChart,
  stepLineVertices,
} from './priceChartCanvas'

const SIZE = { width: 184, height: 124 }
// The plot is 100 pixels wide and 100 high inside the padding.
const LEFT = CHART_PADDING.left
const TOP = CHART_PADDING.top

describe('chartPriceBounds', () => {
  it('adds a tenth of the gap between the lowest and highest price', () => {
    expect(
      chartPriceBounds([
        { atMs: 0, price: 90 },
        { atMs: 1, price: 100 },
      ]),
    ).toEqual({ low: 89, high: 101 })
  })

  it('adds a tenth of the price when it never moved', () => {
    expect(chartPriceBounds([{ atMs: 0, price: 50 }])).toEqual({ low: 45, high: 55 })
  })
})

describe('chartSummary', () => {
  it('says the first and the last price, and the lowest and highest between them', () => {
    expect(
      chartSummary([
        { atMs: 0, price: 100 },
        { atMs: 1, price: 120.5 },
        { atMs: 2, price: 80 },
        { atMs: 3, price: 95 },
      ]),
    ).toBe('from 100.00 cr to 95.00 cr, lowest 80.00 cr, highest 120.50 cr')
  })

  it('has nothing to say about an empty history', () => {
    expect(chartSummary([])).toBeNull()
  })
})

describe('stepLineVertices', () => {
  it('holds each price until the next point, then steps to the new price', () => {
    const points = [
      { atMs: 0, price: 100 },
      { atMs: 50, price: 90 },
      { atMs: 100, price: 90 },
    ]

    // Bounds 89 to 101: 100 is 1/12 from the top, 90 is 11/12.
    const y100 = TOP + (1 / 12) * 100
    const y90 = TOP + (11 / 12) * 100
    const vertices = stepLineVertices(points, 0, 100, SIZE)

    expect(vertices).toHaveLength(5)
    const expected = [
      [LEFT, y100],
      [LEFT + 50, y100],
      [LEFT + 50, y90],
      [LEFT + 100, y90],
      [LEFT + 100, y90],
    ]
    vertices.forEach(([x, y], index) => {
      expect(x).toBeCloseTo(expected[index]?.[0] ?? Number.NaN)
      expect(y).toBeCloseTo(expected[index]?.[1] ?? Number.NaN)
    })
  })
})

describe('drawPriceChart', () => {
  it('draws the frame, the price labels and the step line of the history', () => {
    const { context, spies } = createCanvasContextDouble()
    const chart = chartPointsOf(buildPriceHistoryResponse())

    drawPriceChart(context, SIZE, chart)

    expect(spies.clearRect).toHaveBeenCalledWith(0, 0, SIZE.width, SIZE.height)
    expect(spies.strokeRect).toHaveBeenCalledWith(LEFT, TOP, 100, 100)
    expect(spies.fillText.mock.calls.map(([text]) => text)).toEqual(['101.00 cr', '89.00 cr'])
    expect(spies.moveTo).toHaveBeenCalledTimes(1)
    expect(spies.lineTo).toHaveBeenCalledTimes(
      stepLineVertices(chart.points, chart.fromMs, chart.toMs, SIZE).length - 1,
    )
    expect(spies.stroke).toHaveBeenCalled()
  })

  it('draws nothing but the clear for an empty history', () => {
    const { context, spies } = createCanvasContextDouble()

    drawPriceChart(context, SIZE, { points: [], fromMs: 0, toMs: 1 })

    expect(spies.clearRect).toHaveBeenCalled()
    expect(spies.stroke).not.toHaveBeenCalled()
  })
})
