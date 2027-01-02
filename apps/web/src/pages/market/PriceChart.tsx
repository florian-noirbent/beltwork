import { t } from '@lingui/core/macro'
import { Trans } from '@lingui/react/macro'
import {
  HUB_PRICE_HISTORY_RANGE_VALUES,
  type HubPriceHistoryRange,
  type HubPriceHistoryResponse,
} from '@beltwork/contracts'
import { useEffect, useRef, useState } from 'react'
import { useCatalog } from '../../features/catalog/useCatalog'
import { fetchPriceHistory } from '../../features/market/api'
import { ChangedValue } from '../../components/effects/ChangedValue'
import { ErrorState, LoadingState } from '../../components/feedback/StateMessages'
import { formatRate, formatUnitPrice, formatUnits } from './marketFormat'
import type { PriceChartView } from './priceChartView'
import {
  bucketLengthMs,
  bucketText,
  chartSummary,
  priceBuckets,
  priceChangeRate,
  type PriceBucket,
  type PriceChartMode,
} from './priceSeries'

type PriceChartProps = {
  hubId: string
  resourceId: string
  /** A new spot price loads the history again: a price moves only at a trade. */
  spotPriceCredits: number
  stockUnits: number
  targetStockUnits: number
}

const MODE_LABELS: ReadonlyArray<readonly [PriceChartMode, string]> = [
  ['line', t`Line`],
  ['candles', t`Candles`],
]

const RANGE_LABELS: Readonly<Record<HubPriceHistoryRange, string>> = {
  '24h': t`24h`,
  '7d': t`7d`,
  '30d': t`30d`,
}

type LoadedHistory = { key: string; history: HubPriceHistoryResponse }

/**
 * The chart is an image whose accessible name says the same in words (`chartSummary`). A history
 * that loads again after a trade keeps the old one on screen, and the player's zoom.
 */
export function PriceChart({
  hubId,
  resourceId,
  spotPriceCredits,
  stockUnits,
  targetStockUnits,
}: PriceChartProps) {
  const { resources } = useCatalog()
  const [range, setRange] = useState<HubPriceHistoryRange>('24h')
  const [mode, setMode] = useState<PriceChartMode>('line')
  const [loaded, setLoaded] = useState<LoadedHistory | null>(null)
  const [failedKey, setFailedKey] = useState<string | null>(null)
  const [retryRevision, setRetryRevision] = useState(0)
  const [pointed, setPointed] = useState<PriceBucket | null>(null)
  const containerRef = useRef<HTMLDivElement | null>(null)
  const [view, setView] = useState<PriceChartView | null>(null)
  const [hasViewFailed, setHasViewFailed] = useState(false)
  /** The series on the chart, so that only another one resets the zoom. */
  const shownRef = useRef<string | null>(null)

  const key = JSON.stringify([hubId, resourceId, range])
  const history = loaded?.key === key ? loaded.history : null
  const hasFailed = hasViewFailed || (history === null && failedKey === key)
  const isReady = history !== null && view !== null

  useEffect(() => {
    let isCurrent = true
    fetchPriceHistory(hubId, resourceId, range).then(
      (next) => {
        if (isCurrent) {
          setLoaded({ key, history: next })
          setFailedKey(null)
        }
      },
      () => {
        if (isCurrent) {
          setFailedKey(key)
        }
      },
    )
    return () => {
      isCurrent = false
    }
  }, [hubId, resourceId, range, key, spotPriceCredits, retryRevision])

  useEffect(() => {
    let isCurrent = true
    let created: PriceChartView | null = null
    import('./priceChartView').then(
      ({ createPriceChartView }) => {
        if (isCurrent && containerRef.current !== null) {
          created = createPriceChartView(containerRef.current, setPointed)
          setView(created)
          setHasViewFailed(false)
        }
      },
      () => {
        if (isCurrent) {
          setHasViewFailed(true)
        }
      },
    )
    return () => {
      isCurrent = false
      shownRef.current = null
      created?.remove()
      setView(null)
    }
  }, [])

  useEffect(() => {
    if (view === null || history === null) {
      return
    }
    const shown = JSON.stringify([key, mode])
    view.show(
      priceBuckets(history, bucketLengthMs(history, mode)),
      mode,
      shownRef.current !== shown,
    )
    shownRef.current = shown
  }, [view, history, key, mode])

  const name = resources.name(resourceId)
  const changeRate = history === null ? null : priceChangeRate(history)
  const summary = history === null ? null : chartSummary(history)

  return (
    <section aria-label={t`Price chart of ${name}`} className="grid gap-2">
      <div className="flex flex-wrap items-baseline gap-x-4 gap-y-1">
        <h3 className="text-sm text-sky-100">
          <Trans>Spot price of {name}</Trans>
        </h3>
        <p className="m-0 text-xs text-slate-400">
          <Trans>
            Stock / target{' '}
            <span className="text-sm text-slate-200 tabular-nums">
              {formatUnits(stockUnits)} / {formatUnits(targetStockUnits)}
            </span>
          </Trans>
        </p>
      </div>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="m-0 flex flex-wrap items-baseline gap-2">
          <span className="text-2xl text-slate-50 tabular-nums">
            {/* Another commodity is no change of the price. */}
            <ChangedValue key={`${hubId}:${resourceId}`} value={spotPriceCredits}>
              {formatUnitPrice(spotPriceCredits)}
            </ChangedValue>
          </span>
          {changeRate === null ? null : (
            <span
              className={`text-sm ${changeRate > 0 ? 'text-emerald-300' : changeRate < 0 ? 'text-rose-300' : 'text-slate-300'}`}
            >
              {changeRate > 0 ? '+' : ''}
              <Trans>
                {formatRate(changeRate)} in {RANGE_LABELS[range]}
              </Trans>
            </span>
          )}
        </p>
        <div className="flex flex-wrap gap-3">
          <ChoiceButtons
            label={t`Chart range`}
            choices={HUB_PRICE_HISTORY_RANGE_VALUES.map((value) => [value, RANGE_LABELS[value]])}
            selected={range}
            onSelect={setRange}
          />
          <ChoiceButtons
            label={t`Chart display`}
            choices={MODE_LABELS}
            selected={mode}
            onSelect={setMode}
          />
        </div>
      </div>
      {hasFailed ? (
        <ErrorState
          size="xs"
          message={
            hasViewFailed
              ? t`The chart could not be loaded. Reload the page to try again.`
              : t`The price history could not be loaded.`
          }
          onRetry={hasViewFailed ? undefined : () => setRetryRevision((revision) => revision + 1)}
        />
      ) : isReady ? (
        <p className="m-0 min-h-8 text-xs text-slate-300 tabular-nums sm:min-h-4">
          {pointed === null
            ? t`Point at the chart to read a price. Drag to move, pinch or Ctrl + scroll to zoom.`
            : bucketText(pointed, mode)}
        </p>
      ) : (
        <LoadingState size="xs">
          <Trans>Loading prices...</Trans>
        </LoadingState>
      )}
      {/* The library measures its container, so it stays in the page while a history loads. */}
      <div
        ref={containerRef}
        role="img"
        aria-hidden={!isReady}
        aria-label={[t`Spot price of ${name} over ${RANGE_LABELS[range]}`, summary]
          .filter((part) => part !== null)
          .join(': ')}
        className={`h-72 w-full overflow-hidden rounded-lg bg-slate-950/50 ${isReady ? '' : 'invisible'}`}
      />
      <a
        href="https://www.tradingview.com/"
        target="_blank"
        rel="noreferrer"
        className="justify-self-end text-xs text-slate-400 underline"
      >
        <Trans>Charts by TradingView</Trans>
      </a>
    </section>
  )
}

type ChoiceButtonsProps<Value extends string> = {
  label: string
  /** The value and its text. */
  choices: ReadonlyArray<readonly [Value, string]>
  selected: Value
  onSelect: (value: Value) => void
}

function ChoiceButtons<Value extends string>({
  label,
  choices,
  selected,
  onSelect,
}: ChoiceButtonsProps<Value>) {
  return (
    <div role="group" aria-label={label} className="flex flex-wrap gap-1">
      {choices.map(([value, text]) => (
        <button
          key={value}
          type="button"
          aria-pressed={value === selected}
          onClick={() => onSelect(value)}
          className={`rounded border px-2 py-0.5 text-xs transition ${value === selected ? 'border-sky-300/50 bg-sky-500/20 text-sky-50' : 'border-slate-300/18 text-slate-200 hover:bg-slate-700/40'}`}
        >
          {text}
        </button>
      ))}
    </div>
  )
}
