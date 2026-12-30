import { Link } from 'react-router-dom'
import { ProgressBar } from '../../components/ProgressBar'
import { useCatalog } from '../../features/catalog/useCatalog'
import { contractDeliveryPath } from '../../features/contracts/contractLinks'
import type { ContractView, ContractWeekView } from '../../features/contracts/contractModels'
import {
  contractChange,
  contractState,
  weekTimeLeftMs,
  type ChangeDirection,
} from '../../features/contracts/contractStatus'
import { formatCredits } from '../../features/wallet/creditsFormat'
import { formatDayTime, formatDurationMs, formatUnits } from '../market/marketFormat'
import { formatPlayers } from './contractFormat'
import { stationButtonClassName } from '../../components/styles'
import { ContractBoardRows } from './ContractBoardRows'
import { EmptyState } from '../../components/feedback/StateMessages'

type ContractCardProps = {
  contract: ContractView
  week: ContractWeekView
  nowMs: number
  /** Whether the "Deliver" link is offered. */
  canDeliver: boolean
  boardPath: string
}

const DIRECTION_WORDS: Record<ChangeDirection, string> = {
  up: 'up from',
  down: 'down from',
  same: 'unchanged from',
}

export function ContractCard({ contract, week, nowMs, canDeliver, boardPath }: ContractCardProps) {
  const { resources } = useCatalog()
  const resourceName = resources.name(contract.resourceId)
  const state = contractState(contract, week, nowMs)
  const change = week.current ? contractChange(contract) : null
  const ownRowBelowTop =
    contract.contribution !== null && !contract.leaderboardTop.some((row) => row.isOwn)

  return (
    <article
      aria-label={`Contract for ${resourceName}`}
      className="relative grid gap-2 rounded-xl border border-slate-300/14 p-3"
    >
      <header className="flex flex-wrap items-baseline justify-between gap-2">
        <h3 className="text-base text-slate-100">{resourceName}</h3>
        <span className="text-sm text-sky-100">
          {formatCredits(contract.rewardPerUnitCredits)} per unit
        </span>
      </header>

      {state === 'filled' ? (
        // The text below the bar says it too.
        <span
          aria-hidden="true"
          className={`pointer-events-none absolute top-9 right-3 -rotate-8 rounded-md border-2 border-emerald-300/70 bg-slate-950/70 px-2 py-0.5 font-display text-sm font-semibold tracking-[0.18em] text-emerald-200 uppercase ${week.current ? 'animate-stamp' : ''}`}
        >
          Filled
        </span>
      ) : null}
      <div className="grid gap-1">
        <span className="text-xs text-slate-300">
          Delivered: {formatUnits(contract.committedUnits)} / {formatUnits(contract.demandUnits)}{' '}
          units
        </span>
        <ProgressBar
          progress={contract.committedUnits / contract.demandUnits}
          colorClassName={state === 'filled' ? 'bg-emerald-400' : 'bg-sky-400'}
          label={`Progress of ${resourceName}`}
          ownProgress={(contract.contribution?.units ?? 0) / contract.demandUnits}
        />
        <span className="text-xs text-slate-300">{stateText(state, contract, week, nowMs)}</span>
      </div>

      <p className="text-sm text-slate-200">
        {contract.contribution === null ? null : (
          // The colour of the player's part of the bar.
          <span
            aria-hidden="true"
            className="mr-1.5 inline-block size-2 rounded-full bg-amber-300"
          />
        )}
        {contract.contribution === null
          ? 'You have delivered nothing to this contract.'
          : `You delivered ${formatUnits(contract.contribution.units)} units (rank #${contract.contribution.rank}).`}
      </p>

      {week.current ? (
        <div className="grid gap-0.5 text-xs text-slate-300">
          {change === null ? (
            <p>The first contract of its kind: there is no week before to compare.</p>
          ) : (
            <p>
              Reward {DIRECTION_WORDS[change.reward.direction]}{' '}
              {formatCredits(change.reward.previous)} per unit last week; demand{' '}
              {DIRECTION_WORDS[change.demand.direction]} {formatUnits(change.demand.previous)}{' '}
              units.
            </p>
          )}
          <p>
            A contract that is not filled comes back smaller and better paid, one filled early
            larger and paid less.
          </p>
        </div>
      ) : null}

      <section aria-label={`Leaderboard of ${resourceName}`} className="grid gap-1">
        {contract.leaderboardTop.length === 0 ? (
          <EmptyState size="xs">No delivery yet.</EmptyState>
        ) : (
          <ContractBoardRows rows={contract.leaderboardTop} />
        )}
        {ownRowBelowTop && contract.contribution !== null ? (
          <>
            <p aria-hidden="true" className="px-2 text-xs text-slate-400">
              ...
            </p>
            <ContractBoardRows
              rows={[
                {
                  rank: contract.contribution.rank,
                  displayName: null,
                  units: contract.contribution.units,
                  reachedAtMs: contract.contribution.reachedAtMs,
                  isOwn: true,
                },
              ]}
            />
          </>
        ) : null}
        {contract.totalContributors > 0 ? (
          <Link to={boardPath} className="text-xs text-sky-200 underline">
            Full board ({formatPlayers(contract.totalContributors)})
          </Link>
        ) : null}
      </section>

      {canDeliver ? (
        <Link
          to={contractDeliveryPath(contract.id)}
          className={`${stationButtonClassName} justify-self-start text-sm`}
        >
          Deliver
        </Link>
      ) : null}
    </article>
  )
}

function stateText(
  state: ReturnType<typeof contractState>,
  contract: ContractView,
  week: ContractWeekView,
  nowMs: number,
): string {
  switch (state) {
    case 'open':
      return `Closes in ${formatDurationMs(weekTimeLeftMs(week, nowMs))}.`
    case 'filled':
      return contract.filledAtMs === null
        ? 'Filled: it takes no more deliveries.'
        : `Filled ${formatDayTime(contract.filledAtMs)}: it takes no more deliveries.`
    case 'closed':
      return 'Closed: the week is over.'
  }
}
