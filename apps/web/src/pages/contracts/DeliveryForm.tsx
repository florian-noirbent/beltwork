import { t } from '@lingui/core/macro'
import { Trans } from '@lingui/react/macro'
import { type FormEvent, useId, useMemo, useReducer } from 'react'
import { newIdempotencyKey } from '../../api/contractClient'
import { stationButtonClassName, stationFieldClassName } from '../../components/styles'
import { useCatalog } from '../../features/catalog/useCatalog'
import { commitDeliveryTrip } from '../../features/contracts/api'
import type {
  ContractStationView,
  ContractView,
  ContractWeekView,
} from '../../features/contracts/contractModels'
import {
  contractDemandLimitDetailsOf,
  cyclerOutOfReachDetailOf,
} from '../../features/contracts/deliveryErrors'
import { estimateDelivery } from '../../features/contracts/deliveryEstimate'
import {
  deliveryFormReducer,
  initialDeliveryFormState,
} from '../../features/contracts/deliveryForm'
import { trackAction } from '../../features/effects/actionFeedback'
import {
  toMarketTrip,
  type MarketTradeDock,
  type MarketTrip,
} from '../../features/market/marketModels'
import { activeTripCount } from '../../features/market/tripEstimate'
import { useStation } from '../../features/station/useStation'
import { formatCredits } from '../../features/wallet/creditsFormat'
import { formatClockTime, formatDayTime, formatUnits } from '../market/marketFormat'
import { tradeErrorMessage } from '../market/marketPresentation'
import { useFreighterDeparture } from '../market/useFreighterDeparture'

type DeliveryFormProps = {
  contract: ContractView
  week: ContractWeekView
  station: ContractStationView
  /** `null` while it loads. */
  tradeDock: MarketTradeDock | null
  /** `null` while they load. */
  trips: readonly MarketTrip[] | null
  nowMs: number
  onCommitted: () => void
}

/**
 * Sends a freighter with the goods of one contract to the Aldrin Cycler. The reward is fixed, so
 * nothing is left to confirm.
 */
export function DeliveryForm({
  contract,
  week,
  station,
  tradeDock,
  trips,
  nowMs,
  onCommitted,
}: DeliveryFormProps) {
  const id = useId()
  const { resources } = useCatalog()
  const { inventory } = useStation()
  const depart = useFreighterDeparture()
  const [state, dispatch] = useReducer(deliveryFormReducer, initialDeliveryFormState)
  const { quantity, refusedMaxQuantity } = state
  const estimate = useMemo(
    () => estimateDelivery(week, contract, station, quantity, nowMs),
    [week, contract, station, quantity, nowMs],
  )
  const name = resources.name(contract.resourceId)
  const heldUnits = inventory.find((row) => row.resourceKey === contract.resourceId)?.amount ?? 0
  const openUnits = Math.min(
    contract.demandUnits - contract.committedUnits,
    refusedMaxQuantity ?? Infinity,
  )
  const cargoUnits = tradeDock?.cargoUnits ?? 0
  const maxQuantity = Math.max(0, Math.min(heldUnits, openUnits, cargoUnits))

  const isCommitting = state.step.kind === 'committing'
  const hasFreeFreighter =
    tradeDock !== null && trips !== null && activeTripCount(trips) < tradeDock.maxActiveFreighters
  const canSend =
    estimate.kind === 'priced' && quantity <= maxQuantity && hasFreeFreighter && !isCommitting

  async function send(idempotencyKey: string) {
    dispatch({ type: 'commitStarted', idempotencyKey })
    try {
      const response = await trackAction(
        commitDeliveryTrip(contract.id, quantity, idempotencyKey),
        'freighter.sent',
      )
      depart()
      dispatch({ type: 'committed', trip: toMarketTrip(response.trip) })
      onCommitted()
    } catch (error) {
      handleRefusal(error)
    }
  }

  function handleRefusal(error: unknown) {
    const demandLimit = contractDemandLimitDetailsOf(error)?.[0]
    if (demandLimit !== undefined) {
      dispatch({ type: 'demandLimitRefused', maxQuantity: demandLimit.max_quantity })
      return
    }
    const outOfReach = cyclerOutOfReachDetailOf(error)
    if (outOfReach !== null) {
      dispatch({ type: 'outOfReachRefused', detail: outOfReach })
      return
    }
    dispatch({ type: 'requestFailed', message: tradeErrorMessage(error) })
  }

  function handleSubmit(event: FormEvent) {
    event.preventDefault()
    if (canSend) {
      void send(state.retryKey ?? newIdempotencyKey())
    }
  }

  const problem = problemText()
  function problemText(): string | null {
    if (state.error !== null) {
      return state.error
    }
    if (state.outOfReach !== null) {
      return state.outOfReach.lastDeliveryAtMs === null
        ? t`The cycler is out of reach this week.`
        : t`The cycler is out of reach since ${formatDayTime(state.outOfReach.lastDeliveryAtMs)}.`
    }
    // The trip just sent may be the one that took the last freighter.
    if (state.sentTrip !== null) {
      return null
    }
    if (trips !== null && tradeDock !== null && !hasFreeFreighter) {
      return t`Every freighter is away.`
    }
    if (quantity === 0) {
      return null
    }
    if (quantity > openUnits) {
      return t`The contract takes ${formatUnits(openUnits)} more.`
    }
    if (quantity > heldUnits) {
      return t`You have ${formatUnits(heldUnits)}.`
    }
    return tradeDock !== null && quantity > cargoUnits
      ? t`A freighter carries ${formatUnits(cargoUnits)}.`
      : null
  }

  return (
    <form
      aria-label={t`Deliver ${name}`}
      noValidate
      className="grid gap-1.5 text-sm"
      onSubmit={handleSubmit}
    >
      {/* Nothing changes while the trip is being sent. */}
      <fieldset
        disabled={isCommitting}
        className="m-0 flex min-w-0 items-stretch gap-2 border-0 p-0"
      >
        <input
          id={id}
          type="number"
          inputMode="numeric"
          min={1}
          step={1}
          placeholder={t`Units`}
          aria-label={t`Units of ${name}`}
          aria-describedby={`${id}-result`}
          value={quantity === 0 ? '' : quantity}
          onChange={(event) =>
            dispatch({
              type: 'setQuantity',
              quantity: Math.max(0, Math.floor(Number(event.target.value) || 0)),
            })
          }
          className={`${stationFieldClassName} mb-0! w-24 min-w-0 flex-1 sm:flex-none`}
        />
        <button
          type="button"
          disabled={maxQuantity === 0 || maxQuantity === quantity}
          className="cursor-pointer rounded-lg border border-slate-300/18 px-3 text-sm text-slate-100 transition hover:bg-slate-700/40 disabled:cursor-not-allowed disabled:opacity-50"
          onClick={() => dispatch({ type: 'setQuantity', quantity: maxQuantity })}
        >
          <Trans>Max {formatUnits(maxQuantity)}</Trans>
        </button>
        <button
          type="submit"
          disabled={!canSend}
          className={`${stationButtonClassName} flex-1 disabled:cursor-not-allowed disabled:opacity-60`}
        >
          {isCommitting ? t`Sending...` : t`Send delivery`}
        </button>
      </fieldset>
      <p
        id={`${id}-result`}
        role="status"
        className={`m-0 ${problem === null ? 'text-emerald-200' : 'text-amber-200'}`}
      >
        {problem ??
          (state.sentTrip !== null
            ? t`Sent: ${formatCredits(state.sentTrip.transitCredits)} at ${formatClockTime(state.sentTrip.arriveAtMs)}`
            : estimate.kind === 'priced'
              ? t`+${formatCredits(estimate.quote.totalRewardCredits)} and as much reputation`
              : null)}
      </p>
    </form>
  )
}
