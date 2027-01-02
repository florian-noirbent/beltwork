import { t } from '@lingui/core/macro'
import { Trans } from '@lingui/react/macro'
import { trackAction } from '../../features/effects/actionFeedback'
import { type Dispatch, type FormEvent, useMemo } from 'react'
import { tradeTripCommitCredits } from '@beltwork/domain'
import { newIdempotencyKey } from '../../api/contractClient'
import { useCatalog } from '../../features/catalog/useCatalog'
import { commitTrip } from '../../features/market/api'
import {
  toMarketTrip,
  type MarketHub,
  type MarketTradeDock,
  type MarketTrip,
} from '../../features/market/marketModels'
import {
  priceMovedDetailsOf,
  quantityLimitRefusalOf,
  type QuantityLimitCode,
} from '../../features/market/tradeErrors'
import {
  commitLinesOf,
  filledLines,
  pricedLinesOf,
  type PricedLine,
  type TripBuilderAction,
  type TripBuilderState,
} from '../../features/market/tripBuilder'
import {
  activeTripCount,
  cargoLoad,
  estimateTrip,
  maxLineQuantity,
  type TripEstimate,
} from '../../features/market/tripEstimate'
import { formatCredits } from '../../features/wallet/creditsFormat'
import { useWallet } from '../../features/wallet/useWallet'
import {
  stationButtonClassName,
  stationSecondaryButtonClassName,
  stationSmallButtonClassName,
} from '../../components/styles'
import { CargoBar } from './CargoBar'
import { useFreighterDeparture } from './useFreighterDeparture'
import { formatClockTime, formatRate, formatUnits } from './marketFormat'
import { quantityLimitMessage, tradeErrorMessage } from './marketPresentation'
import { TripLineEditor } from './TripLineEditor'
import { TripSummary } from './TripSummary'

type TripBuilderProps = {
  hub: MarketHub
  /** The builder is closed without one. */
  tradeDock: MarketTradeDock | null
  /** `null` while they load. */
  trips: readonly MarketTrip[] | null
  /** By resource id. */
  heldUnits: ReadonlyMap<string, number>
  /** The player's setting: a price that moves further asks for a confirmation. */
  tolerancePermille: number
  state: TripBuilderState
  dispatch: Dispatch<TripBuilderAction>
  onCommitted: () => void
}

const disabledButtonClassName = 'disabled:cursor-not-allowed disabled:opacity-60'

/** The largest quantity of a line that does not fit, and the cap that sets it. */
type LineLimit = { readonly cap: QuantityLimitCode; readonly maxQuantity: number }

/** From the API's refusal by a quantity cap, which wins, or from the estimate's stock limits. */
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

/** The sales pay for the purchases of the same trip, and the wallet pays or gets the rest. */
function netCreditsOf(lines: readonly PricedLine[]): number {
  const credits = tradeTripCommitCredits(lines)
  return credits.transitCredits - credits.purchaseFromWalletCredits
}

function sideVerb(side: PricedLine['side']): string {
  return side === 'sale' ? t`Sell` : t`Buy`
}

/**
 * The browser estimates the trip, and `Send freighter` commits it at that price within the
 * player's tolerance. The player confirms only a price that moved further.
 */
export function TripBuilder({
  hub,
  tradeDock,
  trips,
  heldUnits,
  tolerancePermille,
  state,
  dispatch,
  onCommitted,
}: TripBuilderProps) {
  const { resources } = useCatalog()
  const depart = useFreighterDeparture()
  const { wallet } = useWallet()
  const balanceCredits = wallet?.balanceCredits ?? null
  const { step } = state
  const lines = useMemo(() => filledLines(state.lines), [state.lines])
  const estimate = useMemo(
    () => (tradeDock === null ? null : estimateTrip(hub, lines, tradeDock.commissionRate)),
    [hub, lines, tradeDock],
  )

  if (tradeDock === null || estimate === null) {
    return (
      <p className="text-sm text-amber-100">
        <Trans>Build a Trade Dock on your station to send freighters to this hub.</Trans>
      </p>
    )
  }

  async function send(pricedLines: readonly PricedLine[], idempotencyKey: string) {
    dispatch({ type: 'commitStarted', lines: pricedLines, idempotencyKey })
    try {
      const response = await trackAction(
        commitTrip(hub.id, commitLinesOf(pricedLines, tolerancePermille), idempotencyKey),
        'freighter.sent',
      )
      depart()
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

  const errorAlert =
    state.error === null ? null : (
      <p role="alert" className="animate-notice-in text-sm text-rose-200">
        {state.error}
      </p>
    )
  const isCommitting = step.kind === 'committing'

  if (step.kind !== 'editing' && step.movedFrom !== null) {
    return (
      <section aria-label={t`Confirm trip`} className="grid gap-3 text-sm">
        <p role="alert" className="text-amber-200">
          <Trans>
            The price moved by more than your tolerance of {formatRate(tolerancePermille / 1000)}.
            Nothing was sent.
          </Trans>
        </p>
        <ul className="grid gap-1">
          {step.lines.map((line) => (
            <li key={line.resourceId}>
              {sideVerb(line.side)} {formatUnits(line.quantity)} {resources.name(line.resourceId)}
            </li>
          ))}
        </ul>
        <TripSummary
          netCredits={netCreditsOf(step.lines)}
          previousNetCredits={netCreditsOf(step.movedFrom)}
          balanceCredits={balanceCredits}
        />
        {errorAlert}
        <div className="flex gap-2">
          <button
            type="button"
            disabled={isCommitting}
            className={`${stationButtonClassName} ${disabledButtonClassName}`}
            onClick={() => void send(step.lines, step.idempotencyKey)}
          >
            {isCommitting ? t`Sending...` : t`Send at the new price`}
          </button>
          <button
            type="button"
            disabled={isCommitting}
            className={stationSecondaryButtonClassName}
            onClick={() => dispatch({ type: 'backToEditing' })}
          >
            <Trans>Back</Trans>
          </button>
        </div>
      </section>
    )
  }

  const hasFreeFreighter = trips !== null && activeTripCount(trips) < tradeDock.maxActiveFreighters
  const lineLimits = lineLimitsOf(state, estimate)
  const load = cargoLoad(lines)
  const overCargo =
    load.outboundUnits > tradeDock.cargoUnits || load.returnUnits > tradeDock.cargoUnits
  const pricedLines = estimate.kind === 'priced' ? pricedLinesOf(estimate.quote) : null
  const netCredits = pricedLines === null ? null : netCreditsOf(pricedLines)
  const canPay = netCredits === null || balanceCredits === null || balanceCredits + netCredits >= 0
  const canSend =
    pricedLines !== null && lineLimits.size === 0 && !overCargo && hasFreeFreighter && canPay

  function handleSubmit(event: FormEvent) {
    event.preventDefault()
    if (canSend && pricedLines !== null && !isCommitting) {
      void send(pricedLines, state.retryKey ?? newIdempotencyKey())
    }
  }

  return (
    <form
      aria-label={t`Trip builder`}
      noValidate
      className="grid gap-3 text-sm"
      onSubmit={handleSubmit}
    >
      {state.sentTrip === null ? null : (
        <p role="status" className="animate-notice-in text-emerald-200">
          <Trans>Freighter sent. It is back at {formatClockTime(state.sentTrip.returnAtMs)}.</Trans>
        </p>
      )}
      {state.lines.length === 0 ? (
        <p className="text-slate-300">
          <Trans>Press a price in the table to sell or to buy.</Trans>
        </p>
      ) : (
        <>
          {/* Nothing changes while the trip is being sent. */}
          <fieldset disabled={isCommitting} className="m-0 min-w-0 border-0 p-0">
            <ul className="grid gap-3">
              {state.lines.map((line) => {
                const name = resources.name(line.resourceId)
                const limit = lineLimits.get(line.resourceId)
                const setQuantity = (quantity: number) =>
                  dispatch({ type: 'setQuantity', key: line.key, quantity })
                return (
                  <TripLineEditor
                    // The other side of a commodity is a new line, which takes the focus.
                    key={`${line.key}-${line.side}`}
                    label={line.side === 'sale' ? t`Sale of ${name}` : t`Purchase of ${name}`}
                    verb={sideVerb(line.side)}
                    name={name}
                    quantity={line.quantity}
                    maxQuantity={Math.min(
                      maxLineQuantity(
                        hub,
                        line,
                        lines.filter((other) => other.resourceId !== line.resourceId),
                        {
                          cargoUnits: tradeDock.cargoUnits,
                          commissionRate: tradeDock.commissionRate,
                          heldUnits: heldUnits.get(line.resourceId) ?? 0,
                          balanceCredits,
                        },
                      ),
                      limit?.maxQuantity ?? Infinity,
                    )}
                    onQuantityChange={setQuantity}
                    onRemove={() => dispatch({ type: 'removeLine', key: line.key })}
                  >
                    {limit === undefined ? null : (
                      <span role="alert" className="flex items-center gap-2 text-xs text-amber-200">
                        {quantityLimitMessage(limit.cap, limit.maxQuantity)}
                        {limit.maxQuantity > 0 ? (
                          <button
                            type="button"
                            className={stationSmallButtonClassName}
                            onClick={() => setQuantity(limit.maxQuantity)}
                          >
                            <Trans>Use {formatUnits(limit.maxQuantity)}</Trans>
                          </button>
                        ) : null}
                      </span>
                    )}
                  </TripLineEditor>
                )
              })}
            </ul>
          </fieldset>

          {load.outboundUnits > 0 ? (
            <CargoBar
              label={t`Outbound cargo`}
              units={load.outboundUnits}
              capacity={tradeDock.cargoUnits}
            />
          ) : null}
          {load.returnUnits > 0 ? (
            <CargoBar
              label={t`Return cargo`}
              units={load.returnUnits}
              capacity={tradeDock.cargoUnits}
            />
          ) : null}
          {netCredits === null ? null : (
            <TripSummary netCredits={netCredits} balanceCredits={balanceCredits} />
          )}

          {estimate.kind === 'not_traded' ? (
            <p className="text-xs text-amber-200">
              <Trans>The hub does not take one of these lines.</Trans>
            </p>
          ) : null}
          {estimate.kind === 'zero_proceeds' ? (
            <p className="text-xs text-amber-200">
              <Trans>
                A sale would pay nothing once the commission is taken. Sell more or elsewhere.
              </Trans>
            </p>
          ) : null}
          {canPay || balanceCredits === null ? null : (
            <p className="text-xs text-amber-200">
              <Trans>
                Your wallet holds {formatCredits(balanceCredits)}, less than the trip costs.
              </Trans>
            </p>
          )}
          {trips !== null && !hasFreeFreighter ? (
            <p className="text-xs text-amber-200">
              <Trans>Every freighter is away.</Trans>
            </p>
          ) : null}
          {errorAlert}
          <button
            type="submit"
            data-guide="send-trip"
            disabled={!canSend || isCommitting}
            className={`${stationButtonClassName} ${disabledButtonClassName} justify-self-start`}
          >
            {isCommitting ? t`Sending...` : t`Send freighter`}
          </button>
        </>
      )}
    </form>
  )
}
