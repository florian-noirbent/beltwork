import { t } from '@lingui/core/macro'
import { Trans } from '@lingui/react/macro'
import { stationSecondaryButtonClassName } from '../../../components/styles'
import { SidePanelTitle } from '../../../components/SidePanel'
import { useMemo } from 'react'
import { Link } from 'react-router-dom'
import { useCatalog } from '../../../features/catalog/useCatalog'
import { CONTRACTS_PATH } from '../../../features/contracts/contractLinks'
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
import { forContractIssuer } from '../../contracts/contractFormat'
import { CyclerReachFigures } from './CyclerReachFigures'
import { formatDayTime, formatDurationMs, formatUnits } from '../../market/marketFormat'
import { CYCLER_NAME } from '../../market/marketPresentation'
import { formatCoordinates } from './panelUtils'
import { EmptyState, ErrorState, LoadingState } from '../../../components/feedback/StateMessages'

const boxClassName =
  'rounded-md border border-slate-400/30 bg-slate-900/55 p-3 text-sm text-slate-200'
const linkClassName = `${stationSecondaryButtonClassName} justify-self-start`

const CLOCK_TICK_MS = 1_000

const NO_DELIVERY_TEXT: Record<Exclude<ContractState, 'open'>, string> = {
  filled: t`Filled`,
  closed: t`Closed`,
}

type CyclerPanelProps = {
  cycler: PlacedMapCycler
}

/**
 * Panel of the week's Aldrin Cycler (ADR-0011). Everyone sees the cycler and its figures. Only a
 * station at the Trade Dock gate sees the week's contracts.
 */
export function CyclerPanel({ cycler }: CyclerPanelProps) {
  const nowMs = useNowMs(true, CLOCK_TICK_MS)
  const feed = useContractsFeed(null)
  // The panel's clock may run ahead of the map's: once its week is over, the cycler stays where the
  // map last placed it until the map loads the next week.
  const placed = placeCycler(cycler, nowMs) ?? cycler

  return (
    <div className="grid gap-3">
      <SidePanelTitle>{CYCLER_NAME}</SidePanelTitle>
      <div className={boxClassName}>
        <p>{formatCoordinates(placed.x, placed.y)}</p>
        <p>
          <Trans>
            Leaves the map {formatDayTime(cycler.closesAtMs)}, in{' '}
            {formatDurationMs(weekTimeLeftMs(cycler, nowMs))}.
          </Trans>
        </p>
      </div>
      {feed.status === 'ready' ? (
        feed.snapshot === null ? (
          <p className={boxClassName}>
            <Trans>No contracts this week.</Trans>
          </p>
        ) : (
          <CyclerContractFigures snapshot={feed.snapshot} cycler={placed} nowMs={nowMs} />
        )
      ) : feed.status === 'error' ? (
        <ErrorState
          message={t`The contracts of the week could not be loaded.`}
          onRetry={feed.refresh}
        />
      ) : (
        <LoadingState>
          <Trans>Loading the contracts of the week...</Trans>
        </LoadingState>
      )}
    </div>
  )
}

type CyclerContractFiguresProps = {
  snapshot: ContractsSnapshot
  cycler: PlacedMapCycler
  nowMs: number
}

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
        <p className={boxClassName}>
          <Trans>Distance and trip time: n/a (you have no station).</Trans>
        </p>
      ) : (
        <div className={`${boxClassName} grid gap-1`}>
          <dl className="grid grid-cols-[auto_1fr] gap-x-3">
            <dt className="text-slate-400">
              <Trans>Distance now</Trans>
            </dt>
            <dd>
              <Trans>
                {formatUnits(
                  Math.round(
                    Math.hypot(cycler.x - station.position.x, cycler.y - station.position.y),
                  ),
                )}{' '}
                units
              </Trans>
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
          <Trans>Contracts open with a Trade Dock at level {gate.minTradeDockLevel}.</Trans>{' '}
          {gate.tradeDockLevel === 0
            ? t`Your station has no Trade Dock.`
            : t`Yours is at level ${gate.tradeDockLevel}.`}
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

function WeekContracts({ snapshot, lastDeliveryAtMs, nowMs }: WeekContractsProps) {
  const { resources } = useCatalog()
  const delivers = snapshot.contracts.some((contract) =>
    canDeliver(contractState(contract, snapshot.week, nowMs), true, lastDeliveryAtMs, nowMs),
  )

  return (
    <div className={`${boxClassName} grid gap-2`}>
      {snapshot.contracts.length === 0 ? (
        <EmptyState>
          <Trans>No contracts this week.</Trans>
        </EmptyState>
      ) : (
        <ul className="m-0 grid list-none gap-2 p-0">
          {snapshot.contracts.map((contract) => {
            const name = resources.name(contract.resourceId)
            return (
              <li key={contract.id} aria-label={name} className="grid gap-0.5">
                <span className="flex items-center gap-2 font-medium text-slate-100">
                  <img
                    src={resources.iconPath(contract.resourceId)}
                    alt=""
                    className="bw-icon-tile h-5 w-5"
                  />
                  {name}
                  <span className="text-xs text-slate-400">
                    {forContractIssuer(snapshot.issuers, contract.hubId)}
                  </span>
                </span>
                <span className="text-xs">
                  <Trans>
                    {formatCredits(contract.rewardPerUnitCredits)} per unit, delivered{' '}
                    {formatUnits(contract.committedUnits)} / {formatUnits(contract.demandUnits)}
                  </Trans>
                </span>
                <NoDelivery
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
      <Link to={CONTRACTS_PATH} className={linkClassName}>
        {delivers ? t`Deliver` : t`Open the contract`}
      </Link>
    </div>
  )
}

type NoDeliveryProps = {
  contract: ContractView
  snapshot: ContractsSnapshot
  lastDeliveryAtMs: number | null
  nowMs: number
}

/** Why the station cannot deliver to the contract now, or nothing. */
function NoDelivery({ contract, snapshot, lastDeliveryAtMs, nowMs }: NoDeliveryProps) {
  const state = contractState(contract, snapshot.week, nowMs)
  if (canDeliver(state, true, lastDeliveryAtMs, nowMs)) {
    return null
  }
  return (
    <span className="text-xs text-slate-400">
      {state === 'open' ? t`Out of reach` : NO_DELIVERY_TEXT[state]}
    </span>
  )
}
