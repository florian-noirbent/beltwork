import { type Dispatch, useId, useMemo } from 'react'
import { newIdempotencyKey } from '../../api/contractClient'
import { ProgressBar } from '../../components/ProgressBar'
import { useCatalog } from '../../features/catalog/useCatalog'
import { commitTrip, requestQuote } from '../../features/market/api'
import {
  toMarketTrip,
  type MarketHub,
  type MarketTradeDock,
  type MarketTrip,
} from '../../features/market/marketModels'
import { formatCredits } from '../../features/wallet/creditsFormat'
import type { Wallet } from '../../features/wallet/walletModels'
import {
  priceMovedDetailsOf,
  quantityLimitRefusalOf,
  type QuantityLimitCode,
} from '../../features/market/tradeErrors'
import {
  commitLinesOf,
  confirmedQuoteOf,
  filledLines,
  quoteTotals,
  type ConfirmedLine,
  type ConfirmedQuote,
  type QuoteTotals,
  type TripBuilderAction,
  type TripBuilderState,
} from '../../features/market/tripBuilder'
import {
  activeTripCount,
  cargoLoad,
  estimateTrip,
  limitTotalCredits,
  type TripEstimate,
} from '../../features/market/tripEstimate'
import { useNowMs } from '../../hooks/useNowMs'
import { stationButtonClassName, stationFieldClassName, stationLabelClassName } from '../styles'
import { formatClockTime, formatDurationMs, formatRate, formatUnits } from './marketFormat'
import { quantityLimitMessage, tradeErrorMessage, tripLineVerb } from './marketPresentation'

type TripBuilderProps = {
  hub: MarketHub
  /** The player's Trade Dock; the builder is closed without one. */
  tradeDock: MarketTradeDock | null
  trips: readonly MarketTrip[]
  wallet: Wallet | null
  /** Units of each resource the station holds, by resource id. */
  heldUnits: ReadonlyMap<string, number>
  state: TripBuilderState
  dispatch: Dispatch<TripBuilderAction>
  /** Called once a trip is committed, to reload the market and the station. */
  onCommitted: () => void
}

/** How often the arrival and return times of the estimate move, in milliseconds. */
const CLOCK_TICK_MS = 1_000

const smallButtonClassName =
  'rounded border border-slate-300/30 px-2 py-0.5 text-xs text-slate-100 transition hover:bg-slate-700/40 disabled:cursor-not-allowed disabled:opacity-50'
const disabledButtonClassName = 'disabled:cursor-not-allowed disabled:opacity-60'

/** The largest quantity of a line that does not fit, and the cap that sets it. */
type LineLimit = { readonly cap: QuantityLimitCode; readonly maxQuantity: number }

/**
 * The largest quantity of each line that fits and the cap that sets it, from the API's refusal by
 * a quantity cap or from the estimate's stock limits. The API's refusal wins for a line in both.
 *
 * @param state The builder state.
 * @param estimate The live estimate.
 * @returns The limit, by resource id, of the lines that do not fit.
 */
function lineLimitsOf(state: TripBuilderState, estimate: TripEstimate): Map<string, LineLimit> {
  const limits = new Map<string, LineLimit>()
  if (estimate.kind === 'stock_limit') {
    for (const [resourceId, maxQuantity] of estimate.maxQuantities) {
      limits.set(resourceId, { cap: 'hub_stock_limit', maxQuantity })
    }
  }
  if (state.refusedBy !== null) {
    for (const [resourceId, maxQuantity] of Object.entries(state.refusedMaxQuantities)) {
      limits.set(resourceId, { cap: state.refusedBy, maxQuantity })
    }
  }
  return limits
}

/**
 * The trip builder of one hub: sale and purchase lines, a cargo bar per leg, the live estimate of
 * the browser with the commission and the arrival and return times, the price tolerance that sets
 * the limit of each line, then the quote to confirm and the commit. A line the hub cannot take
 * shows the largest quantity that fits. Every price is labelled as an estimate until the trip is
 * committed.
 */
export function TripBuilder({
  hub,
  tradeDock,
  trips,
  wallet,
  heldUnits,
  state,
  dispatch,
  onCommitted,
}: TripBuilderProps) {
  const { resources } = useCatalog()
  const { step } = state
  const toleranceHintId = useId()
  const nowMs = useNowMs(step.kind === 'editing' || step.kind === 'confirming', CLOCK_TICK_MS)
  const lines = useMemo(() => filledLines(state.lines), [state.lines])
  const estimate = useMemo(
    () => (tradeDock === null ? null : estimateTrip(hub, lines, tradeDock.commissionRate)),
    [hub, lines, tradeDock],
  )

  if (tradeDock === null) {
    return (
      <p className="text-sm text-amber-100">
        Build a Trade Dock on your station to send freighters to this hub.
      </p>
    )
  }

  const freightersAway = activeTripCount(trips)
  const hasFreeFreighter = freightersAway < tradeDock.maxActiveFreighters

  async function handleReview() {
    dispatch({ type: 'quoteStarted' })
    try {
      const response = await requestQuote(hub.id, lines)
      dispatch({
        type: 'quoteSucceeded',
        quote: confirmedQuoteOf(response),
        idempotencyKey: newIdempotencyKey(),
      })
    } catch (error) {
      const quantityLimit = quantityLimitRefusalOf(error)
      if (quantityLimit !== null) {
        dispatch({ type: 'quantityLimitRefused', ...quantityLimit })
        return
      }
      dispatch({ type: 'requestFailed', message: tradeErrorMessage(error) })
    }
  }

  async function handleConfirm(quote: ConfirmedQuote, idempotencyKey: string) {
    dispatch({ type: 'commitStarted' })
    try {
      const response = await commitTrip(
        hub.id,
        commitLinesOf(quote, state.tolerancePermille),
        idempotencyKey,
      )
      dispatch({ type: 'committed', trip: toMarketTrip(response.trip) })
      onCommitted()
    } catch (error) {
      const moved = priceMovedDetailsOf(error)
      if (moved !== null) {
        dispatch({ type: 'priceMoved', details: moved, idempotencyKey: newIdempotencyKey() })
        return
      }
      const quantityLimit = quantityLimitRefusalOf(error)
      if (quantityLimit !== null) {
        dispatch({ type: 'quantityLimitRefused', ...quantityLimit })
        return
      }
      dispatch({ type: 'requestFailed', message: tradeErrorMessage(error) })
    }
  }

  const toleranceField = (
    <div className="grid gap-1 text-sm">
      <label className="grid gap-1">
        <span className={stationLabelClassName}>Price tolerance (%)</span>
        <input
          type="number"
          min={0}
          max={99.9}
          step={0.1}
          value={state.tolerancePermille / 10}
          aria-describedby={toleranceHintId}
          onChange={(event) =>
            dispatch({ type: 'setTolerance', tolerancePermille: Number(event.target.value) * 10 })
          }
          className={`${stationFieldClassName} w-28`}
        />
      </label>
      <span id={toleranceHintId} className="text-xs text-slate-400">
        A sale accepts proceeds down to the estimate minus this share, a purchase a cost up to the
        estimate plus this share. A price that moves further asks you again.
      </span>
    </div>
  )

  const errorAlert =
    state.error === null ? null : (
      <p role="alert" className="text-sm text-rose-200">
        {state.error}
      </p>
    )

  if (step.kind === 'committed') {
    return (
      <section aria-label="Trip sent" className="grid gap-2 text-sm">
        <p className="text-emerald-200">
          Trip sent. It reaches {hub.name} at {formatClockTime(step.trip.arriveAtMs)} and comes home
          at {formatClockTime(step.trip.returnAtMs)}. Final prices:
        </p>
        <ul className="grid gap-1">
          {step.trip.lines.map((line) => (
            <li key={line.resourceId}>
              {tripLineVerb(line.side)} {formatUnits(line.quantity)}{' '}
              {resources.name(line.resourceId)} for {formatCredits(line.totalCredits)}
              {line.commissionCredits > 0
                ? ` (commission ${formatCredits(line.commissionCredits)})`
                : ''}
            </li>
          ))}
        </ul>
        <button
          type="button"
          className={`${stationButtonClassName} justify-self-start`}
          onClick={() => dispatch({ type: 'newTrip' })}
        >
          New trip
        </button>
      </section>
    )
  }

  if (step.kind === 'confirming' || step.kind === 'committing') {
    const totals = quoteTotals(step.quote.lines)
    const isCommitting = step.kind === 'committing'
    return (
      <section aria-label="Confirm trip" className="grid gap-3 text-sm">
        {step.priceMoved ? (
          <p role="alert" className="text-amber-200">
            Prices moved since your estimate. Here is the new quote: confirm it or go back.
          </p>
        ) : null}
        <p className="text-xs text-slate-300">
          Estimated prices: they become final only when the trip is confirmed. The hub refuses the
          trip if a line ends up worse than its limit.
        </p>
        <QuoteLinesTable
          lines={step.quote.lines}
          tolerancePermille={state.tolerancePermille}
          resourceName={resources.name}
        />
        <QuoteTotalsList
          totals={totals}
          commissionRate={step.quote.commissionRate}
          legDurationMs={step.quote.legDurationMs}
          nowMs={nowMs}
        />
        {toleranceField}
        {errorAlert}
        <div className="flex gap-2">
          <button
            type="button"
            disabled={isCommitting}
            className={`${stationButtonClassName} ${disabledButtonClassName}`}
            onClick={() => void handleConfirm(step.quote, step.idempotencyKey)}
          >
            {isCommitting ? 'Sending...' : 'Confirm trip'}
          </button>
          <button
            type="button"
            disabled={isCommitting}
            className={smallButtonClassName}
            onClick={() => dispatch({ type: 'backToEditing' })}
          >
            Back
          </button>
        </div>
      </section>
    )
  }

  const lineLimits =
    estimate === null ? new Map<string, LineLimit>() : lineLimitsOf(state, estimate)
  const load = cargoLoad(lines)
  const overCargo =
    load.outboundUnits > tradeDock.cargoUnits || load.returnUnits > tradeDock.cargoUnits
  const pricedLines =
    estimate?.kind === 'priced'
      ? new Map(estimate.quote.lines.map((line) => [line.resourceId, line]))
      : new Map()
  const canReview =
    estimate?.kind === 'priced' &&
    lineLimits.size === 0 &&
    !overCargo &&
    hasFreeFreighter &&
    step.kind === 'editing'

  return (
    <section aria-label="Trip builder" className="grid gap-3 text-sm">
      <p className="text-xs text-slate-300">
        Freighters away: {freightersAway} of {tradeDock.maxActiveFreighters}. Commission on sales:{' '}
        {formatRate(tradeDock.commissionRate)}.
        {wallet === null ? '' : ` Wallet: ${formatCredits(wallet.balanceCredits)}.`}
      </p>
      {state.lines.length === 0 ? (
        <p className="text-slate-300">Add a sale or a purchase from the table above.</p>
      ) : (
        <ul className="grid gap-2">
          {state.lines.map((line) => {
            const name = resources.name(line.resourceId)
            const priced = pricedLines.get(line.resourceId)
            const limit = lineLimits.get(line.resourceId)
            return (
              <li
                key={line.key}
                aria-label={`${line.side === 'sale' ? 'Sale' : 'Purchase'} of ${name}`}
                className="grid gap-1 rounded-lg border border-slate-300/20 p-2"
              >
                <div className="flex flex-wrap items-center gap-2">
                  <span className="min-w-28">{name}</span>
                  <select
                    aria-label={`Side of ${name}`}
                    value={line.side}
                    onChange={(event) =>
                      dispatch({
                        type: 'setSide',
                        key: line.key,
                        side: event.target.value === 'sale' ? 'sale' : 'purchase',
                      })
                    }
                    className={stationFieldClassName}
                  >
                    <option value="sale">Sell</option>
                    <option value="purchase">Buy</option>
                  </select>
                  <input
                    type="number"
                    min={1}
                    step={1}
                    aria-label={`Quantity of ${name}`}
                    value={line.quantity === 0 ? '' : line.quantity}
                    onChange={(event) =>
                      dispatch({
                        type: 'setQuantity',
                        key: line.key,
                        quantity: Math.max(0, Math.floor(Number(event.target.value) || 0)),
                      })
                    }
                    className={`${stationFieldClassName} w-28`}
                  />
                  <button
                    aria-label={`Remove ${name}`}
                    type="button"
                    className={smallButtonClassName}
                    onClick={() => dispatch({ type: 'removeLine', key: line.key })}
                  >
                    Remove
                  </button>
                </div>
                {line.side === 'sale' ? (
                  <span className="text-xs text-slate-400">
                    Your station holds {formatUnits(heldUnits.get(line.resourceId) ?? 0)}.
                  </span>
                ) : null}
                {limit === undefined ? null : (
                  <span role="alert" className="flex items-center gap-2 text-xs text-amber-200">
                    {quantityLimitMessage(limit.cap, limit.maxQuantity)}
                    {limit.maxQuantity > 0 ? (
                      <button
                        type="button"
                        className={smallButtonClassName}
                        onClick={() =>
                          dispatch({
                            type: 'setQuantity',
                            key: line.key,
                            quantity: limit.maxQuantity,
                          })
                        }
                      >
                        Use {formatUnits(limit.maxQuantity)}
                      </button>
                    ) : null}
                  </span>
                )}
                {priced === undefined ? null : (
                  <span className="text-xs text-slate-200">
                    Estimate: {formatCredits(priced.totalCredits)}
                    {priced.commissionCredits > 0
                      ? `, commission ${formatCredits(priced.commissionCredits)}`
                      : ''}
                    . Limit:{' '}
                    {formatCredits(
                      limitTotalCredits(line.side, priced.totalCredits, state.tolerancePermille),
                    )}
                  </span>
                )}
              </li>
            )
          })}
        </ul>
      )}

      <CargoBar label="Outbound cargo" units={load.outboundUnits} capacity={tradeDock.cargoUnits} />
      <CargoBar label="Return cargo" units={load.returnUnits} capacity={tradeDock.cargoUnits} />

      {estimate?.kind === 'priced' ? (
        <QuoteTotalsList
          totals={estimate.quote}
          commissionRate={tradeDock.commissionRate}
          legDurationMs={hub.legDurationMs}
          nowMs={nowMs}
        />
      ) : null}
      {estimate?.kind === 'not_traded' ? (
        <p className="text-xs text-amber-200">The hub does not take one of these lines.</p>
      ) : null}
      {estimate?.kind === 'zero_proceeds' ? (
        <p className="text-xs text-amber-200">
          A sale would pay nothing once the commission is taken. Sell more or elsewhere.
        </p>
      ) : null}
      {!hasFreeFreighter ? (
        <p className="text-xs text-amber-200">Every freighter is away.</p>
      ) : null}

      {toleranceField}
      {errorAlert}
      <button
        type="button"
        disabled={!canReview}
        className={`${stationButtonClassName} ${disabledButtonClassName} justify-self-start`}
        onClick={() => void handleReview()}
      >
        {step.kind === 'quoting' ? 'Checking prices...' : 'Review trip'}
      </button>
    </section>
  )
}

type CargoBarProps = {
  label: string
  units: number
  capacity: number
}

/** The units one leg carries against the freighter's capacity, red when it carries too much. */
function CargoBar({ label, units, capacity }: CargoBarProps) {
  const isOver = units > capacity
  return (
    <div className="grid gap-1">
      <span className={`text-xs ${isOver ? 'text-rose-200' : 'text-slate-300'}`}>
        {label}: {formatUnits(units)} / {formatUnits(capacity)} units
        {isOver ? ' (too much for one freighter)' : ''}
      </span>
      <ProgressBar
        progress={units / capacity}
        colorClassName={isOver ? 'bg-rose-400' : 'bg-sky-400'}
        label={label}
      />
    </div>
  )
}

type QuoteLinesTableProps = {
  lines: readonly ConfirmedLine[]
  tolerancePermille: number
  resourceName: (id: string) => string
}

/** The priced lines of the quote to confirm, each with the limit the commit sends. */
function QuoteLinesTable({ lines, tolerancePermille, resourceName }: QuoteLinesTableProps) {
  return (
    <table className="w-full text-left text-xs">
      <caption className="sr-only">Quote to confirm</caption>
      <thead className="text-slate-400">
        <tr>
          <th className="font-normal">Line</th>
          <th className="font-normal">Estimate</th>
          <th className="font-normal">Commission</th>
          <th className="font-normal">Limit</th>
        </tr>
      </thead>
      <tbody>
        {lines.map((line) => (
          <tr key={line.resourceId} aria-label={`Quote of ${resourceName(line.resourceId)}`}>
            <td>
              {line.side === 'sale' ? 'Sell' : 'Buy'} {formatUnits(line.quantity)}{' '}
              {resourceName(line.resourceId)}
            </td>
            <td>{formatCredits(line.totalCredits)}</td>
            <td>{formatCredits(line.commissionCredits)}</td>
            <td>
              {line.side === 'sale' ? 'at least ' : 'at most '}
              {formatCredits(limitTotalCredits(line.side, line.totalCredits, tolerancePermille))}
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  )
}

type QuoteTotalsListProps = {
  totals: QuoteTotals
  commissionRate: number
  legDurationMs: number | null
  nowMs: number
}

/** The totals of an estimate and the times of a trip that leaves now. */
function QuoteTotalsList({ totals, commissionRate, legDurationMs, nowMs }: QuoteTotalsListProps) {
  return (
    <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5 text-xs">
      <dt className="text-slate-400">Sales (est.)</dt>
      <dd>{formatCredits(totals.grossProceedsCredits)}</dd>
      <dt className="text-slate-400">Commission ({formatRate(commissionRate)})</dt>
      <dd>{formatCredits(totals.commissionCredits)}</dd>
      <dt className="text-slate-400">Net proceeds (est.)</dt>
      <dd>{formatCredits(totals.netProceedsCredits)}</dd>
      <dt className="text-slate-400">Purchases (est.)</dt>
      <dd>{formatCredits(totals.purchaseCostCredits)}</dd>
      {legDurationMs === null ? null : (
        <>
          <dt className="text-slate-400">Arrives</dt>
          <dd>
            {formatClockTime(nowMs + legDurationMs)} (in {formatDurationMs(legDurationMs)})
          </dd>
          <dt className="text-slate-400">Returns</dt>
          <dd>
            {formatClockTime(nowMs + 2 * legDurationMs)} (in {formatDurationMs(2 * legDurationMs)})
          </dd>
        </>
      )}
    </dl>
  )
}
