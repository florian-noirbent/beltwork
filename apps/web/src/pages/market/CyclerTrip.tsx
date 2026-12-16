import { useMemo, useReducer } from 'react'
import { Link } from 'react-router-dom'
import { useCatalog } from '../../features/catalog/useCatalog'
import { CONTRACTS_PATH } from '../../features/contracts/contractLinks'
import { contractState, stationGate } from '../../features/contracts/contractStatus'
import {
  deliveryBuilderReducer,
  initialDeliveryBuilderState,
} from '../../features/contracts/deliveryBuilder'
import { useContractsFeed } from '../../features/contracts/useContractsFeed'
import type { MarketTradeDock, MarketTrip } from '../../features/market/marketModels'
import { useStation } from '../../features/station/useStation'
import { formatCredits } from '../../features/wallet/creditsFormat'
import { useNowMs } from '../../hooks/useNowMs'
import {
  stationButtonClassName,
  stationSectionTitleClassName,
  stationSectionWrapperClassName,
} from '../styles'
import { DeliveryBuilder } from './DeliveryBuilder'
import { formatUnits } from './marketFormat'
import { CYCLER_NAME } from './marketPresentation'

type CyclerTripProps = {
  /** The contract of the first delivery line (`?contract=<id>`), or `null`. */
  contractId: string | null
  tradeDock: MarketTradeDock | null
  trips: readonly MarketTrip[]
  /** Called once a trip is committed. */
  onCommitted: () => void
}

/** How often the state of the contracts is read again from the clock, in milliseconds. */
const CLOCK_TICK_MS = 1_000

const smallButtonClassName =
  'rounded border border-slate-300/30 px-2 py-0.5 text-xs text-slate-100 transition hover:bg-slate-700/40 disabled:cursor-not-allowed disabled:opacity-50'

/**
 * The trip of the market page whose destination is the week's Aldrin Cycler
 * (`/market?destination=cycler`): the open contracts of both issuers, each of which can be added
 * as a delivery line, and the delivery builder. It reads the current week through the contracts
 * feed. Contracts are late game: below the Trade Dock gate it names the level that opens them and
 * offers no delivery.
 */
export function CyclerTrip({ contractId, tradeDock, trips, onCommitted }: CyclerTripProps) {
  const { resources } = useCatalog()
  const { buildings, inventory } = useStation()
  const feed = useContractsFeed(null)
  const nowMs = useNowMs(true, CLOCK_TICK_MS)
  const [state, dispatch] = useReducer(
    deliveryBuilderReducer,
    contractId,
    initialDeliveryBuilderState,
  )
  const heldUnits = useMemo(
    () => new Map(inventory.map((row) => [row.resourceKey, row.amount])),
    [inventory],
  )

  function handleCommitted() {
    feed.refresh()
    onCommitted()
  }

  const snapshot = feed.snapshot
  let body
  if (feed.status !== 'ready') {
    body =
      feed.status === 'error' ? (
        <div role="alert" className="grid gap-2 text-sm text-rose-200">
          <p>The contracts could not be loaded.</p>
          <button
            type="button"
            className={`${stationButtonClassName} justify-self-start`}
            onClick={feed.refresh}
          >
            Retry
          </button>
        </div>
      ) : (
        <p className="text-sm text-slate-300">Loading the contracts...</p>
      )
  } else if (snapshot === null) {
    body = <p className="text-sm text-slate-300">No contract week is open.</p>
  } else {
    const gate = stationGate(snapshot.gate, buildings)
    const lined = new Set(state.lines.map((line) => line.contractId))
    const openContracts = snapshot.contracts.filter(
      (contract) => contractState(contract, snapshot.week, nowMs) === 'open',
    )
    body = !gate.unlocked ? (
      <p role="status" className="text-sm text-amber-200">
        Contracts open with a Trade Dock at level {gate.minTradeDockLevel}. Yours is at level{' '}
        {gate.tradeDockLevel}.
      </p>
    ) : (
      <>
        <section aria-label="Open contracts" className="grid gap-1 text-sm">
          {openContracts.length === 0 ? (
            <p className="text-slate-300">No contract takes deliveries now.</p>
          ) : (
            <ul className="grid gap-1">
              {openContracts.map((contract) => {
                const name = resources.name(contract.resourceId)
                const issuer = snapshot.issuers.find((hub) => hub.hubId === contract.hubId)
                return (
                  <li key={contract.id} className="flex flex-wrap items-center gap-2">
                    <span className="min-w-40">
                      {name} for {issuer?.name ?? contract.hubId}
                    </span>
                    <span className="text-xs text-slate-300">
                      {formatCredits(contract.rewardPerUnitCredits)} per unit,{' '}
                      {formatUnits(contract.demandUnits - contract.committedUnits)} units left
                    </span>
                    <button
                      type="button"
                      disabled={lined.has(contract.id) || state.step.kind !== 'editing'}
                      className={smallButtonClassName}
                      onClick={() => dispatch({ type: 'addLine', contractId: contract.id })}
                    >
                      Deliver {name}
                    </button>
                  </li>
                )
              })}
            </ul>
          )}
        </section>
        <DeliveryBuilder
          snapshot={snapshot}
          tradeDock={tradeDock}
          trips={trips}
          heldUnits={heldUnits}
          state={state}
          dispatch={dispatch}
          onCommitted={handleCommitted}
        />
      </>
    )
  }

  return (
    <section aria-label="Trip" className={stationSectionWrapperClassName}>
      <h2 className={stationSectionTitleClassName}>Trip to the {CYCLER_NAME}</h2>
      <p className="text-xs text-slate-300">
        A delivery counts when the freighter leaves and is paid when it meets the cycler.{' '}
        <Link to={CONTRACTS_PATH} className="text-sky-200 underline">
          See the contracts
        </Link>
      </p>
      {body}
    </section>
  )
}
