import { useMemo } from 'react'
import { Link } from 'react-router-dom'
import { useCatalog } from '../../../features/catalog/useCatalog'
import { CONTRACTS_PATH, contractDeliveryPath } from '../../../features/contracts/contractLinks'
import type { ContractsSnapshot, ContractView } from '../../../features/contracts/contractModels'
import {
  canDeliver,
  contractState,
  stationGate,
  weekTimeLeftMs,
  type ContractState,
} from '../../../features/contracts/contractStatus'
import { cyclerReach } from '../../../features/contracts/cyclerReach'
import { useContractsFeed } from '../../../features/contracts/useContractsFeed'
import { placeCycler } from '../../../features/station/mapElements'
import { useStation } from '../../../features/station/useStation'
import { formatCredits } from '../../../features/wallet/creditsFormat'
import { useNowMs } from '../../../hooks/useNowMs'
import type { PlacedMapCycler } from '../../../types/app'
import { CyclerReachFigures } from '../../contracts/CyclerSummary'
import { formatDayTime, formatDurationMs, formatUnits } from '../../market/marketFormat'
import { CYCLER_NAME } from '../../market/marketPresentation'
import { formatCoordinates } from './panelUtils'

const boxClassName =
  'rounded-md border border-slate-400/30 bg-slate-900/55 p-3 text-sm text-slate-200'
const linkClassName =
  'justify-self-start rounded-md border border-slate-300/35 bg-slate-800/75 px-3 py-2 text-sm text-slate-100 transition hover:bg-slate-700/80'

/** How often the times of the panel move, in milliseconds, as on the contracts page. */
const CLOCK_TICK_MS = 1_000

/** What a contract that takes no delivery from the player now says instead of the link. */
const NO_DELIVERY_TEXT: Record<Exclude<ContractState, 'open'>, string> = {
  filled: 'Filled',
  closed: 'Closed',
}

type CyclerPanelProps = {
  /** The cycler of the map, placed at the map page's clock. */
  cycler: PlacedMapCycler
}

/**
 * Panel of the week's Aldrin Cycler on the map (ADR-0011): where it is, when it leaves the map, and
 * from the contracts feed (`GET /v1/contracts`, polled while the panel is open) the distance from
 * the player's station now, the trip time of a delivery that leaves now, when the cycler passes
 * nearest to the station and the last instant for a delivery. These are computed in the browser
 * with the cycler functions of `@beltwork/domain` (`cyclerReach`), so they move with the clock
 * without a request. A station at the Trade Dock gate (decision D30) sees the week's contracts,
 * each with a link that opens the trip builder for the cycler; below the gate the panel names the
 * level that opens contracts and lists none. Everyone sees the cycler and its figures, a guest and
 * a station without a Trade Dock too.
 */
export function CyclerPanel({ cycler }: CyclerPanelProps) {
  const nowMs = useNowMs(true, CLOCK_TICK_MS)
  const feed = useContractsFeed(null)
  // The panel's clock may run ahead of the map's: the cycler stays where the map last placed it
  // once its week is over, until the map loads the next week.
  const placed = placeCycler(cycler, nowMs) ?? cycler

  return (
    <div className="grid gap-3">
      <h3 className="text-lg text-sky-100">{CYCLER_NAME}</h3>
      <div className={boxClassName}>
        <p className="font-semibold text-sky-100">This week's cycler</p>
        <p>
          It crosses the map once a week and collects the deliveries for the contracts of Mars and
          the Moon. A delivery counts when the freighter leaves and is paid when it meets the
          cycler.
        </p>
        <p>{formatCoordinates(placed.x, placed.y)}</p>
        <p>
          Leaves the map {formatDayTime(cycler.closesAtMs)}, in{' '}
          {formatDurationMs(weekTimeLeftMs(cycler, nowMs))}.
        </p>
      </div>
      {feed.status === 'ready' ? (
        feed.snapshot === null ? (
          <p className={boxClassName}>No contracts this week.</p>
        ) : (
          <CyclerContractFigures snapshot={feed.snapshot} cycler={placed} nowMs={nowMs} />
        )
      ) : feed.status === 'error' ? (
        <div role="alert" className="grid gap-2 text-sm text-rose-200">
          <p className="m-0">The contracts of the week could not be loaded.</p>
          <button
            type="button"
            onClick={feed.refresh}
            className="justify-self-start rounded border border-slate-300/30 px-2 py-0.5 text-xs text-slate-100 transition hover:bg-slate-700/40"
          >
            Retry
          </button>
        </div>
      ) : (
        <p className="text-sm text-slate-300">Loading the contracts of the week...</p>
      )}
    </div>
  )
}

type CyclerContractFiguresProps = {
  snapshot: ContractsSnapshot
  cycler: PlacedMapCycler
  nowMs: number
}

/** The reach of the cycler from the player's station, then the gate and the week's contracts. */
function CyclerContractFigures({ snapshot, cycler, nowMs }: CyclerContractFiguresProps) {
  const { buildings } = useStation()
  const { station, week } = snapshot
  const reach = useMemo(
    () => (station === null ? null : cyclerReach(week, station, nowMs)),
    [week, station, nowMs],
  )
  const gate = stationGate(snapshot.gate, buildings)

  return (
    <>
      {station === null || reach === null ? (
        <p className={boxClassName}>Distance and trip time: n/a (you have no station).</p>
      ) : (
        <div className={`${boxClassName} grid gap-1`}>
          <dl className="grid grid-cols-[auto_1fr] gap-x-3">
            <dt className="text-slate-400">Distance now</dt>
            <dd>
              {formatUnits(
                Math.round(
                  Math.hypot(cycler.x - station.position.x, cycler.y - station.position.y),
                ),
              )}{' '}
              units
            </dd>
          </dl>
          <CyclerReachFigures reach={reach} nowMs={nowMs} />
        </div>
      )}
      {gate.unlocked ? (
        <WeekContracts
          snapshot={snapshot}
          lastDeliveryAtMs={reach?.lastDeliveryAtMs ?? null}
          nowMs={nowMs}
        />
      ) : (
        <p role="status" className={`${boxClassName} text-amber-100`}>
          Contracts open with a Trade Dock at level {gate.minTradeDockLevel}.{' '}
          {gate.tradeDockLevel === 0
            ? 'Your station has no Trade Dock.'
            : `Yours is at level ${gate.tradeDockLevel}.`}
        </p>
      )}
    </>
  )
}

type WeekContractsProps = {
  snapshot: ContractsSnapshot
  lastDeliveryAtMs: number | null
  nowMs: number
}

/** The week's contracts, for a station at the gate, each with its delivery link or its state. */
function WeekContracts({ snapshot, lastDeliveryAtMs, nowMs }: WeekContractsProps) {
  const { resources } = useCatalog()
  const issuerName = (hubId: string) =>
    snapshot.issuers.find((issuer) => issuer.hubId === hubId)?.name ?? hubId

  return (
    <div className={`${boxClassName} grid gap-2`}>
      <p className="m-0 font-semibold text-sky-100">Contracts of the week</p>
      {snapshot.contracts.length === 0 ? (
        <p className="m-0 text-slate-300">No contracts this week.</p>
      ) : (
        <ul className="m-0 grid list-none gap-2 p-0">
          {snapshot.contracts.map((contract) => {
            const name = resources.name(contract.resourceId)
            return (
              <li key={contract.id} aria-label={name} className="grid gap-0.5">
                <span className="flex items-center gap-2 font-medium text-slate-100">
                  <img src={resources.iconPath(contract.resourceId)} alt="" className="h-5 w-5" />
                  {name}
                  <span className="text-xs text-slate-400">for {issuerName(contract.hubId)}</span>
                </span>
                <span className="text-xs">
                  {formatCredits(contract.rewardPerUnitCredits)} per unit, delivered{' '}
                  {formatUnits(contract.committedUnits)} / {formatUnits(contract.demandUnits)}
                </span>
                <ContractDelivery
                  contract={contract}
                  snapshot={snapshot}
                  lastDeliveryAtMs={lastDeliveryAtMs}
                  nowMs={nowMs}
                />
              </li>
            )
          })}
        </ul>
      )}
      <Link to={CONTRACTS_PATH} className="text-xs text-sky-200 underline">
        Open the contracts page
      </Link>
    </div>
  )
}

type ContractDeliveryProps = {
  contract: ContractView
  snapshot: ContractsSnapshot
  lastDeliveryAtMs: number | null
  nowMs: number
}

/**
 * The link that opens the trip builder for the cycler with a line for the contract, when the
 * station can deliver to it now (`canDeliver`), or why it cannot.
 */
function ContractDelivery({ contract, snapshot, lastDeliveryAtMs, nowMs }: ContractDeliveryProps) {
  const state = contractState(contract, snapshot.week, nowMs)
  if (canDeliver(state, true, lastDeliveryAtMs, nowMs)) {
    return (
      <Link to={contractDeliveryPath(contract.id)} className={linkClassName}>
        Deliver
      </Link>
    )
  }
  return (
    <span className="text-xs text-slate-400">
      {state === 'open'
        ? 'Out of reach: the cycler leaves before a freighter meets it.'
        : NO_DELIVERY_TEXT[state]}
    </span>
  )
}
