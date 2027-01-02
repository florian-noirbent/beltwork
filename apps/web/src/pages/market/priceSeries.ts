import { t } from '@lingui/core/macro'
import type { HubPriceHistoryRange, HubPriceHistoryResponse } from '@beltwork/contracts'
import { formatDayTime, formatUnitPrice } from './marketFormat'

/**
 * The price history of a commodity as the series of the price chart. The price is a step function,
 * and the chart library gives every point of a series the same width, so the history is cut into
 * buckets of equal length.
 */

export type PriceChartMode = 'line' | 'candles'

/** The prices between `startMs` and the start of the next bucket. */
export type PriceBucket = {
  startMs: number
  /** The price before the first change in the bucket. */
  open: number
  high: number
  low: number
  close: number
}

const MINUTE_MS = 60_000

/** Short enough that the line shows when a price changed. */
const LINE_BUCKET_MS: Readonly<Record<HubPriceHistoryRange, number>> = {
  '24h': 5 * MINUTE_MS,
  '7d': 30 * MINUTE_MS,
  '30d': 120 * MINUTE_MS,
}

/** A candle covers one bucket of the API: an hour, 6 hours or a day. */
export function bucketLengthMs(history: HubPriceHistoryResponse, mode: PriceChartMode): number {
  return mode === 'line' ? LINE_BUCKET_MS[history.range] : history.bucket_ms
}

/**
 * In time order, without a gap from the bucket of `from` to the one of `to`. Buckets start at the
 * multiples of their length since the epoch, so they stay in place when the history loads again.
 */
export function priceBuckets(history: HubPriceHistoryResponse, bucketMs: number): PriceBucket[] {
  const points = history.points.map((point) => ({
    atMs: Date.parse(point.at),
    price: point.spot_price_credits,
  }))
  const toMs = Date.parse(history.to)
  const buckets: PriceBucket[] = []
  let price = points[0]?.price ?? 0
  let next = 0
  for (
    let startMs = Math.floor(Date.parse(history.from) / bucketMs) * bucketMs;
    startMs <= toMs;
    startMs += bucketMs
  ) {
    const bucket = { startMs, open: price, high: price, low: price, close: price }
    for (let point = points[next]; point && point.atMs < startMs + bucketMs; point = points[next]) {
      price = point.price
      bucket.high = Math.max(bucket.high, price)
      bucket.low = Math.min(bucket.low, price)
      bucket.close = price
      next += 1
    }
    buckets.push(bucket)
  }
  return buckets
}

/** The change over the range, as a share of the first price. `null` when that price is zero. */
export function priceChangeRate(history: HubPriceHistoryResponse): number | null {
  const first = history.points[0]?.spot_price_credits
  const last = history.points.at(-1)?.spot_price_credits
  return first === undefined || last === undefined || first === 0 ? null : last / first - 1
}

/** For a reader who cannot see the chart. */
export function chartSummary(history: HubPriceHistoryResponse): string | null {
  const prices = history.points.map((point) => point.spot_price_credits)
  const first = prices[0]
  const last = prices.at(-1)
  if (first === undefined || last === undefined) {
    return null
  }
  return t`from ${formatUnitPrice(first)} to ${formatUnitPrice(last)}, lowest ${formatUnitPrice(Math.min(...prices))}, highest ${formatUnitPrice(Math.max(...prices))}`
}

/** The values the player points at. */
export function bucketText(bucket: PriceBucket, mode: PriceChartMode): string {
  const time = formatDayTime(bucket.startMs)
  return mode === 'line'
    ? `${time}: ${formatUnitPrice(bucket.close)}`
    : t`${time}: open ${formatUnitPrice(bucket.open)}, high ${formatUnitPrice(bucket.high)}, low ${formatUnitPrice(bucket.low)}, close ${formatUnitPrice(bucket.close)}`
}
