import { useMemo } from 'react'
import { useSearchParams } from 'react-router-dom'
import {
  CONTRACTS_BOARD_PARAM,
  CONTRACTS_PATH,
  CONTRACTS_WEEK_PARAM,
} from '../../features/contracts/contractLinks'
import type { ContractsSnapshot } from '../../features/contracts/contractModels'
import {
  canDeliver,
  contractState,
  stationGate,
  weekTimeLeftMs,
} from '../../features/contracts/contractStatus'
import { cyclerReach } from '../../features/contracts/cyclerReach'
import { useContractsFeed } from '../../features/contracts/useContractsFeed'
import { useStation } from '../../features/station/useStation'
import { useNowMs } from '../../hooks/useNowMs'
import { formatDayTime, formatDurationMs } from '../market/marketFormat'
import {
  stationButtonClassName,
  stationSectionTitleClassName,
  stationSectionWrapperClassName,
} from '../styles'
import { ContractCard } from './ContractCard'
import { CyclerSummary } from './CyclerSummary'
import { FullBoard } from './FullBoard'
import { WeekSelector } from './WeekSelector'

type ContractsWeekProps = {
  /** The UTC date of a past week, or `null` for the current week. */
  week: string | null
  /** The contract whose full board is open, or `null`. */
  boardContractId: string | null
}

/** How often the times of the page move, in milliseconds. */
const CLOCK_TICK_MS = 1_000

/**
 * One week of the contracts page. The page mounts it with the week as key, so the feed of one week
 * never shows another's.
 */
export function ContractsWeek({ week, boardContractId }: ContractsWeekProps) {
  const feed = useContractsFeed(week)
  const [, setSearchParams] = useSearchParams()
  const nowMs = useNowMs(true, CLOCK_TICK_MS)

  const selectWeek = (next: string | null) =>
    setSearchParams(next === null ? {} : { [CONTRACTS_WEEK_PARAM]: next })

  if (feed.status !== 'ready') {
    return (
      <section aria-label="Contracts" className={stationSectionWrapperClassName}>
        {feed.status === 'error' ? (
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
        )}
      </section>
    )
  }

  return (
    <div className="grid min-h-0 content-start gap-4 overflow-y-auto pb-4">
      <section aria-label="Contracts" className={stationSectionWrapperClassName}>
        <h1 className={stationSectionTitleClassName}>Contracts</h1>
        <WeekSelector week={week} nowMs={nowMs} onSelect={selectWeek} />
        {feed.isStale ? (
          <p role="status" className="text-xs text-amber-200">
            The contracts could not be refreshed: this is the last progress loaded.
          </p>
        ) : null}
        {feed.snapshot === null ? (
          <p className="text-sm text-slate-300">No contracts were offered that week.</p>
        ) : null}
      </section>
      {feed.snapshot === null ? null : (
        <WeekContracts
          snapshot={feed.snapshot}
          week={week}
          boardContractId={boardContractId}
          nowMs={nowMs}
        />
      )}
    </div>
  )
}

type WeekContractsProps = {
  snapshot: ContractsSnapshot
  week: string | null
  boardContractId: string | null
  nowMs: number
}

/** The cycler, the gate and the contracts of a loaded week, or the full board of one contract. */
function WeekContracts({ snapshot, week, boardContractId, nowMs }: WeekContractsProps) {
  const { buildings } = useStation()
  const reach = useMemo(
    () =>
      snapshot.week.current && snapshot.station !== null
        ? cyclerReach(snapshot.week, snapshot.station, nowMs)
        : null,
    [snapshot.week, snapshot.station, nowMs],
  )
  const { unlocked, tradeDockLevel, minTradeDockLevel } = stationGate(snapshot.gate, buildings)
  const weekQuery: Record<string, string> = week === null ? {} : { [CONTRACTS_WEEK_PARAM]: week }
  const pathWith = (query: Record<string, string>) => {
    const search = new URLSearchParams(query).toString()
    return search === '' ? CONTRACTS_PATH : `${CONTRACTS_PATH}?${search}`
  }

  const boardContract = snapshot.contracts.find((contract) => contract.id === boardContractId)
  if (boardContract !== undefined) {
    return <FullBoard contract={boardContract} backPath={pathWith(weekQuery)} />
  }

  const issuerName = (hubId: string) =>
    snapshot.issuers.find((issuer) => issuer.hubId === hubId)?.name ?? hubId
  const issuerOperator = (hubId: string) =>
    snapshot.issuers.find((issuer) => issuer.hubId === hubId)?.operator ?? null
  const issuerIds = [
    ...snapshot.issuers.map((issuer) => issuer.hubId),
    ...snapshot.contracts.map((contract) => contract.hubId),
  ].filter(
    (hubId, index, all) =>
      all.indexOf(hubId) === index &&
      snapshot.contracts.some((contract) => contract.hubId === hubId),
  )

  return (
    <>
      <section aria-label="Contract week" className={stationSectionWrapperClassName}>
        <p className="text-sm text-slate-200">
          {snapshot.week.current
            ? `This week's contracts close ${formatDayTime(snapshot.week.closesAtMs)}, in ${formatDurationMs(weekTimeLeftMs(snapshot.week, nowMs))}.`
            : `A past week: these are its final boards. It takes no delivery.`}
        </p>
        <p className="text-xs text-slate-300">
          A delivery counts when the freighter leaves and is paid when it meets the cycler.
        </p>
        {unlocked ? null : (
          <p role="status" className="text-sm text-amber-200">
            Contracts open with a Trade Dock at level {minTradeDockLevel}. Yours is at level{' '}
            {tradeDockLevel}: you can read the contracts, but not deliver to them.
          </p>
        )}
      </section>
      {reach === null ? null : <CyclerSummary reach={reach} nowMs={nowMs} />}
      {snapshot.contracts.length === 0 ? (
        <section aria-label="No contracts" className={stationSectionWrapperClassName}>
          <p className="text-sm text-slate-300">No contracts this week.</p>
        </section>
      ) : (
        issuerIds.map((hubId) => {
          const operator = issuerOperator(hubId)
          return (
            <section
              key={hubId}
              aria-label={`Contracts of ${issuerName(hubId)}`}
              className={stationSectionWrapperClassName}
            >
              <h2 className={stationSectionTitleClassName}>
                {issuerName(hubId)}
                {operator === null ? '' : ` (${operator === 'mars' ? 'Mars' : 'Moon'})`}
              </h2>
              <div className="grid gap-3 lg:grid-cols-2">
                {snapshot.contracts
                  .filter((contract) => contract.hubId === hubId)
                  .map((contract) => (
                    <ContractCard
                      key={contract.id}
                      contract={contract}
                      week={snapshot.week}
                      nowMs={nowMs}
                      canDeliver={canDeliver(
                        contractState(contract, snapshot.week, nowMs),
                        unlocked,
                        reach?.lastDeliveryAtMs ?? null,
                        nowMs,
                      )}
                      boardPath={pathWith({ ...weekQuery, [CONTRACTS_BOARD_PARAM]: contract.id })}
                    />
                  ))}
              </div>
            </section>
          )
        })
      )}
    </>
  )
}
