import { prefersReducedMotion } from '../../features/effects/motionPreference'
import {
  AreaSeries,
  CandlestickSeries,
  ColorType,
  createChart,
  CrosshairMode,
  LastPriceAnimationMode,
  LineStyle,
  LineType,
  TickMarkType,
  type ISeriesApi,
  type Time,
  type UTCTimestamp,
} from 'lightweight-charts'
import { formatDayTime } from './marketFormat'
import type { PriceBucket, PriceChartMode } from './priceSeries'
import { dateLocale } from '../../i18n/format'

/**
 * The chart of TradingView's Lightweight Charts (Apache-2.0), "TradingView Lightweight Charts™,
 * Copyright (c) 2025 TradingView, Inc. https://www.tradingview.com/". Its licence asks for a link to
 * https://www.tradingview.com/ on the page, which `PriceChart` shows. The library's own logo is off,
 * because it injects a style element that the Content-Security-Policy refuses.
 *
 * A module of its own, imported when a chart first shows, so the market page does not wait for it.
 */

export type PriceChartView = {
  /** `resetsZoom` shows the whole series again; else the player's zoom stays. */
  show(buckets: readonly PriceBucket[], mode: PriceChartMode, resetsZoom: boolean): void
  remove(): void
}

const LINE_COLOR = 'rgb(56, 189, 248)'
const RISE_COLOR = 'rgb(52, 211, 153)'
const FALL_COLOR = 'rgb(251, 113, 133)'

/** The library takes seconds. */
function toChartTime(atMs: number): UTCTimestamp {
  return (atMs / 1000) as UTCTimestamp
}

/** The library writes times in UTC, so the labels are written here, in the player's time zone. */
function tickLabel(time: Time, type: TickMarkType): string {
  const date = new Date(Number(time) * 1000)
  return type === TickMarkType.Time || type === TickMarkType.TimeWithSeconds
    ? date.toLocaleTimeString(dateLocale(), { hour: '2-digit', minute: '2-digit' })
    : date.toLocaleDateString(dateLocale(), { day: 'numeric', month: 'short' })
}

/**
 * Hides a plain vertical wheel from the library, which would zoom instead of scrolling the page. A
 * pinch on a trackpad reaches the page as a wheel with `ctrlKey`, and zooms.
 */
function keepPageScroll(event: WheelEvent): void {
  if (!event.ctrlKey && Math.abs(event.deltaY) >= Math.abs(event.deltaX)) {
    event.stopPropagation()
  }
}

export function createPriceChartView(
  container: HTMLElement,
  /** The bucket under the pointer, or `null` when it leaves the chart. */
  onPoint: (bucket: PriceBucket | null) => void,
): PriceChartView {
  const reducesMotion = prefersReducedMotion()
  const crosshairLine = { color: LINE_COLOR, labelBackgroundColor: 'rgb(12, 74, 110)' }
  const chart = createChart(container, {
    autoSize: true,
    layout: {
      background: { type: ColorType.Solid, color: 'transparent' },
      textColor: 'rgb(203, 213, 225)',
      fontFamily: getComputedStyle(container).fontFamily,
      attributionLogo: false,
    },
    grid: {
      vertLines: { color: 'rgba(148, 163, 184, 0.07)' },
      horzLines: { color: 'rgba(148, 163, 184, 0.12)' },
    },
    rightPriceScale: { borderVisible: false },
    timeScale: { borderVisible: false, timeVisible: true, tickMarkFormatter: tickLabel },
    localization: {
      locale: dateLocale(),
      timeFormatter: (time: Time) => formatDayTime(Number(time) * 1000),
    },
    crosshair: {
      mode: CrosshairMode.Magnet,
      vertLine: crosshairLine,
      horzLine: crosshairLine,
    },
    // A vertical swipe over the chart scrolls the page.
    handleScroll: { vertTouchDrag: false },
  })
  let shown: { mode: PriceChartMode; series: ISeriesApi<'Area' | 'Candlestick'> } | null = null
  let bucketAt = new Map<number, PriceBucket>()

  container.addEventListener('wheel', keepPageScroll, { capture: true })
  chart.subscribeCrosshairMove((event) => {
    onPoint(event.time === undefined ? null : (bucketAt.get(Number(event.time)) ?? null))
  })

  function addSeries(mode: PriceChartMode): ISeriesApi<'Area' | 'Candlestick'> {
    if (mode === 'candles') {
      return chart.addSeries(CandlestickSeries, {
        upColor: RISE_COLOR,
        downColor: FALL_COLOR,
        wickUpColor: RISE_COLOR,
        wickDownColor: FALL_COLOR,
        borderVisible: false,
      })
    }
    return chart.addSeries(AreaSeries, {
      lineType: LineType.WithSteps,
      lineColor: LINE_COLOR,
      lineWidth: 2,
      topColor: 'rgba(56, 189, 248, 0.38)',
      bottomColor: 'rgba(56, 189, 248, 0)',
      priceLineStyle: LineStyle.Dotted,
      lastPriceAnimation: reducesMotion
        ? LastPriceAnimationMode.Disabled
        : LastPriceAnimationMode.Continuous,
    })
  }

  return {
    show(buckets, mode, resetsZoom) {
      if (shown?.mode !== mode) {
        if (shown !== null) {
          chart.removeSeries(shown.series)
        }
        shown = { mode, series: addSeries(mode) }
      }
      bucketAt = new Map(buckets.map((bucket) => [toChartTime(bucket.startMs), bucket]))
      shown.series.setData(
        buckets.map((bucket) => {
          const time = toChartTime(bucket.startMs)
          return mode === 'candles'
            ? { time, open: bucket.open, high: bucket.high, low: bucket.low, close: bucket.close }
            : { time, value: bucket.close }
        }),
      )
      if (resetsZoom) {
        chart.timeScale().fitContent()
      }
    },
    remove() {
      container.removeEventListener('wheel', keepPageScroll, { capture: true })
      chart.remove()
    },
  }
}
