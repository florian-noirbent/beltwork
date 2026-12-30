import { trackAction } from '../../features/effects/actionFeedback'
import { type Dispatch, type FormEvent, useMemo } from 'react'
import { newIdempotencyKey } from '../../api/contractClient'
import { useCatalog } from '../../features/catalog/useCatalog'
import { commitDeliveryTrip } from '../../features/contracts/api'
import type { ContractsSnapshot } from '../../features/contracts/contractModels'
import type {
  DeliveryBuilderAction,
  DeliveryBuilderState,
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
import { useWallet } from '../../features/wallet/useWallet'
import { useNowMs } from '../../hooks/useNowMs'
import { stationButtonClassName, stationSmallButtonClassName } from '../../components/styles'
import { CargoBar } from './CargoBar'
import { useFreighterDeparture } from './useFreighterDeparture'
import { formatClockTime, formatDayTime, formatDurationMs, formatUnits } from './marketFormat'
import { CYCLER_NAME, tradeErrorMessage } from './marketPresentation'
import { TripLineEditor } from './TripLineEditor'
import { TripSummary } from './TripSummary'

type DeliveryBuilderProps = {
  snapshot: ContractsSnapshot
  /** The builder is closed without one. */
  tradeDock: MarketTradeDock | null
  /** `null` while they load. */
  trips: readonly MarketTrip[] | null
  /** By resource id. */
  heldUnits: ReadonlyMap<string, number>
  state: DeliveryBuilderState
  dispatch: Dispatch<DeliveryBuilderAction>
  onCommitted: () => void
}

const CLOCK_TICK_MS = 1_000

/**
 * The trip builder of a delivery trip to the Aldrin Cycler. The reward is fixed, so nothing
 * is left to confirm: `Send delivery` commits it.
 */
export function DeliveryBuilder({
  snapshot,
  tradeDock,
  trips,
  heldUnits,
  state,
  dispatch,
  onCommitted,
}: DeliveryBuilderProps) {
  const { resources } = useCatalog()
  const depart = useFreighterDeparture()
  const { step } = state
  const { wallet } = useWallet()
  const nowMs = useNowMs(step.kind === 'editing', CLOCK_TICK_MS)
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

  const hasFreeFreighter = trips !== null && activeTripCount(trips) < tradeDock.maxActiveFreighters
  const isCommitting = step.kind === 'committing'

  async function send(idempotencyKey: string) {
    dispatch({ type: 'commitStarted', idempotencyKey })
    try {
      const response = await trackAction(
        commitDeliveryTrip(lines, idempotencyKey),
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

  const maxQuantities = new Map<string, number>([
    ...(estimate?.kind === 'demand_limit' ? estimate.maxQuantities : []),
    ...Object.entries(state.refusedMaxQuantities),
  ])
  const cargoUnits = deliveryCargoUnits(state.lines)
  const overCargo = cargoUnits > tradeDock.cargoUnits
  const outOfReach =
    estimate?.kind === 'out_of_reach'
      ? { lastDeliveryAtMs: estimate.lastDeliveryAtMs }
      : state.outOfReach
  const canSend =
    estimate?.kind === 'priced' &&
    maxQuantities.size === 0 &&
    outOfReach === null &&
    !overCargo &&
    hasFreeFreighter &&
    !isCommitting

  function handleSubmit(event: FormEvent) {
    event.preventDefault()
    if (canSend) {
      void send(state.retryKey ?? newIdempotencyKey())
    }
  }

  return (
    <form
      aria-label="Delivery builder"
      noValidate
      className="grid gap-3 text-sm"
      onSubmit={handleSubmit}
    >
      {state.sentTrip === null ? null : (
        <p role="status" className="text-emerald-200">
          Delivery sent: it counts for the contracts now. The reward of{' '}
          {formatCredits(state.sentTrip.transitCredits)} is paid at{' '}
          {formatClockTime(state.sentTrip.arriveAtMs)}.
        </p>
      )}
      {state.lines.length === 0 ? (
        <p className="text-slate-300">Add a contract from the list above.</p>
      ) : (
        <>
          {/* Nothing changes while the trip is being sent. */}
          <fieldset disabled={isCommitting} className="m-0 min-w-0 border-0 p-0">
            <ul className="grid gap-3">
              {state.lines.map((line) => {
                const name = lineName(line.contractId)
                const contract = contractById.get(line.contractId)
                const refusedMaxQuantity = maxQuantities.get(line.contractId)
                const otherUnits = cargoUnits - line.quantity
                const setQuantity = (quantity: number) =>
                  dispatch({ type: 'setQuantity', key: line.key, quantity })
                return (
                  <TripLineEditor
                    key={line.key}
                    label={`Delivery of ${name}`}
                    verb="Deliver"
                    name={name}
                    quantity={line.quantity}
                    maxQuantity={
                      contract === undefined
                        ? 0
                        : Math.max(
                            0,
                            Math.min(
                              heldUnits.get(contract.resourceId) ?? 0,
                              contract.demandUnits - contract.committedUnits,
                              tradeDock.cargoUnits - otherUnits,
                              refusedMaxQuantity ?? Infinity,
                            ),
                          )
                    }
                    onQuantityChange={setQuantity}
                    onRemove={() => dispatch({ type: 'removeLine', key: line.key })}
                  >
                    {refusedMaxQuantity === undefined ? null : (
                      <span role="alert" className="flex items-center gap-2 text-xs text-amber-200">
                        {refusedMaxQuantity > 0
                          ? `The contract can take at most ${formatUnits(refusedMaxQuantity)} more.`
                          : 'The contract takes no more units.'}
                        {refusedMaxQuantity > 0 ? (
                          <button
                            type="button"
                            className={stationSmallButtonClassName}
                            onClick={() => setQuantity(refusedMaxQuantity)}
                          >
                            Use {formatUnits(refusedMaxQuantity)}
                          </button>
                        ) : null}
                      </span>
                    )}
                  </TripLineEditor>
                )
              })}
            </ul>
          </fieldset>

          <CargoBar label="Cargo" units={cargoUnits} capacity={tradeDock.cargoUnits} />
          {estimate?.kind === 'priced' ? (
            <>
              <TripSummary
                netCredits={estimate.quote.totalRewardCredits}
                balanceCredits={wallet?.balanceCredits ?? null}
              />
              <p className="text-xs text-slate-300">
                Meets the cycler in{' '}
                {formatDurationMs(
                  estimate.quote.meeting.arriveAt - estimate.quote.meeting.departAt,
                )}
                .
              </p>
            </>
          ) : null}
        </>
      )}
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
      {trips !== null && !hasFreeFreighter ? (
        <p className="text-xs text-amber-200">Every freighter is away.</p>
      ) : null}
      {state.error === null ? null : (
        <p role="alert" className="text-sm text-rose-200">
          {state.error}
        </p>
      )}
      {state.lines.length === 0 ? null : (
        <button
          type="submit"
          disabled={!canSend}
          className={`${stationButtonClassName} justify-self-start disabled:cursor-not-allowed disabled:opacity-60`}
        >
          {isCommitting ? 'Sending...' : 'Send delivery'}
        </button>
      )}
    </form>
  )
}
