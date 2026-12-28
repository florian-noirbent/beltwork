import { describe, expect, it } from 'vitest'
import { buildPriceHistoryResponse } from '../../test/fixtures/marketResponses'
import {
  bucketLengthMs,
  bucketText,
  chartSummary,
  priceBuckets,
  priceChangeRate,
} from './priceSeries'

const HOUR_MS = 3_600_000

describe('priceBuckets', () => {
  it('gives a candle per hour, whose open is the price before its first change', () => {
    const history = buildPriceHistoryResponse({
      from: '2026-12-16T09:30:00.000Z',
      to: '2026-12-16T12:00:00.000Z',
      points: [
        { at: '2026-12-16T09:30:00.000Z', spot_price_credits: 100, source: 'boundary' },
        { at: '2026-12-16T10:10:00.000Z', spot_price_credits: 120, source: 'purchase' },
        { at: '2026-12-16T10:50:00.000Z', spot_price_credits: 90, source: 'sale' },
        { at: '2026-12-16T11:00:00.000Z', spot_price_credits: 90, source: 'boundary' },
        { at: '2026-12-16T12:00:00.000Z', spot_price_credits: 90, source: 'boundary' },
      ],
    })
    const nineMs = Date.parse('2026-12-16T09:00:00.000Z')
    const flat = { open: 90, high: 90, low: 90, close: 90 }

    expect(priceBuckets(history, bucketLengthMs(history, 'candles'))).toEqual([
      { startMs: nineMs, open: 100, high: 100, low: 100, close: 100 },
      { startMs: nineMs + HOUR_MS, open: 100, high: 120, low: 90, close: 90 },
      { startMs: nineMs + 2 * HOUR_MS, ...flat },
      { startMs: nineMs + 3 * HOUR_MS, ...flat },
    ])
  })

  it('gives the line a point every five minutes over 24 hours', () => {
    const history = buildPriceHistoryResponse()

    const buckets = priceBuckets(history, bucketLengthMs(history, 'line'))

    expect(buckets).toHaveLength(24 * 12 + 1)
    const firstChange = buckets.find((bucket) => bucket.close === 90)
    expect(firstChange?.startMs).toBe(Date.parse('2026-12-16T00:00:00.000Z'))
  })
})

describe('the words of the chart', () => {
  it('say the first and the last price, and the lowest and highest between them', () => {
    expect(chartSummary(buildPriceHistoryResponse())).toBe(
      'from 100.00 cr to 90.00 cr, lowest 90.00 cr, highest 100.00 cr',
    )
  })

  it('give the change over the range', () => {
    expect(priceChangeRate(buildPriceHistoryResponse())).toBeCloseTo(-0.1)
  })

  it('give the price of a line point, and the four prices of a candle', () => {
    const bucket = { startMs: 0, open: 1, high: 4, low: 0.5, close: 2 }

    expect(bucketText(bucket, 'line')).toMatch(/: 2\.00 cr$/)
    expect(bucketText(bucket, 'candles')).toMatch(
      /: open 1\.00 cr, high 4\.00 cr, low 0\.50 cr, close 2\.00 cr$/,
    )
  })
})
