import { type Dispatch, useMemo } from 'react'
import { newIdempotencyKey } from '../../api/contractClient'
import { useCatalog } from '../../features/catalog/useCatalog'
import { commitDeliveryTrip, requestDeliveryQuote } from '../../features/contracts/api'
import type { ContractsSnapshot } from '../../features/contracts/contractModels'
import {
  confirmedDeliveryQuoteOf,
  type ConfirmedDeliveryQuote,
  type DeliveryBuilderAction,
  type DeliveryBuilderState,
} from '../../features/contracts/deliveryBuilder'
import {
  contractDemandLimitDetailsOf,
  cyclerOutOfReachDetailOf,
} from '../../features/contracts/deliveryErrors'
import {
  deliveryCargoUnits,
  estimateDelivery,
  filledDeliveryLines,
} from '../../features/contracts/deliveryEstimate'
import {
  toMarketTrip,
  type MarketTradeDock,
  type MarketTrip,
} from '../../features/market/marketModels'
import { activeTripCount } from '../../features/market/tripEstimate'
import { formatCredits } from '../../features/wallet/creditsFormat'
import { useNowMs } from '../../hooks/useNowMs'
import { stationButtonClassName, stationFieldClassName } from '../styles'
import { CargoBar } from './CargoBar'
import { formatClockTime, formatDayTime, formatDurationMs, formatUnits } from './marketFormat'
import { CYCLER_NAME, tradeErrorMessage } from './marketPresentation'

type DeliveryBuilderProps = {
  /** The current contract week, with the player's station. */
  snapshot: ContractsSnapshot
  /** The player's Trade Dock; the builder is closed without one. */
  tradeDock: MarketTradeDock | null
  trips: readonly MarketTrip[]
  /** Units of each resource the station holds, by resource id. */
  heldUnits: ReadonlyMap<string, number>
  state: DeliveryBuilderState
  dispatch: Dispatch<DeliveryBuilderAction>
  /** Called once a trip is committed, to reload the market, the contracts and the station. */
  onCommitted: () => void
  /** Called when the player leaves a sent delivery for a new one: the contracts load again. */
  onNewTrip: () => void
}

/** How often the meeting and return times of the estimate move, in milliseconds. */
const CLOCK_TICK_MS = 1_000

const smallButtonClassName =
  'rounded border border-slate-300/18 px-2 py-0.5 text-xs text-slate-100 transition hover:bg-slate-700/40 disabled:cursor-not-allowed disabled:opacity-50'
const disabledButtonClassName = 'disabled:cursor-not-allowed disabled:opacity-60'

/**
 * The trip builder of a delivery trip to the Aldrin Cycler: delivery lines only, for contracts of
 * either issuer, one cargo bar (the freighter carries the goods out and comes back empty), the
 * fixed reward, and the times at which the freighter meets the cycler and is back, estimated in
 * the browser with the domain functions and confirmed by the quote route. A line over the demand
 * left shows the largest quantity that fits. When the cycler leaves the map before a freighter that
 * leaves now can reach it, it says so and offers no review.
 */
export function DeliveryBuilder({
  snapshot,
  tradeDock,
  trips,
  heldUnits,
  state,
  dispatch,
  onCommitted,
  onNewTrip,
}: DeliveryBuilderProps) {
  const { resources } = useCatalog()
  const { step } = state
  const nowMs = useNowMs(step.kind === 'editing' || step.kind === 'confirming', CLOCK_TICK_MS)
  const lines = useMemo(() => filledDeliveryLines(state.lines), [state.lines])
  const station = snapshot.station
  const estimate = useMemo(
    () =>
      station === null
        ? null
        : estimateDelivery(snapshot.week, snapshot.contracts, station, lines, nowMs),
    [snapshot.week, snapshot.contracts, station, lines, nowMs],
  )
  const contractById = new Map(snapshot.contracts.map((contract) => [contract.id, contract]))
  const lineName = (contractId: string) => {
    const contract = contractById.get(contractId)
    if (contract === undefined) {
      return 'A contract of another week'
    }
    const issuer = snapshot.issuers.find((candidate) => candidate.hubId === contract.hubId)
    return `${resources.name(contract.resourceId)} for ${issuer?.name ?? contract.hubId}`
  }

  if (tradeDock === null) {
    return (
      <p className="text-sm text-amber-100">
        Build a Trade Dock on your station to send freighters to the {CYCLER_NAME}.
      </p>
    )
  }
  if (station === null) {
    return <p className="text-sm text-amber-100">You have no station yet.</p>
  }

  const freightersAway = activeTripCount(trips)
  const hasFreeFreighter = freightersAway < tradeDock.maxActiveFreighters

  async function handleReview() {
    dispatch({ type: 'quoteStarted' })
    try {
      const response = await requestDeliveryQuote(lines)
      dispatch({
        type: 'quoteSucceeded',
        quote: confirmedDeliveryQuoteOf(response),
        idempotencyKey: newIdempotencyKey(),
      })
    } catch (error) {
      handleRefusal(error)
    }
  }

  async function handleConfirm(quote: ConfirmedDeliveryQuote, idempotencyKey: string) {
    dispatch({ type: 'commitStarted' })
    try {
      const response = await commitDeliveryTrip(
        quote.lines.map(({ contractId, quantity }) => ({ contractId, quantity })),
        idempotencyKey,
      )
      dispatch({ type: 'committed', trip: toMarketTrip(response.trip) })
      onCommitted()
    } catch (error) {
      handleRefusal(error)
    }
  }

  function handleRefusal(error: unknown) {
    const demandLimits = contractDemandLimitDetailsOf(error)
    if (demandLimits !== null) {
      dispatch({ type: 'demandLimitRefused', details: demandLimits })
      return
    }
    const outOfReach = cyclerOutOfReachDetailOf(error)
    if (outOfReach !== null) {
      dispatch({ type: 'outOfReachRefused', detail: outOfReach })
      return
    }
    dispatch({ type: 'requestFailed', message: tradeErrorMessage(error) })
  }

  const errorAlert =
    state.error === null ? null : (
      <p role="alert" className="text-sm text-rose-200">
        {state.error}
      </p>
    )

  if (step.kind === 'committed') {
    return (
      <section aria-label="Delivery sent" className="grid gap-2 text-sm">
        <p className="text-emerald-200">
          Delivery sent: it counts for the contracts now. The freighter meets the {CYCLER_NAME} at{' '}
          {formatClockTime(step.trip.arriveAtMs)}, when the reward of{' '}
          {formatCredits(step.trip.transitCredits)} reaches your wallet, and is back at{' '}
          {formatClockTime(step.trip.returnAtMs)}.
        </p>
        <button
          type="button"
          className={`${stationButtonClassName} justify-self-start`}
          onClick={() => {
            dispatch({ type: 'newTrip' })
            onNewTrip()
          }}
        >
          New trip
        </button>
      </section>
    )
  }

  if (step.kind === 'confirming' || step.kind === 'committing') {
    const isCommitting = step.kind === 'committing'
    return (
      <section aria-label="Confirm delivery" className="grid gap-3 text-sm">
        <ul className="grid gap-1 text-xs">
          {step.quote.lines.map((line) => (
            <li key={line.contractId} aria-label={`Quote of ${lineName(line.contractId)}`}>
              Deliver {formatUnits(line.quantity)} {lineName(line.contractId)}:{' '}
              {formatCredits(line.rewardCredits)} ({formatCredits(line.rewardPerUnitCredits)} per
              unit)
            </li>
          ))}
        </ul>
        <DeliveryTimesList
          rewardCredits={step.quote.rewardCredits}
          arriveAtMs={step.quote.arriveAtMs}
          returnAtMs={step.quote.returnAtMs}
          fromMs={step.quote.departsAtMs}
        />
        <p className="text-xs text-slate-300">
          The reward is fixed for the week. The units count for the contracts when the freighter
          leaves, and the reward is paid when it meets the cycler.
        </p>
        {errorAlert}
        <div className="flex gap-2">
          <button
            type="button"
            disabled={isCommitting}
            className={`${stationButtonClassName} ${disabledButtonClassName}`}
            onClick={() => void handleConfirm(step.quote, step.idempotencyKey)}
          >
            {isCommitting ? 'Sending...' : 'Confirm delivery'}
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

  const maxQuantities = new Map<string, number>([
    ...(estimate?.kind === 'demand_limit' ? estimate.maxQuantities : []),
    ...Object.entries(state.refusedMaxQuantities),
  ])
  const cargoUnits = deliveryCargoUnits(state.lines)
  const overCargo = cargoUnits > tradeDock.cargoUnits
  const pricedLines =
    estimate?.kind === 'priced'
      ? new Map(estimate.quote.lines.map((line) => [line.contractId, line]))
      : new Map()
  const outOfReach =
    estimate?.kind === 'out_of_reach'
      ? { lastDeliveryAtMs: estimate.lastDeliveryAtMs }
      : state.outOfReach
  const canReview =
    estimate?.kind === 'priced' &&
    maxQuantities.size === 0 &&
    outOfReach === null &&
    !overCargo &&
    hasFreeFreighter &&
    step.kind === 'editing'

  return (
    <section aria-label="Delivery builder" className="grid gap-3 text-sm">
      <p className="text-xs text-slate-300">
        Freighters away: {freightersAway} of {tradeDock.maxActiveFreighters}. No commission is taken
        on a delivery.
      </p>
      {state.lines.length === 0 ? (
        <p className="text-slate-300">Add a contract from the list above.</p>
      ) : (
        <ul className="grid gap-2">
          {state.lines.map((line) => {
            const name = lineName(line.contractId)
            const contract = contractById.get(line.contractId)
            const priced = pricedLines.get(line.contractId)
            const maxQuantity = maxQuantities.get(line.contractId)
            return (
              <li
                key={line.key}
                aria-label={`Delivery of ${name}`}
                className="grid gap-1 rounded-lg border border-slate-300/14 p-2"
              >
                <div className="flex flex-wrap items-center gap-2">
                  <span className="min-w-28">{name}</span>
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
                {contract === undefined ? null : (
                  <span className="text-xs text-slate-400">
                    Your station holds {formatUnits(heldUnits.get(contract.resourceId) ?? 0)}.{' '}
                    {formatCredits(contract.rewardPerUnitCredits)} per unit.
                  </span>
                )}
                {maxQuantity === undefined ? null : (
                  <span role="alert" className="flex items-center gap-2 text-xs text-amber-200">
                    {maxQuantity > 0
                      ? `The contract can take at most ${formatUnits(maxQuantity)} more.`
                      : 'The contract takes no more units.'}
                    {maxQuantity > 0 ? (
                      <button
                        type="button"
                        className={smallButtonClassName}
                        onClick={() =>
                          dispatch({ type: 'setQuantity', key: line.key, quantity: maxQuantity })
                        }
                      >
                        Use {formatUnits(maxQuantity)}
                      </button>
                    ) : null}
                  </span>
                )}
                {priced === undefined ? null : (
                  <span className="text-xs text-slate-200">
                    Reward: {formatCredits(priced.rewardCredits)}
                  </span>
                )}
              </li>
            )
          })}
        </ul>
      )}

      <CargoBar label="Cargo" units={cargoUnits} capacity={tradeDock.cargoUnits} />

      {estimate?.kind === 'priced' ? (
        <DeliveryTimesList
          rewardCredits={estimate.quote.totalRewardCredits}
          arriveAtMs={estimate.quote.meeting.arriveAt}
          returnAtMs={estimate.quote.meeting.returnAt}
          fromMs={estimate.quote.meeting.departAt}
        />
      ) : null}
      {outOfReach === null ? null : (
        <p role="alert" className="text-xs text-amber-200">
          The cycler leaves the map before a freighter that leaves now can reach it.
          {outOfReach.lastDeliveryAtMs === null
            ? ' No delivery from your station reaches it this week.'
            : ` The last delivery from your station could leave ${formatDayTime(outOfReach.lastDeliveryAtMs)}.`}
        </p>
      )}
      {estimate?.kind === 'closed' ? (
        <p className="text-xs text-amber-200">This contract week takes no more deliveries.</p>
      ) : null}
      {estimate?.kind === 'same_resource' ? (
        <p className="text-xs text-amber-200">
          Two contracts ask for {resources.name(estimate.resourceId)}: a trip carries it for one of
          them only.
        </p>
      ) : null}
      {!hasFreeFreighter ? (
        <p className="text-xs text-amber-200">Every freighter is away.</p>
      ) : null}

      {errorAlert}
      <button
        type="button"
        disabled={!canReview}
        className={`${stationButtonClassName} ${disabledButtonClassName} justify-self-start`}
        onClick={() => void handleReview()}
      >
        {step.kind === 'quoting' ? 'Checking...' : 'Review delivery'}
      </button>
    </section>
  )
}

type DeliveryTimesListProps = {
  rewardCredits: number
  arriveAtMs: number
  returnAtMs: number
  /** The departure the times count from. */
  fromMs: number
}

/** The reward of a delivery trip and when its freighter meets the cycler and is back. */
function DeliveryTimesList({
  rewardCredits,
  arriveAtMs,
  returnAtMs,
  fromMs,
}: DeliveryTimesListProps) {
  return (
    <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5 text-xs">
      <dt className="text-slate-400">Reward (fixed)</dt>
      <dd>{formatCredits(rewardCredits)}</dd>
      <dt className="text-slate-400">Meets the cycler</dt>
      <dd>
        {formatClockTime(arriveAtMs)} (in {formatDurationMs(arriveAtMs - fromMs)})
      </dd>
      <dt className="text-slate-400">Back home</dt>
      <dd>
        {formatClockTime(returnAtMs)} (in {formatDurationMs(returnAtMs - fromMs)})
      </dd>
    </dl>
  )
}
